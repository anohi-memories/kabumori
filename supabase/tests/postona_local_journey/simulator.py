"""Screen bridge. The Simulator and its network guard are independent prerequisites."""
import json
from pathlib import Path
import shutil
import time
from http.server import HTTPServer, BaseHTTPRequestHandler

import config as c
import guard as g
import world as w
import runtime as r
import manual

APP='apps/social-mobile/'
FEATURE=APP+'src/features/autopilot/'


def changes():
    """Generate edits in memory against the fixed Git object. Never relax the product."""
    rules={
        APP+'src/lib/supabase.ts':(r'!/^https:\/\//u.test(url)',"url !== '"+c.BASE+"'"),
        FEATURE+'app-entry.ts':('APP_ENABLED = false','APP_ENABLED = true'),
        FEATURE+'enabled-page.tsx':("url.protocol === 'https:'","config.config.url === '"+c.BASE+"'"),
        FEATURE+'port.ts':("base.protocol !== 'https:'","config.supabaseUrl !== '"+c.BASE+"'"),
    }
    result={}
    for path,(old,new) in rules.items():
        original=w.source(path,w.REF).decode()
        g.expect(original.count(old)==1,'APP_GUARD_DRIFT')
        result[path]=original.replace(old,new)
    return result


def prepare(root):
    target=root/'work/app'
    target.mkdir(mode=0o700)
    parts=Path.home()/'Developer/postona-m4a'/APP/'node_modules'
    g.expect(parts.is_dir() and parts.resolve()==parts,'NO_LOCAL_APP_PARTS')
    def skip(parent,names):
        return [n for n in names if n.startswith(('.env','.npmrc','.netrc')) or
                (Path(parent)/n).is_symlink()]
    shutil.copytree(parts,target/'node_modules',ignore=skip)
    patch=changes()
    for item in w.git('ls-tree','-r','--name-only',w.REF,'--',APP+'src').decode().splitlines():
        if not item.endswith(('.ts','.tsx','.js','.json')): continue
        dest=target/Path(item).relative_to(APP)
        dest.parent.mkdir(exist_ok=True,parents=True)
        dest.write_bytes(patch[item].encode() if item in patch else w.source(item,w.REF))
    for name in ['entry.ts','screen.tsx']:
        (target/name).write_bytes((w.HERE/name).read_bytes())
    (target/'index.js').write_text("import {AppRegistry} from 'react-native';\n"
        "import Screen from './screen';\nAppRegistry.registerComponent('H4Journey',()=>Screen);\n")
    return target


