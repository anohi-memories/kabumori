"""Mac-only preflight and single-run podman ownership. No Supabase project/global selectors."""
import contextlib
import datetime as dt
import json
import os
from pathlib import Path
import re
import shutil
import signal
import socket
import subprocess as sp
import time
import uuid
import config as cfg
import world

GIB = 1024**3
JST = dt.timezone(dt.timedelta(hours=9))
IMAGES = world.LOCK["images"]
PODMAN = "/opt/homebrew/bin/podman"
LOCK = Path.home()/"Developer/postona-pg17-runs/.h4-journey.lock"


class Stop(Exception):
    """Only constant check names and fixed image codes may be reported."""


def expect(ok, name):
    if not ok:
        raise Stop(name)


def _sample():
    def read(*cmd):
        return sp.check_output(cmd,stderr=sp.DEVNULL,timeout=6).decode()
    def sysctl(key):
        return read('/usr/sbin/sysctl','-n',key).strip()
    pressure=int(sysctl('kern.memorystatus_vm_pressure_level'))
    available=int(sysctl('kern.memorystatus_level'))
    expect(pressure>=1 and 0<=available<=100,'UNREADABLE_METRICS')
    load=[float(n) for n in re.findall(r'[0-9]+[.][0-9]+',sysctl('vm.loadavg'))]
    expect(len(load)==3,'UNREADABLE_METRICS')
    swap=read('/usr/sbin/sysctl','-n','vm.swapusage')
    used=re.search(r'used\s*=\s*([0-9.]+)([KMGT])',swap)
    expect(used,'SWAP_UNKNOWN')
    pages=read('/usr/bin/vm_stat')
    unit=int(re.search(r'page size of (\d+) bytes',pages)[1])
    def count(key):
        return int(re.search(re.escape(key)+r':\s+([0-9]+)',pages)[1])*unit
    return dict(jst=dt.datetime.now(JST).isoformat(timespec='seconds'),
        pressure_level=pressure, available_percent=available,load_avg=load,
        disk_bytes=shutil.disk_usage(world.ROOT).free,
        swap_bytes=int(float(used[1])*1024**('KMGT'.index(used[2])+1)),
        ram_bytes=int(read('/usr/sbin/sysctl','-n','hw.memsize')),
        free_pages_bytes=count('Pages free'), wired_bytes=count('Pages wired down'),
        compressor_bytes=count('Pages occupied by compressor'))


def metrics():
    try:
        return _sample()
    except (Stop,OSError,ValueError,TypeError,IndexError,sp.SubprocessError):
        raise Stop('UNREADABLE_METRICS') from None


def can_start(samples):
    expect(len(samples)>=3,'SAMPLES')
    for s in samples[-3:]:
        t=dt.datetime.fromisoformat(s['jst']).astimezone(JST)
        expect(10 <= t.hour*60+t.minute < 1430,'QUIET_TIME')
        expect(s['pressure_level']==1,'START_PRESSURE')
        expect(s['available_percent']>=60,'AVAILABLE_UNDER_60')
        expect(s['load_avg'][0]<40,'LOAD_AT_LEAST_40')
        expect(s['disk_bytes']>=25*GIB,'DISK_UNDER_25')
        expect(s['swap_bytes']<12*GIB,'SWAP_AT_LEAST_12')
    a,b,c=[v['swap_bytes'] for v in samples[-3:]]
    expect(a>=b>=c,'SWAP_RISING')


def check_pressure(sample):
    expect(sample['pressure_level']<4,'PRESSURE_CRITICAL')
    expect(sample['swap_bytes']<14*GIB,'SWAP_AT_LEAST_14')
    expect(sample['disk_bytes']>=20*GIB,'DISK_UNDER_20')


