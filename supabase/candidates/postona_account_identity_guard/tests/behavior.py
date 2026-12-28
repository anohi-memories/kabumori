from pathlib import Path
import re
import subprocess


def run(r,up):
    """Reproduce the original owners' fixture orders on isolated databases.

    Each fixture has a different prerequisite schema. Only the integration
    contract loads all 22 candidates. These tests preserve the baseline worlds.
    """
    d=Path('supabase')
    t=d/'tests'
    m=d/'migrations'
    c=d/'candidates'
    out=r.result['checks']
    def world(label,items,login='bench',opt=()):
        r.psql('db'+label,'-c','create database '+label+' template template0 owner '+login)
        for i,item in enumerate(items):
            tag=label+'_'+str(i)
            role=login
            if isinstance(item,tuple):role,item=item
            if isinstance(item,str):
                f=r.root/(tag+'.sql')
                f.write_text(item)
            else:f=item
            try:r.psql(tag,'-q','-d',label,'-v','owner='+login,*opt,'-f',f,role=role)
            except subprocess.CalledProcessError:
                out[label]='FAIL '+str(f.name)
                break
        else:out[label]='PASS'
        r.save()
    def mig(p):return next(m.glob(p+'*.sql'))
    def candidate(prefix):return next(f for f in c.glob(prefix+'*.sql') if 'rollback' not in f.name)
    r.psql('roles-fixture','-c','create role bench login createrole; create role anon; create role authenticated; create role service_role bypassrls; grant anon,authenticated,service_role to bench')
    common=[mig(p) for p in ['20260919120000','20260922003101']]
    world('deletion',[t/'social_mobile_account_deletion_fixture.sql',*common,mig('20260928160000'),up,t/'social_mobile_account_deletion_behavior.sql'])
    g4='postona_g4_x_oauth_personal_epoch'
    script=(t/(g4+'_run.sh')).read_text()
    rev=re.search(r'^G5S23=([a-f0-9]+)',script,re.M)[1]
    path=re.search(r'^g5_file=(\S+)',script,re.M)[1]
    source=subprocess.check_output(['git','--no-lazy-fetch','show',rev+':'+path]).decode()
    pred='\n'.join(source.splitlines()[98:141]).replace('private.postona_personal_workspace_eligibility(','private.g5_s23_predicate_copy(')
    pre=script.split('/pre.sql" <<')[1].split('\n',1)[1].split('\nSQL')[0]
    world('x_connect',[t/(g4+'_world.sql'),pred,*common,up,pre,candidate(g4+'/001_'),t/(g4+'_behavior.sql')],'postgres',('-v','mode=candidate'))
    th=c/'postona_threads_publish'
    pre=[t/'social_mobile_publish_permission_fixture.sql',*common,mig('20260925140000'),mig('20260926032054'),mig('20260928160000'),mig('20261003090000'),t/'postona_social_accounts_multi_provider_fixture.sql',mig('20261007150000'),up,t/'postona_threads_release_fixture.sql',('postgres','create schema extensions; grant usage on schema extensions to public; create extension pgcrypto with schema extensions;')]
    world('threads_disconnect',pre+[th/f for f in ['threads_credential_custody_candidate.sql','threads_manual_publish_candidate.sql','threads_publish_release_candidate.sql']]+[t/'postona_threads_cleanup_fixture.sql',candidate('postona_threads_cleanup/threads_provider_cleanup_candidate'),candidate('postona_threads_disconnect/threads_disconnect_candidate'),t/'postona_threads_disconnect_behavior.sql'])
    x=c/'postona_x_reservations'
    world('x_resv',[x/'test_fixture.sql','alter table public.social_accounts add column platform_user_id text;',up,next(x.glob('001*reservations.sql')),x/'test_behavior.sql'])
    path=c/'postona_threads_reservations'
    doc=next(path.glob('*reservations_run.sh')).read_text()
    parts=[]
    pin=(x/'g5_s2_2_pinned.sh').read_text()
    sha,path22=re.search(r'commit=([a-f0-9]+) path=(\S+)',pin).groups()
    s22=subprocess.check_output(['git','--no-lazy-fetch','show',sha+':'+path22]).decode()
    for line in doc.splitlines():
        if not line.startswith('own "$db" -f "'):continue
        file=line.split('"')[3]
        if file.endswith('/people.sql'):break
        if file.startswith('$tmp'):
            parts.append(s22)
            continue
        parts.append(Path(file.replace('$tests',str(t)).replace('$m/',str(m)+'/').replace('$resv',str(x)).replace('$repo/', '').replace('$t/',str(path/'tests')+'/')))
        if 'write_guard_fixture' in file:parts.append(('postgres','create role bench_child; alter function public.fixture_foreign_owner_service_write(text) owner to bench_child;'))
        if '006_postona_x' in file:parts.append(('postgres','grant postona_resv_api,postona_resv_worker to bench with inherit false, set true;'))
        if 'multi_provider_stand_in' in file:parts.append(up)
    parts+=[path/'tests/people.sql',candidate('postona_threads_reservations/007*reservations'),path/'tests/g4_g5_test_doubles.sql',path/'tests/behavior.sql']
    # Keep the original test as a negative control. Only its L5 write changes
    # in the guarded probe; the remaining SQL comes from the same source.
    end=parts.pop()
    path19=r.root/'threads_probe.sql'
    match=re.search(r"select pg_temp.l5\(67, 'Threads user changed',.*?;",end.read_text(),re.S)
    assert match
    adapted=Path(__file__).with_name('threads_identity.sql').read_text()
    path19.write_text(end.read_text().replace('../../',str(c.resolve())+'/').replace(match[0],adapted))
    n=parts.index(up)
    assert n>0
    r.psql('threads_template','-c','create database resv_seed template template0 owner bench')
    for i,item in enumerate(parts):
        if item==up:continue
        user,src=item if isinstance(item,tuple) else ('bench',item)
        if isinstance(src,str):
            f=r.root/('item'+str(i)+'.sql')
            f.write_text(src)
            src=f
        r.psql('reservation-seed'+str(i),'-q','-d','resv_seed','-f',src,role=user)
    for label,extra,probe in [('threads_baseline',[],end),('threads_original',[up],end),('threads_guard',[up],path19)]:
        r.psql('new'+label,'-c','create database '+label+' template resv_seed owner bench')
        for f in extra:r.psql('install'+label,'-d',label,'-f',f,role='bench')
        try:r.psql(label,'-q','-d',label,'-f',probe,role='bench')
        except subprocess.CalledProcessError:
            log=(r.logs/(label+'.log')).read_text()
            assert label=='threads_original' and 'ACCOUNT_IDENTITY_IMMUTABLE' in log and ':156:' in log
            out[label]='EXPECTED_REJECTION_L5'
        else:
            assert label!='threads_original'
            out[label]='PASS'
        r.save()
    doc=(t/'postona_threads_oauth_run.sh').read_text()
    prep=[t/'social_mobile_account_deletion_fixture.sql',*common,mig('20260928160000'),t/'common_account_lifecycle_fixture.sql',mig('20261001150000'),mig('20261006230000'),mig('20261009120000'),t/'postona_social_accounts_multi_provider_fixture.sql']
    for line in doc.splitlines()[150:152]:
        prep.append(line.split(' -c "',1)[1].split('" >',1)[0].replace('\\$', '$'))
    migration=mig('20260925140000').read_text()
    i=migration.index('create function public.x_account_refresh_reset_on_reconnect()')
    prep.append(migration[i:migration.index('$$;',i)+3])
    for line in doc.splitlines()[156:158]:
        prep.append(line.split(' -c "',1)[1].split('" >',1)[0])
    prep.extend([mig('20261007150000'),up,pre[-1],t/'postona_threads_oauth_mock_t13_fixture.sql',t/'postona_threads_oauth_test_fixture.sql',candidate('postona_threads_oauth_workspace_candidate'),"grant execute on function public.begin_social_mobile_threads_oauth_connection(text,text,timestamptz), public.consume_social_mobile_threads_oauth_state(text),public.complete_social_mobile_threads_oauth_connection(uuid,text,text,text,text) to authenticated;",t/'postona_threads_oauth_behavior.sql'])
    world('threads_connect',prep,opt=('-v','mock=true','-v','g5=false'))

    assert all(v=='PASS' or (k=='threads_original' and v=='EXPECTED_REJECTION_L5') for k,v in out.items()),out