class Flow:
    """No generic proxy, URL parameter, SQL, or provider selector."""
    steps=('/register','/login','/enroll','/connect','/book','/instant','/tick','/generate','/check','/expiry','/withdraw','/finish')
    def __init__(self,stack):
        self.stack=stack
        self.position=0
        self.complete=False
        self.actions=set()
        self.session=None
        self.history=False

    def slot(self):
        from datetime import datetime,timezone,timedelta
        now=datetime.now(timezone(timedelta(hours=9)))
        at=now+timedelta(minutes=5)
        g.expect(now.date()==at.date(),'DAY_BOUNDARY')
        self.due=at.replace(second=0,microsecond=0).timestamp()
        return dict(slot=at.strftime('%H:%M'),
                   end=min(at+timedelta(minutes=30),at.replace(hour=23,minute=59)).strftime('%H:%M'),
                   notice='設定・同意で保存し、自動運用を開始してください')

    def step(self,path,body):
        g.expect(not self.complete and type(body) is dict,'ENDED')
        s=self.stack
        if path=='/api':
            g.expect(self.position in (7,8) and body.get('brand')==self.brand,'SCOPE')
            verb=body.get('action')
            allowed=('overview','posts','save_with_consent','enable') if self.position==7 else ('overview','posts','pause')
            g.expect(verb in allowed,'VERB')
            status,reply=r.request(s,'POST','/functions/v1/postona-autopilot-api',body,self.session)
            g.expect(status==200 and reply.get('ok') is True,'DECLINED')
            self.actions.add(verb)
            if verb=='posts' and self.position==8:
                self.history=any(p['body']=='合成の朝の散歩本文' and p['state']=='scheduled'
                                 for p in reply['posts'])
            return reply
        if path in ('/instant','/book','/expiry'):
            g.expect(path==self.steps[self.position],'MANUAL_ORDER')
            if path=='/instant': answer=self.x.immediate(body)
            elif path=='/book': answer=self.x.book(body)
            else: answer=self.x.block(body)
            if path=='/expiry':
                self.stack.result['manual_screen_blocked']=True
            self.position+=1
            return answer
        g.expect(path==self.steps[self.position] and not body,'ORDER')
        out={'notice':'確認済み'}
        if path=='/register':
            self.user,_=r.local_auth(s,'a',True)
        elif path=='/login':
            uid,self.session=r.local_auth(s,'a')
            g.expect(uid==self.user,'WRONG_PERSON')
        elif path=='/enroll':
            r.enroll(s,self.session)
        elif path=='/connect':
            from datetime import datetime,timezone,timedelta
            self.brand,seed=w.synthetic_x(self.user)
            r.sql(s,seed,admin=True)
            account=manual.name_fixture(s,self.user,self.brand)
            self.x=manual.Manual(s,self.session,account)
            out.update(account=account)
            out.update(brand=self.brand,token=self.session)
        elif path=='/generate':
            g.expect({'enable','save_with_consent'}<=self.actions,'NEED_CONSENT')
            self.worker('generate',1)
            out['notice']='予定・履歴から合成の本文を読み、全停止してください'
        elif path=='/check':
            g.expect(self.history and 'pause' in self.actions and time.time()>self.due,'WAIT_FOR_SLOT')
            self.worker('send',0)
            self.x.check_after_pause()
            self.x.expire()
            out['notice']='予定時刻後の送信0件。退会すると試験用の投稿を消します'
        elif path=='/tick':
            self.x.deliver()
            out.update(self.slot())
            out['notice']='予約送信1件。Xの期限間近を確認します'
        elif path=='/withdraw':
            uid,session=r.local_auth(s,'a')
            g.expect(uid==self.user,'REAUTH')
            r.withdraw(s,session)
        elif path=='/finish':
            g.expect(r.local_auth(s,'a')[0]==self.user,'RELOGIN')
            s.assert_network()
            self.complete=True
            out['notice']='退会後の再ログイン確認済み'
        self.position+=1
        return out

    def worker(self,name,count):
        code,data=r.request(self.stack,'POST','/functions/v1/'+name,{},worker=True)
        g.expect(code==200 and data['processed']==count and data['errors']==data['send']==data['refused']==0
                 and data['ai']==1,'WORKER')


def serve(stack):
    flow=Flow(stack)
    class Handler(BaseHTTPRequestHandler):
        def log_message(self,*args): pass

        def do_POST(self):
            try:
                self.connection.settimeout(6)
                g.expect(self.headers.get_all('Host')==[c.HOST+':'+str(c.PORT)]
                    and not self.headers.get('Origin') and not self.headers.get('Transfer-Encoding')
                    and self.headers.get_content_type()=='application/json','SOURCE')
                length=int(self.headers['Content-Length'])
                g.expect(0<length<=16384,'SIZE')
                value=flow.step(self.path,json.loads(self.rfile.read(length)))
                data=json.dumps(value).encode()
                self.send_response(200)
            except Exception:
                data=b'{}'
                self.send_response(409)
            self.send_header('Content-Type','application/json')
            self.send_header('Cache-Control','no-store')
            self.send_header('Content-Length',str(len(data)))
            self.end_headers()
            self.wfile.write(data)

    with HTTPServer((c.HOST,c.PORT),Handler) as server:
        server.timeout=3
        until=time.monotonic()+900
        while not flow.complete:
            g.expect(time.monotonic()<until,'SCREEN_TIMEOUT')
            stack.check_pressure()
            server.handle_request()
    stack.result['screen']=list(flow.steps)


def run(stack,root):
    stack.assert_network()
    target=prepare(root)
    stack.result['copy_only']=True
    # Simulator shares the host's network. A JS guard cannot constrain native
    # frameworks. Do not change the host firewall or boot another person's rig.
    native=target/'node_modules/react-native'
    g.expect((native/'package.json').is_file(),'NO_NATIVE_PARTS')
    g.expect((native/'scripts/react-native-xcode.sh').is_file(),'NO_NATIVE_BUNDLE_TOOL')
    # The approved sources contain the JS entry only. An ordinary Expo Go or
    # development client cannot establish the required no-egress property.
    g.expect((target/'ios/H4Journey/NetworkBoundary.swift').is_file(),
             'SIMULATOR_NATIVE_EGRESS_UNVERIFIED')
    serve(stack)