def check_mac(result, name):
    history=result['gate_attempts']=[]
    # Allow a new three-sample window each minute for at most 20 minutes.
    start=time.monotonic()
    for attempt in range(21):
        if attempt:
            now=time.monotonic()
            expect(now<=start+1200,'START_WINDOW_EXPIRED')
            time.sleep(max(0,start+60*attempt-now))
        samples=result[name]=[]
        for i in range(3):
            if i:
                time.sleep(3)
            samples.append(metrics())
        record={'samples':samples}
        history.append(record)
        try:
            can_start(samples)
            record['can_start']=True
            break
        except Stop as error:
            record.update(can_start=False,reason=str(error))
            if attempt==20 or str(error) not in ('START_PRESSURE','AVAILABLE_UNDER_60','LOAD_AT_LEAST_40','SWAP_AT_LEAST_12',
                                               'DISK_UNDER_25','SWAP_RISING','QUIET_TIME'):
                raise
    with socket.socket() as sock:
        # Binding has no listen side effect.
        try:
            sock.bind((cfg.HOST,cfg.PORT))
        except OSError:
            raise Stop('PORT_BUSY') from None


def safe_env():
    # No inherited proxy, cloud credentials, DB env, project settings or context override.
    return dict(HOME=str(Path.home()),PATH='/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin',
                LC_ALL='C',NO_COLOR='1',CONTAINERS_CONF_OVERRIDE='/dev/null',
                PODMAN_DISABLE_UPDATE_CHECK='1',GIT_NO_LAZY_FETCH='1')


def cli(args, data=b'',timeout=35):
    r=sp.run(args,input=data,capture_output=True,env=safe_env(),timeout=timeout)
    if r.returncode and list(args[1:3])==['machine','start']:
        # Closed categories only: no machine paths, user names or process output.
        message=r.stderr.lower()
        for term,reason in ((b'timed out','TIMEOUT'),(b'timeout','TIMEOUT'),
                           (b'already running','ALREADY_RUNNING'),(b'connection refused','LOCAL_REFUSED'),
                           (b'occupied','BUSY'),(b'in use','BUSY'),(b'not permitted','DENIED'),
                           (b'permission denied','DENIED'),(b'no space left','STORAGE'),
                           (b'exited unexpectedly','UNEXPECTED_EXIT'),(b'vfkit','VM_START')):
            if term in message:
                raise Stop('LOCAL_BOOT_'+reason)
        raise Stop('LOCAL_BOOT_EXIT_'+str(abs(r.returncode)))
    if r.returncode and 'psql' in args:
        # Keep SQLSTATE and line only, never input, stderr or values.
        code=re.search(rb'psql:<stdin>:(\d+):\s+(?:ERROR|FATAL):\s+([0-9A-Z]{5}):',r.stderr)
        if code:
            names=(b'SOCIAL_ACCOUNT_PROVIDER_WRITE_NOT_ALLOWED',b'TRIAL_BRAND_ONLY',
                   b'SOCIAL_MOBILE_ACCOUNT_DELETION_IN_PROGRESS',b'LOCAL_X_NOT_VERIFIED')
            known=next((n.decode() for n in names if n in r.stderr),'')
            raise Stop('PSQL_'+code[2].decode()+'_LINE_'+code[1].decode()+('_'+known if known else ''))
    if r.returncode and len(args)>3 and args[3]=='exec':
        if r.returncode in (125,126,127):
            raise Stop('LOCAL_EXEC_START')
        raise Stop('LOCAL_CHECK_FAILED')
    expect(r.returncode==0,'LOCAL_CLI_'+str(args[1]).strip('-').upper())
    return r.stdout


def valid_id(cid):
    return bool(re.fullmatch('[a-f0-9]{64}',cid))


