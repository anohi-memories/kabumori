import re
from pathlib import Path
import subprocess
import time
import run as h
import world
from subprocess import CalledProcessError
repo=Path.cwd()
cand=repo/'supabase/candidates'
core=cand/'postona_ai_v2'
test=repo/'supabase/tests'
owner=world.OWNER


def check(r):
    """Use only the synthetic accounts from the checked-in M2 fixture."""
    result=r.result['checks']
    def tx(name,sql,user='postgres'):
        r.sql(name,'BEGIN;\n'+sql+'\nROLLBACK;\n',user)
        result[name]='PASS'
        r.save()

    # Import the existing login and account setup but omit its manual claim.
    lines=(core/'tests/w-g4/01_m2f.sql').read_text().splitlines()
    fixture='\n'.join(lines[1:24])+'\nRESET ROLE;\n'

    # The same update matrix is the oracle for the three one-fault variants.
    matrix="set local role "+owner+";\n"+"""
DO $$
declare p text; a text; blank text; val text; ok boolean;
begin
  if exists (select 1 from pg_proc f join pg_class c on c.oid='public.social_accounts'::regclass where f.oid='public.social_accounts_identity_guard()'::regprocedure and
    (f.proowner<>c.relowner or f.prosecdef or exists (select from aclexplode(f.proacl) ac where ac.grantee<>f.proowner))) then raise exception 'ACL'; end if;
  insert into public.brands(id,display_name,is_active,publish_mode,code_profile_key) values ('test_lodge','Local',false,'disabled','social_mobile_user_v1');
  foreach p in array array['x','threads'] loop
    a:='guard_'||p;
    insert into public.social_accounts(id,brand_id,platform,connection_status,publish_enabled) values(a,'test_lodge',p,'unconnected',false);
    foreach blank in array array[null,'',' ',E'\\t\\n','　'] loop
      update public.social_accounts set platform_user_id=blank where id=a;
      begin
        update public.social_accounts set connection_status='identity_verified',vault_access_token_secret_id=gen_random_uuid() where id=a;
        raise exception 'MISSING_VERIFIED_GUARD';
      exception when check_violation then
        if sqlerrm<>'ACCOUNT_IDENTITY_REQUIRED' then raise; end if;
      end;
    end loop;
    update public.social_accounts set platform_user_id='901',connection_status='identity_verified',vault_access_token_secret_id=gen_random_uuid() where id=a;
    foreach val in array array['902',null,'',' ',E'\\t','901 '] loop
      begin
        update public.social_accounts set platform_user_id=val,connection_status='failed' where id=a;
        raise exception 'MISSING_IMMUTABILITY';
      exception when check_violation then
        if sqlerrm<>'ACCOUNT_IDENTITY_IMMUTABLE' then raise; end if;
      end;
    end loop;
    update public.social_accounts set connection_status='authorization_pending',handle='new_name' where id=a;
    update public.social_accounts set platform_user_id='901',connection_status='identity_verified',vault_access_token_secret_id=gen_random_uuid(),verified_at=now() where id=a;
    if p='x' then update public.social_accounts set publish_enabled=true where id=a; end if;
    update public.social_accounts set publish_enabled=false where id=a;
    delete from public.social_accounts where id=a;
    insert into public.social_accounts(id,brand_id,platform,connection_status,publish_enabled,vault_access_token_secret_id) values(a,'test_lodge',p,'identity_verified',false,gen_random_uuid());
    update public.social_accounts set handle='legacy' where id=a;
    update public.social_accounts set platform_user_id='903' where id=a;
    if not found then raise exception 'missing'; end if;
  end loop;
end $$;
"""
    tx('B1',matrix)
    for typ,old,new,err in [
        ('null','is distinct from old.platform_user_id','<> old.platform_user_id','MISSING_IMMUTABILITY'),
        ('other','old.platform_user_id ~','false and old.platform_user_id ~','MISSING_IMMUTABILITY'),
        ('empty','if new.connection_status','if false and new.connection_status','MISSING_VERIFIED_GUARD')]:
        src=repo/'supabase/candidates/postona_account_identity_guard/001_account_identity_guard.sql'
        body=src.read_text().split('create function public.')[1].split('revoke all')[0]
        assert body.count(old)==1
        name='B8_'+typ
        try:tx(name,'create or replace function public.'+body.replace(old,new)+matrix)
        except CalledProcessError:
            assert err in (r.logs/(name+'.log')).read_text()
            result[name]='KILLED'
        else:raise AssertionError('mutation survived')

    # Exercise the original completion RPC against an actual queued reservation.
    legacy=next((repo/'supabase/migrations').glob('20260919120000*sql')).read_text()
    fn='public.complete_social_mobile_x_oauth_connection'
    start=legacy.index('create or replace function '+fn)
    oldfn=legacy[start:legacy.index('$$;',start)+3]
    call="""
    insert into public.social_account_oauth_states(social_account_id,brand_id,state_hash,initiated_by_user_id,expires_at)
    values(:'x',:'b',md5('check')||md5('legacy'),:'u',now()+interval '5 minutes') returning id as stateid \\gset
    set local role authenticated;
    """
    def complete(ext):
        return "select "+fn+"(:'stateid',"+ext+",'guard_handle','fixture_access','fixture_refresh');\n"
    fixture0=fixture
    # The consent preconditions are shared with the rebind test.
    fixture=fixture+'\n'.join(lines[30:36])+'\n'
    base=fixture+'set local role '+owner+';\n'+"""
    reset role;
    select gen_random_uuid() as queued_id \\gset
    set local role postona_ai_daily_runner;
    select pg_temp.eq(postona_ai.generate_save_v2(:'u',:'b',date_trunc('minute',clock_timestamp())+interval '5 minutes',
      jsonb_build_array(jsonb_build_object('provider','x','runId',gen_random_uuid(),'reservationId',:'queued_id'::uuid,
      'body','local queue sample','intentSha256',repeat('d',64))))->>'code','ok','real queued X');
    reset role;
    select a.id,a.platform_user_id as target into temp synthetic_queue from public.social_accounts a
      join postona_x_resv.reservations rx on rx.social_account_id=a.id where rx.id=:'queued_id' and rx.status='planned';
    select pg_temp.eq((select count(*)::text from synthetic_queue),'1','queued');
    select pg_temp.eq((select count(*)::text from postona_x_resv.reservations where id=:'queued_id' and social_account_id=:'x'),'1','source before profile');
    select pg_temp.eq((select connection_epoch::text from postona_g4_x_oauth.connections where social_account_id=:'x'),'2','epoch before');
    set local role """+owner+""";
    """+oldfn+'\n'+call
    expect="""reset role;
    select pg_temp.eq((select connection_epoch::text from postona_g4_x_oauth.connections where social_account_id=:'x'),'2','legacy epoch unchanged');
    select pg_temp.eq((select count(*)::text from postona_x_resv.reservations where id=:'queued_id' and social_account_id=:'x'),'1','same reservation');
    select pg_temp.eq((select count(*)::text from synthetic_queue q join public.social_accounts a on a.id=q.id where a.platform_user_id is distinct from q.target),'1','destination changed');
    """
    tx('B2_without',fixture+'set local role '+owner+';'+(repo/'supabase/candidates/postona_account_identity_guard/001_account_identity_guard_rollback.sql').read_text().split('begin;',1)[1].rsplit('commit;',1)[0]+base[len(fixture):]+complete('null')+'reset role;\n'+call.replace("md5('check')","md5('other')")+complete("'91001'")+expect)
    tx('B2_guard',base+"""
    reset role;
    do $$ begin
      begin perform public.complete_social_mobile_x_oauth_connection((select id from public.social_account_oauth_states where state_hash=md5('check')||md5('legacy')),null,'guard_handle','fixture_access','fixture_refresh');
      raise exception 'legacy accepted';
      exception when check_violation then if sqlerrm<>'ACCOUNT_IDENTITY_IMMUTABLE' then raise; end if; end;
    end $$;
    reset role;
    select pg_temp.eq((select platform_user_id from public.social_accounts where id=:'x'),'81001','original');
    select pg_temp.eq((select (consumed_at is null)::text from public.social_account_oauth_states where id=:'stateid'),'true','state');
    select pg_temp.eq((select count(*)::text from vault.secrets where id in (:'xa',:'xr') and secret like 'synthetic-%'),'2','no synthetic changes');
    set local role authenticated;
    """+complete("'81001'"))
    tx('B3',fixture+'set local role '+owner+'; savepoint new_profile;\n'+oldfn+"""
    reset role;
    select pg_temp.eq((select count(*)::text from pg_trigger where tgrelid='public.social_accounts'::regclass and tgname='social_accounts_identity_guard' and tgenabled='O'),'1','old profile retains guard');
    set local role """+owner+""";
    select pg_temp.eq((public.postona_x_connect_profile_v1()<>'personal')::text,'true','legacy profile');
    rollback to new_profile;
    reset role;
    select pg_temp.eq(public.postona_x_connect_profile_v1(),'personal','profile');
    do $$ begin
      update public.social_accounts set platform_user_id=null where platform='x' and platform_user_id='81001';
      raise exception 'unguarded';
    exception when check_violation then if sqlerrm<>'ACCOUNT_IDENTITY_IMMUTABLE' then raise; end if; end $$;
    """)
    fixture=fixture0
    ai_setup=fixture+'\n'.join(lines[30:36])+'\n'
    tx('consent',ai_setup)

    # Preserve the old consent and reuse the deleted row's internal identifier.
    threads=ai_setup+"""
    set local role postona_ai_daily_runner;
    select gen_random_uuid() as rid, gen_random_uuid() as aid, gen_random_uuid() as reservation \\gset
    select pg_temp.eq(postona_ai.generate_save_v2(:'u',:'b',date_trunc('minute',clock_timestamp()),
      jsonb_build_array(jsonb_build_object('provider','threads','runId',:'rid'::uuid,'reservationId',:'reservation'::uuid,
      'body','local sample','intentSha256',repeat('a',64))))->>'code','ok','before disconnect');
    reset role;
    select pg_temp.eq((select count(*)::text from postona_threads_resv.reservations where id=:'reservation'),'1','before delete');
    set local role """+owner+""";
    update public.social_accounts set handle='oldname' where id=:'t';
    create or replace function public.threads_disconnect_gate_open() returns boolean language sql immutable set search_path='' as $$ select true $$;
    set local role authenticated;
    select pg_temp.eq(public.disconnect_threads_account(:'t','oldname')->>'code','LOCAL_REMOVED','disconnect');
    reset role;
    select pg_temp.eq((select count(*)::text from postona_threads_resv.reservations where id=:'reservation'),'0','old reservations');
    set local role """+owner+""";
    select gen_random_uuid() as ta \\gset
    insert into vault.secrets(id,name,secret) values(:'ta','fixture_new','synthetic-threads-replacement');
    """+lines[20].replace('81002','82003')+'\n'+lines[21].replace('81002','82003')+'\n'+lines[22]+"""
    reset role;
    select pg_temp.eq((select platform_user_id from public.social_accounts where id=:'t'),'82003','new identity');
    select pg_temp.eq((select count(*)::text from postona_ai.consents_v2 where provider='threads' and user_id=:'u'),'1','old consent');
    set local role postona_ai_daily_runner;
    select pg_temp.eq(postona_ai.generate_save_v2(:'u',:'b',date_trunc('minute',clock_timestamp())+interval '5 minutes',
      jsonb_build_array(jsonb_build_object('provider','threads','runId',gen_random_uuid(),'reservationId',gen_random_uuid(),
      'body','other','intentSha256',repeat('c',64))))->>'code','CONSENT_GENERATION_MISMATCH','other identity');
    reset role;
    set local role postona_resv_worker;
    select pg_temp.eq((coalesce(postona_ai.start_v2(:'rid',:'aid')->>'code','ok')<>'ok')::text,'true','cannot start');
    reset role;
    select pg_temp.eq((select count(*)::text from postona_threads_resv.reservations where social_account_id=:'t'),'0','no new reservation');
    """
    tx('B5',threads)
    tx('B4_refresh',fixture+"""
    update public.x_account_refresh_state_v2 set access_expires_at=clock_timestamp()+interval '100 seconds',last_refreshed_at=clock_timestamp() where social_account_id=:'x';
    insert into public.x_account_refresh_rollout(social_account_id,mode,reason_code) values(:'x','enabled','FIXTURE_LOCAL') on conflict do nothing;
    set local role postona_resv_api;
    select pg_temp.eq(postona_ai.x_refresh_request_v2(:'x'),'requested','request');
    reset role;
    select gen_random_uuid() as op \\gset
    set local role postona_x_refresh_runner;
    select code as rc,lease_token as lt from postona_ai.x_refresh_begin_v2(:'x',:'op') \\gset
    select pg_temp.eq(:'rc','ok','refresh start');
    select pg_temp.eq(postona_ai.x_refresh_commit_v2(:'op',:'lt','fixture-new-local-access','fixture-new-local-refresh',3600),'committed','refresh commit');
    reset role;
    select pg_temp.eq((select generation::text from public.x_account_refresh_state_v2 where social_account_id=:'x'),'8','new generation');
    select pg_temp.eq((select platform_user_id from public.social_accounts where id=:'x'),'81001','refresh target');
    """)
    tx('B4_X',fixture+"""
    set local role authenticated;
    select * from public.begin_social_mobile_x_oauth_connection(repeat('b',64),'https://local.invalid/test',now()+interval '5 minutes');
    reset role;
    select id as stateid from public.social_account_oauth_states where state_hash=repeat('b',64) \\gset
    set local role authenticated;
    """+complete("'81001'")+"""
    reset role;
    select pg_temp.eq((select platform_user_id from public.social_accounts where id=:'x'),'81001','same identity');
    select pg_temp.eq((select connection_epoch::text from postona_g4_x_oauth.connections where social_account_id=:'x'),'3','epoch advanced');
    select pg_temp.eq((select handle from public.social_accounts where id=:'x'),'guard_handle','renamed');
    select pg_temp.eq((select publish_enabled::text from public.social_accounts where id=:'x'),'false','publish off');
    update public.social_accounts set publish_enabled=true where id=:'x';
    update public.social_accounts set publish_enabled=false where id=:'x';
    set local role """+owner+""";
    select postona_g4_x_oauth.set_x_disconnect_enabled(true);
    set local role authenticated;
    select public.disconnect_social_mobile_x_connection();
    reset role;
    select pg_temp.eq((select count(*)::text from public.social_accounts where id=:'x' and connection_status='identity_verified'),'0','disconnected');
    """)

    # Two sessions must actually contend on one row. Only the fixture ID is read back.
    r.sql('race_seed','begin;\n'+fixture+"""
    commit;
    """)
    def process(sql):
        return subprocess.Popen([str(h.PG/'psql'),'-X','-w','-qAt','-v','ON_ERROR_STOP=1',*r.connection(),'-c',sql],env=h.ENV,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
    file=r.root/'internal-id.txt'
    r.psql('resolve','-qAt','-c',"select id from public.social_accounts where platform='x' and platform_user_id='81001'",stdout=file)
    row=file.read_text().strip()
    assert re.fullmatch('[a-z][a-z0-9_]{1,80}',row)
    key=" where id='"+row+"'"
    # Keep the row locked until the second session really is waiting.
    first=subprocess.Popen([str(h.PG/'psql'),'-X','-w','-qAt','-v','ON_ERROR_STOP=1',*r.connection()],stdin=subprocess.PIPE,
                           stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,env=h.ENV)
    first.stdin.write("begin; update public.social_accounts set platform_user_id='81001',verified_at=clock_timestamp()"+key+";\n\\echo LOCKED\n")
    first.stdin.flush()
    assert first.stdout.readline().strip()=='LOCKED'
    second=process("set application_name='guard_change';set statement_timeout='12s'; update public.social_accounts set platform_user_id='91003'"+key)
    try:
        r.psql('waiting','-c',"""do $$ begin
          for i in 1..100 loop
            perform pg_stat_clear_snapshot();
            if exists(select from pg_stat_activity where wait_event_type='Lock' and application_name='guard_change' and pid<>pg_backend_pid()) then return; end if;
            perform pg_sleep(0.05);
          end loop;
          raise exception 'NO_WAIT';
        end $$""")
    finally:
        first.communicate("commit;\n",timeout=10)
        _,err=second.communicate(timeout=15)
    assert first.returncode==0 and second.returncode and 'ACCOUNT_IDENTITY_IMMUTABLE' in err
    r.psql('unchanged','-c',"select 1/(count(*)=1)::int from public.social_accounts"+key+" and platform_user_id='81001'")
    result['B6']='PASS'
    r.save()