class Stack:
    def __init__(self, result):
        self.result=result
        self.token='h4j'+uuid.uuid4().hex
        self.ids={}
        self.images={}
        self.next_sample=0.0
        self.start_swap=result.get('at_launch',{}).get('swap_bytes')
        self.low_available=0
        self.swap_growth=0
        self.tracking=False
        self.started=False
        self.cleaning=False
        self.socket_volume=None
        self.finish=result['cleanup']={'started_by_h4':False,'own_removed':0,'machine':'untouched'}

    def machine(self,*args,timeout=35):
        return cli([PODMAN,'machine',*args],timeout=timeout).decode().strip()

    def state(self):
        # Single named local machine. Read only state and capacity fields.
        info=self.machine('inspect',cfg.MACHINE,'--format',
                          '{{.State}} {{.Resources.Memory}} {{.Resources.CPUs}}')
        state,ram,cpus=info.split()
        expect(state in ('running','stopped') and int(ram)==2048 and int(cpus)>0,
               'VM_CONFIGURATION')
        return state

    def check_pressure(self):
        # Calls from readiness/worker loops must not count as extra three-second ticks.
        if self.cleaning or self.tracking:
            return
        now=time.monotonic()
        if now < self.next_sample:
            return
        self.next_sample=now+3
        self.tick()

    def tick(self,*args):
        if self.cleaning:
            return
        if hasattr(self,"power"):
            self.power.elapsed()
        sample=metrics()
        expect(sample['jst'][:10]==self.result.get('at_launch',sample)['jst'][:10],'JST_DAY_CHANGED')
        self.result.setdefault('during',[]).append(sample)
        check_pressure(sample)
        if self.start_swap is None:
            launch=self.result.get('at_launch',sample)
            self.start_swap=launch['swap_bytes']
        self.low_available=self.low_available+1 if sample['available_percent']<25 else 0
        self.swap_growth=self.swap_growth+1 if sample['swap_bytes']-self.start_swap>=GIB else 0
        expect(self.low_available<3,'AVAILABLE_UNDER_25_SUSTAINED')
        expect(self.swap_growth<3,'SWAP_GROWTH_SUSTAINED')

    def begin_monitoring(self):
        self.tick()
        signal.signal(signal.SIGALRM,self.tick)
        signal.setitimer(signal.ITIMER_REAL,3,3)
        self.tracking=True

    def pod(self,*args,**kw):
        if self.started and not self.cleaning and not self.tracking:
            self.check_pressure()
        return cli([PODMAN,'--url',self.local_socket,*args],**kw)

    def preflight(self):
        can_start(self.result['before']+[metrics()])
        expect(Path(PODMAN).is_file(),'NO_PODMAN')
        old=self.state()
        self.result['machine_initial']=old
        self.result['memory_mib']=2048
        if old!='stopped':
            raise Stop('MACHINE_IN_USE')
        expect(self.state()=='stopped','MACHINE_STATE_CHANGED')
        # Never change memory, disk, rootful mode, connection defaults, or the image store.
        self.result['at_launch']=metrics()
        expect(self.result['before'][0]['jst'][:10]==self.result['at_launch']['jst'][:10],'JST_WINDOW_CHANGED')
        can_start(self.result['before']+[self.result['at_launch']])
        self.machine('start','--no-info',cfg.MACHINE,timeout=105)
        self.started=True
        self.finish.update(started_by_h4=True,machine='started')
        expect(self.state()=='running','MACHINE_NOT_RUNNING')
        path=Path(self.machine('inspect',cfg.MACHINE,'--format','{{.ConnectionInfo.PodmanSocket.Path}}'))
        expect(path.is_absolute() and path.is_socket() and path.stat().st_uid==os.getuid()
               and path.name.endswith('.sock'),'LOCAL_SOCKET')
        self.local_socket='unix://'+str(path)
        self.begin_monitoring()
        expect(not self.pod('ps','-q').strip(),'OTHER_CONTAINERS')
        available=self.pod('info','--format','{{.Host.Arch}}').decode().strip()
        expect(available in ('arm64','aarch64'),'VM_ARCH')
        self.result['vm_arch']=available
        inventory=self.pod('images','--no-trunc','--format','{{.Repository}}:{{.Tag}} {{.ID}}').decode()
        self.check_inventory(inventory)
        expect(not self.pod('ps','-q').strip(),'SHARED_MACHINE')
        self.check_pressure()
        expect(not self.result.get('external_requests',0),'OUTSIDE')
        self.result['preflight']='PASS'

    def check_inventory(self,inventory):
        pool={k:v.removeprefix('sha256:') for k,v in (l.split() for l in inventory.splitlines())}
        for key,tag in IMAGES.items():
            value=pool.get(cfg.PREFIX+tag)
            if value and valid_id(value):
                self.images[key]=value
        missing=[key for key in IMAGES if key not in self.images]
        self.result['cached_images']=list(self.images)
        self.result['image_ids']=dict(self.images)
        self.result['missing_images']=missing
        for key,digest in self.images.items():
            platform=self.pod('image','inspect','--format','{{.Os}}/{{.Architecture}}',digest)
            expect(platform.strip()==b'linux/arm64','IMAGE_PLATFORM_'+key.upper())
        self.result['missing_parts']=[dict(name=cfg.PREFIX+IMAGES[k],
            size_bytes=None,size_reason='NOT_CACHED') for k in missing]
        expect(not missing,'MISSING_IMAGE')

    def exec(self,key,*args,data=b'',timeout=30):
        return self.pod('exec','-i',self.ids[key],*args,data=data,timeout=timeout)

    def assert_network(self):
        # No DNS, no host gateway, no forwarding or interface other than loopback.
        # A just-started PG can temporarily refuse exec during image initialization.
        # Retry only this read-only probe, never a failed isolation predicate or DB call.
        for attempt in range(4):
            try:
                self.exec('pg','bash','-eu','-c',"""test "$(ls /sys/class/net)" = lo || exit 1
awk '$2 ~ /:1538$/ && $4=="0A" {exit 1}' /proc/net/tcp /proc/net/tcp6
test "$(wc -l < /proc/net/route)" -eq 1 || exit 1
awk '$NF != "lo" && $2=="00" {exit 1}' /proc/net/ipv6_route
""")
                break
            except Stop as error:
                if str(error)!='LOCAL_EXEC_START' or attempt==3 or len(self.ids)!=1:
                    raise
                self.result['early_probe_errors']=attempt+1
                self.check_pressure()
                time.sleep(1)
        for key,cid in self.ids.items():
            info=json.loads(self.pod('inspect','--format','{{json .HostConfig}}',cid))
            expected='none' if key=='pg' else 'container:'+self.ids['pg']
            expect(info['NetworkMode']==expected and not info.get('PortBindings')
                   and not info.get('Privileged'),'BAD_NAMESPACE')
        self.result['isolated_containers']=len(self.ids)

    def add(self,key,env,cmd=(),entry=None):
        expect(key in IMAGES and key not in self.ids and len(self.images)==6,'IMAGES_FIRST')
        mode='none' if key=='pg' else 'container:'+self.ids['pg']
        args=['create','--pull=never','--label',cfg.TAG+'='+self.token,'--name',self.token+'-'+key,
              '--network='+mode,'--no-hosts','--no-healthcheck','--http-proxy=false','--log-driver=none',
              '--image-volume=tmpfs','--security-opt=no-new-privileges','--pids-limit=160',
              '--cap-drop=NET_RAW','--cap-drop=NET_ADMIN','--cap-drop=SYS_ADMIN']
        if key=='pg':
            self.socket_volume=self.token+'-pgsock'
            self.pod('volume','create','--label',cfg.TAG+'='+self.token,self.socket_volume)
        expect(self.socket_volume==self.token+'-pgsock','SOCKET_OWNER')
        args+=['--volume',self.socket_volume+':'+cfg.PG_SOCKET+(':rw' if key=='pg' else ':ro')]
        if entry: args+=['--entrypoint',entry]
        for k,v in env.items():
            args+=['-e',k+'='+str(v).lower() if isinstance(v,bool) else k+'='+str(v)]
        cid=self.pod(*args,self.images[key],*cmd).decode().strip()
        expect(valid_id(cid),'UNRECOGNISED_CONTAINER')
        self.ids[key]=cid
        return cid

    def mount_copy(self,key,path,dest):
        expect(path.is_absolute() and not path.is_symlink(),'COPY_SOURCE')
        self.pod('cp',str(path),self.ids[key]+':'+dest,timeout=70)

    def start(self,key):
        self.pod('start',self.ids[key],timeout=64)
        self.assert_network()

    def remove_socket(self):
        name=self.socket_volume
        owner=self.pod('volume','inspect','--format','{{index .Labels "'+cfg.TAG+'"}}',name)
        expect(name==self.token+'-pgsock' and owner.decode().strip()==self.token,'SOCKET_OWNERSHIP')
        self.pod('volume','rm',name)
        self.finish['socket_removed']=True

    def cleanup(self):
        self.cleaning=True
        if self.tracking:
            signal.setitimer(signal.ITIMER_REAL,0)
            signal.signal(signal.SIGALRM,signal.SIG_IGN)
            self.tracking=False
        busy=False
        for key,cid in reversed(list(self.ids.items())):
            try:
                owner=self.pod('inspect','--format','{{index .Config.Labels "'+cfg.TAG+'"}}',cid)
                expect(owner.decode().strip()==self.token,'OWNERSHIP')
                self.pod('rm','--force','--volumes',cid)
                self.finish['own_removed']+=1
            except Exception:
                busy=True
        self.finish['own_created']=len(self.ids)
        if self.socket_volume and not busy:
            try:
                self.remove_socket()
            except Exception:
                self.finish['socket_removed']=False
                busy=True
        if not self.started:
            return
        if not hasattr(self,'local_socket'):
            self.finish['machine']='held_unverified'
            return
        if busy or self.pod('ps','-q').strip():
            self.finish['machine']='held_busy'
            return
        # Do not stop an adopted or shared machine, even if someone else has
        # stopped the containers in the meantime.
        if self.state()=='running':
            self.machine('stop',cfg.MACHINE,timeout=90)
        self.finish['machine']='stopped' if self.state()=='stopped' else 'unknown'


@contextlib.contextmanager
def exclusive():
    import fcntl
    with LOCK.open('a') as f:
        try:
            fcntl.flock(f,fcntl.LOCK_EX|fcntl.LOCK_NB)
        except BlockingIOError:
            raise Stop('H4_IN_USE') from None
        yield


def ac_power():
    try:
        source=sp.run(['/usr/bin/pmset','-g','batt'],env=safe_env(),capture_output=True,
                      timeout=6,check=True).stdout.decode().splitlines()[0]
    except (OSError,sp.SubprocessError,IndexError,UnicodeError):
        raise Stop('POWER_UNREADABLE') from None
    return source.strip()=="Now drawing from 'AC Power'"


class Awake:
    def __init__(self, report):
        self.proof=report['power']={'started':False,'stopped':False,'ac_samples':0,'max_gap_s':0}
        self.process=None
        self.baseline=None

    def check(self):
        ac=ac_power()
        self.proof['source']='AC Power' if ac else 'NOT_AC'
        expect(ac,'AC_REQUIRED')
        self.proof['ac_samples']+=1
        self.elapsed()

    def elapsed(self):
        if self.process is not None:
            expect(self.process.poll() is None,'CAFFEINATE_LOST')
        if self.baseline is not None:
            gap=abs(time.time()-time.monotonic()-self.baseline)
            self.proof['max_gap_s']=max(self.proof['max_gap_s'],round(gap,6))
            expect(gap<=2,'HOST_SLEPT')

    def start(self):
        self.check()
        self.baseline=time.time()-time.monotonic()
        try:
            self.process=sp.Popen(['/usr/bin/caffeinate','-i','-s'],env=safe_env(),
                                  stdin=sp.DEVNULL,stdout=sp.DEVNULL,stderr=sp.DEVNULL)
        except OSError:
            raise Stop('CAFFEINATE_LOST') from None
        self.proof['started']=True
        self.elapsed()

    def close(self):
        own=self.process
        if own is None:
            return
        if own.poll() is None:
            own.terminate()
        try:
            own.wait(timeout=5)
        except sp.TimeoutExpired:
            own.kill()
            own.wait(timeout=5)
        self.proof['stopped']=own.poll() is not None
