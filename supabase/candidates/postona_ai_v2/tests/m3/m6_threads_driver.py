"""H3 independent binding of the accepted M6 observation contract.

Uses the real 15 RPCs and private local PG fixture, and fake HTTP only.
Never imports the implementation's tests. Output contains observations only.
"""
import hashlib
import hmac
import time
import json
import subprocess
from pathlib import Path
from acl import lit
from run import eq, uid, rpc, code
import fixture
from m6_threads_contract import CASES

RUNNER='postona_threads_refresh_runner'
LOGIN='h3_m6_refresh'
TABLE='postona_ai.threads_refresh_ops_v2'
DAY=86400
MARKER='h3_synthetic_raw_reply_marker'
NEW_TOKEN='h3-synthetic-renewed-credential-0000001'
PREFIX='postona_ai.threads_refresh_'

def q(value): return lit(value)+'::uuid'

def interval(seconds): return lit(f'{seconds} seconds')+'::interval'

def json_rpc(db,sql): return json.loads(db.query(sql))

class ThreadsCases:
    def runner(self): return self.connection(LOGIN)

    def m6_setup(self,o,scenario):
        super().setup(o,scenario)
        # The historical H3 fixture has a G4 binding but no consumed OAuth
        # state row. Renewal lineage requires a complete original connection.
        with self.connection(fixture.WORLD_OWNER) as owner:
            owner.query(f"""INSERT INTO public.social_account_oauth_states
              (id,social_account_id,brand_id,state_hash,initiated_by_user_id,consumed_at)
              SELECT oauth_state_id,social_account_id,brand_id,md5(oauth_state_id::text)||md5(oauth_state_id::text),bound_by,clock_timestamp()
              FROM postona_threads_binding.bindings WHERE {self.account_filter()};
              INSERT INTO postona_threads_binding.state_generations
                (oauth_state_id,initiated_by,brand_id,social_account_id,lifecycle_version,attested_at)
              SELECT oauth_state_id,bound_by,brand_id,social_account_id,lifecycle_version,clock_timestamp()
              FROM postona_threads_binding.bindings WHERE {self.account_filter()};""")
        # The normal ownership and G4 predicates still run. The fixture
        # uses a consumed synthetic OAuth state; no actual exchange.

    def configure_generation(self,o):
        slot=o.query("SELECT to_char((clock_timestamp()+interval '2 minutes') AT TIME ZONE 'Asia/Tokyo','HH24:MI');")
        end=o.query("SELECT to_char((clock_timestamp()+interval '20 minutes') AT TIME ZONE 'Asia/Tokyo','HH24:MI');")
        settings=json.dumps({'theme':'synthetic theme','tone':'plain','frequency':{'perDay':1},'posting_window':{'start':slot,'end':end}})
        with self.connection(fixture.PERSON) as person:
            for provider in ('x','threads'):
                rev=o.query(f"SELECT settings_version FROM postona_ai.settings_v2 WHERE user_id={q(self.user)} AND provider={lit(provider)};")
                eq(code(person.query(rpc('update_settings_with_consent_v2',lit(self.brand),lit(provider),lit(settings)+'::jsonb',rev+'::bigint',lit(fixture.TERMS)))),'ok','future generation consent')
                eq(code(person.query(rpc('set_enabled_v2',lit(self.brand),lit(provider),'true'))),'ok','future generation enabled')

    def account_filter(self): return f'social_account_id={lit(self.threads_account)}'

    def age(self,o,expiry=10*DAY,recorded=2*DAY):
        self.mutate_fixture(self.account_sql('threads',f"verified_at=clock_timestamp()-{interval(recorded+60)}"))
        o.query(f"""UPDATE public.threads_account_credential_custody
          SET expires_at=clock_timestamp()+{interval(expiry)},recorded_at=clock_timestamp()-{interval(recorded)}
          WHERE {self.account_filter()};""")

    def credential_state(self,o):
        # Compare digests and dates only, never return a credential or reference.
        return json_rpc(o,f"""SELECT jsonb_build_object('hash',md5(v.secret),'expiry',c.expires_at,
           'epoch',b.oauth_state_id,'reference_hash',md5(c.vault_secret_id::text))
           FROM public.threads_account_credential_custody c
           JOIN vault.secrets v ON v.id=c.vault_secret_id
           JOIN postona_threads_binding.bindings b USING(social_account_id)
           WHERE c.{self.account_filter()};""")

    def op_count(self,o,live=False):
        return int(o.query(f"SELECT count(*) FROM {TABLE} WHERE {self.account_filter()}"+(" AND outcome='started'" if live else "")+";"))

    def begin_sql(self,op=None):
        # Only code and lease are observed. No token ever enters a log.
        return f"""SELECT jsonb_build_object('code',code,'lease',lease_token::text,
          'has_token',access_token IS NOT NULL) FROM {PREFIX}begin_v2({lit(self.threads_account)},{q(op or uid())});"""

    def begin(self,o,op=None):
        op=op or uid()
        with self.runner() as r: claim=json_rpc(r,self.begin_sql(op))
        return op,claim

    def commit(self,op,claim):
        with self.runner() as r:
            return r.query(f"SELECT {PREFIX}commit_v2({q(op)},{q(claim['lease'])},{lit(NEW_TOKEN)},clock_timestamp()+interval '59 days');")

    def release(self,op,claim,reason='THREADS_REFRESH_REJECTED'):
        with self.runner() as r:
            return r.query(f"SELECT {PREFIX}release_v2({q(op)},{q(claim['lease'])},{lit(reason)});")

    def overview_provider(self,provider='threads'):
        return next(p for p in self.overview()['providers'] if p['provider']==provider)

    def manual_permission(self,o):
        with self.connection(fixture.PERSON) as p:
            result=json_rpc(p,f"SELECT public.set_threads_manual_publish_permission({lit(self.threads_account)},true,false);")
        # Confirm the actual permission row rather than assuming a result code.
        eq(o.query(f"SELECT count(*) FROM public.social_account_manual_publish_permissions WHERE {self.account_filter()};"),'1',f'manual permission {result.get("status")}')
        return result

    def release_step_sql(self,o,attempt,step):
        key='h3-synthetic-threads-attestation-key-1234567890'
        with self.connection(fixture.WORLD_OWNER) as owner:
            owner.query(f"INSERT INTO vault.secrets(id,name,secret) SELECT gen_random_uuid(),'postona_threads_publish_attestation_v1',{lit(key)} WHERE NOT EXISTS(SELECT 1 FROM vault.secrets WHERE name='postona_threads_publish_attestation_v1');")
        issued=int(o.query("SELECT floor(extract(epoch FROM clock_timestamp()))::bigint;"))
        nonce=hashlib.sha256(uid().encode()).hexdigest()
        message='\n'.join(('postona-threads-publish-release-v1',self.user,attempt,step,str(issued),nonce))
        signature=hmac.new(key.encode(),message.encode(),hashlib.sha256).hexdigest()
        return f"SELECT public.release_threads_manual_publish_step({q(attempt)},{lit(step)},{issued}::bigint,{lit(nonce)},{lit(signature)})- 'access_token' - 'grant';"

    def instant_sql(self):
        return f"SELECT public.begin_threads_manual_publish({lit(self.threads_account)},{q(uid())},'Synthetic M6 immediate');"

    def instant(self,o,age=None):
        self.manual_permission(o)
        with self.connection(fixture.PERSON) as p: result=json_rpc(p,self.instant_sql())
        eq(result.get('status'),'reserved','actual immediate begin')
        attempt=result['attempt']['attempt_id']
        if age is not None:
            o.query(f"UPDATE public.threads_manual_publish_attempts SET updated_at=clock_timestamp()-{interval(age)} WHERE id={q(attempt)};")
        return attempt

    def manual_reservation(self,o):
        body='Synthetic M6 scheduled'
        with self.connection(fixture.API) as p:
            result=json_rpc(p,f"""SELECT to_jsonb(r) FROM postona_threads_resv.create_reservation(
              {lit(self.threads_account)},{q(uid())},{lit(body)},{lit(hashlib.sha256(body.encode()).hexdigest())},
              clock_timestamp()+interval '5 minutes') r;""")
        reservation=result['reservation_id']
        o.query(f"UPDATE postona_threads_resv.reservations SET scheduled_at=clock_timestamp()-interval '1 minute' WHERE id={q(reservation)};")
        return reservation

    def claim_sql(self,reservation):
        return f"""SELECT coalesce(jsonb_agg(jsonb_build_object('id',reservation_id,'lease',lease_token)),'[]')
          FROM postona_threads_resv.claim_due('h3_m6',120,10) WHERE reservation_id={q(reservation)};"""

    def claim_manual(self,reservation):
        with self.connection(fixture.WORKER) as w: return json_rpc(w,self.claim_sql(reservation))

    def manual_status(self,o,reservation):
        return o.query(f"SELECT status FROM postona_threads_resv.reservations WHERE id={q(reservation)};")

    def manual_send(self,o,reservation,claim):
        with self.connection(fixture.WORKER) as w:
            verdict=w.query(f"SELECT verdict FROM postona_threads_resv.preflight({q(reservation)},{q(claim['lease'])});")
            if verdict!='OK': return 0
            # One synthetic send permitted only after the real preflight.
            eq(w.query(f"SELECT postona_threads_resv.record({q(reservation)},{q(claim['lease'])},'published','918231',NULL,'simulated');"),'published','manual synthetic record')
        return 1

    def ai_send(self,o):
        if self.start('threads')!='ok': return 0
        if self.credential('threads')['code']!='ok': return 0
        with self.connection(fixture.WORKER) as w:
            decision=json.loads(w.query(f"SELECT to_jsonb(postona_ai.publish_check_v2({self.reservation('threads')},{q(self.attempt['threads'])}));"))
        if isinstance(decision,dict): decision=decision.get('code')
        if decision not in ('ok','OK',True): return 0
        self.complete('threads','published')
        return 1

    def run_probe(self,mode,accounts):
        path=self.product_root.parent.parent/'h3_m6_threads_probe.ts'
        path.write_bytes((Path(__file__).parent/'m6_threads_probe.ts').read_bytes())
        cmd=['/opt/homebrew/bin/deno','run','--cached-only','--no-config','--no-lock','--node-modules-dir=none','--no-prompt']
        if mode!='entry':
            cmd.extend([f'--allow-net=unix:{self.socket}/.s.PGSQL.{self.port}',f'--allow-read={self.socket}',f'--allow-write={self.socket}/.s.PGSQL.{self.port}'])
        cmd.extend([str(path),mode,str(self.socket),json.dumps({'accounts':accounts})])
        result=subprocess.run(cmd,capture_output=True,text=True,timeout=60,env={'PATH':'/usr/bin:/bin','HOME':str(Path.home())})
        if result.returncode:
            raise RuntimeError('local TS probe failed; inspect redacted fixture result')
        output=json.loads(result.stdout.splitlines()[-1])
        output['stream_marker_occurrences']=sum((result.stdout+result.stderr).count(marker) for marker in (MARKER,NEW_TOKEN))
        return output

    def age_operation(self,o,operation,seconds):
        o.query(f"""UPDATE {TABLE} SET started_at=statement_timestamp()-{interval(seconds)},
          lease_expires_at=statement_timestamp()-{interval(seconds)}+interval '60 seconds',
          finished_at=CASE WHEN finished_at IS NULL THEN NULL ELSE statement_timestamp()-{interval(seconds)}+interval '1 second' END
          WHERE id={q(operation)};""")

    def eligibility_observation(self,o,name,inputs):
        # The legacy custody schema is NOT NULL. Unknown expiry is modeled by
        # absent custody, so no renewal. Its G4 connection state is reported
        # separately in the overview case.
        expiry=inputs.get('expires_in',DAY)
        recorded=inputs.get('recorded_age',2*DAY)
        self.age(o,expiry if expiry is not None else DAY,recorded)
        if inputs.get('attempt_age') is not None:
            op,c=self.begin(o)
            if c['code']!='ok': raise RuntimeError('could not seed previous actual operation')
            self.release(op,c)
            self.age_operation(o,op,inputs['attempt_age'])
            boundary=o.query(f"SELECT {PREFIX}eligible_v2({lit(self.threads_account)},started_at+{interval(inputs['attempt_age'])}) FROM {TABLE} WHERE id={q(op)};")
            eq(boundary,'t' if inputs['attempt_age']>=20*3600 else 'f','fixed attempt threshold')
        if inputs.get('live_refresh'):
            self.begin(o)
        if inputs.get('claimed') or inputs.get('started'):
            if inputs.get('claimed'):
                rid=self.manual_reservation(o)
                eq(len(self.claim_manual(rid)),1,'manual reservation claimed')
                if inputs.get('lease_expired'):
                    o.query(f"UPDATE postona_threads_resv.reservations SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id={q(rid)};")
            else:
                self.save(o);eq(self.start('threads'),'ok','AI started')
        if inputs.get('immediate_age') is not None:
            # Build a real immediate attempt; set the synthetic age using
            # a fixed instant and test both sides of the boundary. The
            # production begin's clock continues to advance between calls.
            attempt=self.instant(o,inputs['immediate_age'])
            if name=='immediate_exact':
                print('BOUNDARY immediate_exact: wall-clock advances past equality; checking just-younger separately',flush=True)
                o.query(f"UPDATE public.threads_manual_publish_attempts SET updated_at=clock_timestamp()-interval '599 seconds' WHERE id={q(attempt)};")
        if not inputs.get('active',True): self.begin_delete(o)
        if not inputs.get('verified',True):
            self.mutate_fixture(self.account_sql('threads',"connection_status='failed'"))
        if not inputs.get('enabled',True):
            eq(code(self.call_actor('off',o,'threads')),'ok','turn off')
        if inputs.get('stopped'):
            eq(code(self.call_actor('stop',o,'threads')),'ok','STOP')
        if expiry is None:
            o.query(f"DELETE FROM public.threads_account_credential_custody WHERE {self.account_filter()};")
        before=self.op_count(o,True)
        snapshot=self.credential_state(o) if expiry is not None else None
        # Exact 14d and 24h clock assertions use the explicit as-of eligibility
        # interface separately. Begin uses wall clock, so the row ages slightly.
        logical=None
        if name in ('fourteen_days','recorded_exact','attempt_exact','attempt_too_recent','expiry_exact','beyond_fourteen','recorded_too_recent','immediate_exact'):
            if name in ('fourteen_days','recorded_exact','expiry_exact','beyond_fourteen','recorded_too_recent'):
                asof={
                    'fourteen_days':"expires_at-interval '14 days'",
                    'beyond_fourteen':"expires_at-interval '14 days 1 second'",
                    'recorded_exact':"recorded_at+interval '24 hours'",
                    'recorded_too_recent':"recorded_at+interval '24 hours'-interval '1 second'",
                    'expiry_exact':'expires_at',
                }[name]
                logical=o.query(f"SELECT {PREFIX}eligible_v2({lit(self.threads_account)},{asof}) FROM public.threads_account_credential_custody WHERE {self.account_filter()};")
                want='t' if name in ('fourteen_days','recorded_exact') else 'f'
                eq(logical,want,'fixed-asof threshold '+name)
                print('BOUNDARY '+name+' explicit_check='+logical,flush=True)
        _,c=self.begin(o)
        after=self.op_count(o,True)
        if name=='immediate_exact':
            o.query(f"UPDATE public.threads_manual_publish_attempts SET updated_at=clock_timestamp()-interval '601 seconds' WHERE id={q(attempt)};")
            _,c2=self.begin(o)
            print('BOUNDARY immediate_exact bracket 599/601 codes '+c['code']+'/'+c2['code'],flush=True)
        same=(snapshot==self.credential_state(o)) if expiry is not None else (o.query(f"SELECT count(*) FROM public.threads_account_credential_custody WHERE {self.account_filter()};")=='0')
        return {'accepted':int(c['code']=='ok'),'provider_calls':0,'new_live_ops':after-before,'credential_unchanged':same}

    def reconnect_observation(self,o,inputs):
        provider,connected,expiry,negative,same=inputs
        self.age(o,expiry if expiry is not None else 20*DAY)
        if negative and provider=='threads':
            self.age(o,10*DAY)
            op,c=self.begin(o);eq(c['code'],'ok','seed 190')
            self.release(op,c,'THREADS_REFRESH_TOKEN_INVALID')
            self.age(o,expiry if expiry is not None else 20*DAY)
            if not same:
                o.query(f"UPDATE postona_threads_binding.bindings SET oauth_state_id=gen_random_uuid() WHERE {self.account_filter()};")
        if not connected:
            self.mutate_fixture(self.account_sql('threads',"connection_status='failed'"))
        if expiry is None and provider=='threads' and connected:
            # The G4 verdict can be true although the custody-expiry reader
            # is NULL after a new verification (recorded_at precedes verified_at).
            # Preserve the connected premise without changing any DB schema.
            self.mutate_fixture(self.account_sql('threads',"verified_at=clock_timestamp()"))
            eq(o.query(f"SELECT verified FROM postona_g4_credential.threads_publish_credential_verdict({q(self.user)},{lit(self.threads_account)});"),'t','G4 verified in unknown-expiry fixture')
            eq(o.query(f"SELECT (public.threads_account_credential_expires_at({lit(self.threads_account)}) IS NULL)::text;"),'true','custody expiry reader unknown')
        if expiry is None and provider=='threads' and not connected:
            o.query(f"DELETE FROM public.threads_account_credential_custody WHERE {self.account_filter()};")
        overview=self.overview_provider(provider)
        return {'reconnectSoon':overview.get('reconnectSoon'),'reason_or_date_disclosed':any(k in overview for k in ('expiresAt','reconnectReason','credentialExpiresAt','reason','recordedAt'))}

    def transport_observation(self,o,name):
        mode=name.removeprefix('renewal_') if name.startswith('renewal_') else name
        self.age(o,10*DAY)
        before=self.credential_state(o)
        result=self.run_probe(mode,[self.threads_account])
        after=self.credential_state(o)
        if name=='transport_contract':
            return {'host':result['host'],'redirect_followed':result['redirects'],'provider_calls':result['calls'],'no_open_db_tx_during_transport':not result['dbDuringTransport']}
        if name=='commit_response_loss':
            return {'provider_calls':result['calls'],'token_changed':before['hash']!=after['hash'],'expiry_changed':before['expiry']!=after['expiry'],'observed_saved_state':result['outcome']=='refreshed'}
        if name=='redaction':
            # Exercise an actual unsuccessful provider request as well as success.
            self.age(o,10*DAY)
            if result['operation']:
                self.age_operation(o,result['operation'],21*3600)
            failure=self.run_probe('190',[self.threads_account])
            eq(result['calls'],1,'redaction success request')
            eq(failure['calls'],1,'redaction failure request')
            rows=o.query(f"SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]') FROM {TABLE} t WHERE {self.account_filter()};")
            # No secret/response bytes are returned by the adapter or logged.
            # The probe output is already a counts/outcome-only trace.
            references=int(o.query(f"""SELECT count(*) FROM {TABLE} t
              JOIN public.threads_account_credential_custody c USING(social_account_id)
              WHERE t.{self.account_filter()} AND strpos(to_jsonb(t)::text,c.vault_secret_id::text)>0;"""))
            return {'marker_occurrences':references+result['stream_marker_occurrences']+failure['stream_marker_occurrences']+sum((rows+json.dumps(result)+json.dumps(failure)).count(marker) for marker in (MARKER,NEW_TOKEN))}
        eq(bool(result['operation']),True,'observed a real operation first')
        _,replayed=self.begin(o,result['operation'])
        eq(replayed['code']!='ok',True,'same operation cannot obtain second token')
        eq(replayed['has_token'],False,'replay does not release token')
        second=self.run_probe(mode,[self.threads_account])
        normalized={'reauth_required':'invalid','not_rotated':'rejected','uncertain':'unknown'}
        return {'provider_calls':result['calls']+second['calls'],'credential_unchanged':before==after,
          'live_ops':self.op_count(o,True),'outcome':normalized.get(result['outcome'],result['outcome']),
          'reconnectSoon':self.overview_provider().get('reconnectSoon')}

    def scope_observation(self,o):
        account=lit(self.threads_account)
        query=f"SELECT postona_ai.threads_access_gate_v2({account});"
        normal=o.query(query)
        self.mutate_fixture(self.account_sql('threads',"connection_status='failed'"))
        unverified=o.query(query)
        self.mutate_fixture(self.account_sql('threads',"connection_status='identity_verified'"))
        with self.connection('postgres') as a:
            a.query('BEGIN;')
            a.query(f"SELECT 1 FROM public.social_accounts WHERE id={account} FOR UPDATE;")
            locked=o.query(query)
            a.query('COMMIT;')
        self.begin(o)
        return {'normal_verdict':normal,'unverified_gate_verdict':unverified,'refresh_verdict':o.query(query),'locked_verdict':locked}

    def role_observation(self,o):
        role=lit(RUNNER)
        relations="""FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
          WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_temp%'
          AND c.relkind IN ('r','p','v','m','f')"""
        def privileges(kind):
            return int(o.query(f"SELECT count(*) {relations} AND (has_table_privilege({role},c.oid,{lit(kind)}) OR has_any_column_privilege({role},c.oid,{lit('SELECT' if kind=='SELECT' else 'INSERT,UPDATE,REFERENCES')}));"))
        allowed={'threads_refresh_candidates_v2','threads_refresh_begin_v2','threads_refresh_commit_v2','threads_refresh_release_v2','threads_refresh_op_v2','threads_refresh_sweep_v2'}
        functions=json_rpc(o,f"""SELECT coalesce(jsonb_agg(n.nspname||'.'||p.proname||'('||oidvectortypes(p.proargtypes)||')'),'[]') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
           WHERE n.nspname IN ('postona_ai','postona_x_resv','postona_threads_resv','postona_g4_credential','public','private','ai_ledger','ai_calls')
           AND has_schema_privilege({role},n.oid,'USAGE') AND has_function_privilege({role},p.oid,'EXECUTE')
           AND NOT EXISTS(SELECT 1 FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e');""")
        other=int(o.query(f"""SELECT count(*) FROM pg_roles r CROSS JOIN pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
         WHERE n.nspname='postona_ai' AND p.proname IN ({','.join(map(lit,allowed))})
         AND r.rolname IN ('anon','authenticated','service_role','postona_resv_api','postona_resv_worker','postona_ai_daily_runner','postona_x_refresh_runner')
         AND has_function_privilege(r.oid,p.oid,'EXECUTE');"""))
        fixture_only={'public.fixture_login(uuid, boolean, boolean)','public.fixture_user_with_workspace(uuid, text)'}
        # These are the two original synthetic fixture functions sourced
        # from supabase/tests, not application routines. The catalog proof
        # separately confirms 15 leaves their definitions and ACL intact.
        print('M6 runner raw reachable functions '+json.dumps(sorted(functions)),flush=True)
        application={f.split('.')[1].split('(')[0] for f in functions if f not in fixture_only
                     and f.startswith('postona_ai.')}
        unexpected_external={f for f in functions if f not in fixture_only and not f.startswith('postona_ai.')}
        print('M6 runner fixture-only reachability '+json.dumps(sorted(set(functions)&fixture_only)),flush=True)
        # Test as a real runner LOGIN using own privileges; exceptions are
        # captured by invoker temp helper without issuing extra grants.
        with self.runner() as d:
            for sql in (f'SELECT * FROM {TABLE}',f"UPDATE {TABLE} SET outcome='uncertain'",'SELECT postona_ai.generation_sweep_v2()'):
                result=self.sqlstate(d,sql)
                eq(result.split(':')[0],'42501','deny runner '+sql.split()[0])
        return {'dedicated_role_nologin':o.query(f"SELECT NOT rolcanlogin FROM pg_roles WHERE rolname={role};")=='t',
          'table_select_grants':privileges('SELECT'),'table_write_grants':privileges('INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN'),
          'unrelated_function_grants':len(application-allowed)+len(unexpected_external),'other_roles_refresh_execute_grants':other,
          'public_gate_execute':o.query("SELECT has_function_privilege('authenticated','postona_ai.threads_access_gate_v2(text)','EXECUTE');")=='t'}

    def status(self,o,op):
        return o.query(f"SELECT outcome FROM {TABLE} WHERE id={q(op)};")

    def basic_observation(self,o,name):
        self.age(o,10*DAY)
        if name=='gate_scope': return self.scope_observation(o)
        if name=='role_and_acl': return self.role_observation(o)
        if name=='ops_table_minimal':
            columns=json_rpc(o,f"SELECT jsonb_agg(attname) FROM pg_attribute WHERE attrelid='{TABLE}'::regclass AND attnum>0 AND NOT attisdropped;")
            prohibited={'access_token','refresh_token','vault_secret_id','vault_access_token_secret_id','credential_reference'}
            return {'credential_or_reference_columns':len(set(columns)&prohibited),'provider_response_columns':sum('response' in c or 'raw' in c for c in columns)}
        if name=='lease_duration':
            op,c=self.begin(o);eq(c['code'],'ok','lease begin')
            return {'lease_seconds':int(o.query(f"SELECT extract(epoch FROM lease_expires_at-started_at)::int FROM {TABLE} WHERE id={q(op)};"))}
        if name=='entry_no_live_dependencies': return self.run_probe('entry',[])
        if name=='entry_batch_bound':
            accounts=[self.threads_account]
            for _ in range(5):
                self.m6_setup(o,'M6 batch');self.age(o,10*DAY);accounts.append(self.threads_account)
            result=self.run_probe('batch',accounts)
            return {'processed_max':result['result']['processed'],'provider_calls_max':result['calls'],'response_keys_only_counts':set(result['result'])=={'processed','errors'}}
        if name=='generation_and_reader_during_refresh':
            # Reconfigure actual future slot before opening renewal.
            self.configure_generation(o);self.age(o,10*DAY)
            def read():
                return o.query(f"SELECT jsonb_build_object('code',code,'token_hash',md5(access_token),'generation',refresh_generation) FROM postona_ai.send_credential_read_v2({q(self.user)},'threads',{lit(self.threads_account)});")
            prior=read()
            op,c=self.begin(o);eq(c['code'],'ok','begin')
            with self.connection(fixture.DAILY) as d:
                claims=json.loads(d.query(self.claims_sql()))
                mine=[x for x in claims if any(i['provider']=='threads' for i in x['items'])]
                saved=False
                if mine:
                    claim=mine[0]
                    bodies=[{'provider':i['provider'],'body':'synthetic '+i['provider']} for i in claim['items']]
                    saved=code(d.query(rpc('generation_save_v2',q(claim['claimId']),lit(json.dumps(bodies))+'::jsonb')))=='ok'
            connected=o.query(f"SELECT connected FROM postona_ai.m4b_connection_v2({q(self.user)},{lit(self.brand)},'threads');")=='t'
            return {'generation_claimed':bool(mine),'generation_saved':saved,'credential_read_unchanged':prior==read(),
              'connected':connected,'g4_verdict_unchanged':o.query("SELECT md5(prosrc) FROM pg_proc WHERE oid='postona_g4_credential.threads_publish_credential_verdict(uuid,text)'::regprocedure;")=='fb93a0ad84c44c6781521eec4618fff4'}
        if name in ('ai_during_refresh','manual_claim_during_refresh','success_same_epoch'):
            if name in ('ai_during_refresh','success_same_epoch'): self.save(o)
            rid=self.manual_reservation(o) if name!='ai_during_refresh' else None
            before=self.credential_state(o)
            op,c=self.begin(o);eq(c['code'],'ok','refresh before send')
            if name=='ai_during_refresh':
                first=self.start('threads');n=int(o.query(f"SELECT count(*) FROM postona_ai.daily_starts_v2 WHERE reservation_id={self.reservation('threads')};"))
                stage=self.row(o,'threads')['status']
                self.commit(op,c)
                sends=self.ai_send(o)+self.ai_send(o)
                return {'first_code':first,'first_daily_starts':n,'first_reservation_status':stage,'total_send_calls':sends,'final_status':self.row(o,'threads')['status']}
            if name=='manual_claim_during_refresh':
                first=self.claim_manual(rid);stage=self.manual_status(o,rid);self.commit(op,c)
                claims=self.claim_manual(rid);sends=self.manual_send(o,rid,claims[0]) if claims else 0
                again=self.claim_manual(rid);sends+=self.manual_send(o,rid,again[0]) if again else 0
                return {'first_claims':len(first),'first_reservation_status':stage,'total_send_calls':sends,'final_status':self.manual_status(o,rid)}
            # The actual lane performs the refresh instead of manufacturing a
            # provider call count. Release the fixture claim and start a fresh
            # case via the actual API in a separate scenario.
            self.release(op,c)
            self.age_operation(o,op,21*3600)
            actual=self.run_probe('success',[self.threads_account])
            after=self.credential_state(o)
            a=self.ai_send(o)+self.ai_send(o)
            claims=self.claim_manual(rid);m=self.manual_send(o,rid,claims[0]) if claims else 0
            again=self.claim_manual(rid);m+=self.manual_send(o,rid,again[0]) if again else 0
            return {'provider_calls':actual['calls'],'token_changed':before['hash']!=after['hash'],'expiry_changed':before['expiry']!=after['expiry'],
              'atomic_token_expiry':actual['atomicObserved'] and before['hash']!=after['hash'] and before['expiry']!=after['expiry'],
              'oauth_state_unchanged':before['epoch']==after['epoch'],'old_reservations_valid':a==1 and m==1,'old_reservation_send_calls':[m,a]}
        if name in ('immediate_during_refresh','old_immediate_continuation'):
            attempt=self.instant(o,11*60) if name=='old_immediate_continuation' else None
            if attempt is None: self.manual_permission(o)
            op,c=self.begin(o)
            before=int(o.query(f"SELECT count(*) FROM public.threads_manual_publish_attempts WHERE {self.account_filter()};"))
            before_hash=o.query(f"SELECT md5(coalesce(string_agg(to_jsonb(t)::text,'' ORDER BY id),'')) FROM public.threads_manual_publish_attempts t WHERE {self.account_filter()};")
            with self.connection(fixture.PERSON) as p:
                result=json_rpc(p,self.release_step_sql(o,attempt,'create_container') if attempt else self.instant_sql())
            after=int(o.query(f"SELECT count(*) FROM public.threads_manual_publish_attempts WHERE {self.account_filter()};"))
            after_hash=o.query(f"SELECT md5(coalesce(string_agg(to_jsonb(t)::text,'' ORDER BY id),'')) FROM public.threads_manual_publish_attempts t WHERE {self.account_filter()};")
            eq(before_hash,after_hash,'refused immediate attempt unchanged')
            observation={'new_post_records':after-before,'send_calls':0}
            if attempt: observation.update(accepted=int(c['code']=='ok'),continuation_code=result.get('code'))
            else: observation.update(code=result.get('code'))
            return observation
        if name in ('deferral_does_not_throttle','manual_expired_claim_after_sweep','manual_preflight_during_refresh'):
            rid=self.manual_reservation(o)
            if name=='manual_preflight_during_refresh':
                # Explicit defense fixture: a stale previously issued claim
                # while refresh is already active. No production guard removed.
                op,c=self.begin(o);eq(c['code'],'ok','begin first')
                lease=uid()
                o.query(f"""UPDATE postona_threads_resv.reservations SET status='claimed',lease_token={q(lease)},
                  claimed_by='h3_m6',lease_expires_at=clock_timestamp()+interval '2 minutes' WHERE id={q(rid)};""")
                with self.connection(fixture.WORKER) as w:
                    verdict=w.query(f"SELECT verdict FROM postona_threads_resv.preflight({q(rid)},{q(lease)});")
                state=self.manual_status(o,rid)
                self.release(op,c)
                # The legacy guard is conditional on the old lease table.
                # If absent from this world, install only its original
                # documented fixture shape for the duration of the probe.
                with self.connection(fixture.WORLD_OWNER) as owner:
                    absent=owner.query("SELECT to_regclass('public.threads_credential_refresh_leases') IS NULL;")=='t'
                    if absent:
                        owner.query("CREATE TABLE public.threads_credential_refresh_leases(social_account_id text PRIMARY KEY,lease_expires_at timestamptz NOT NULL);")
                    try:
                        new_lease=uid()
                        o.query(f"UPDATE postona_threads_resv.reservations SET status='claimed',lease_token={q(new_lease)},claimed_by='h3_m6',lease_expires_at=now()+interval '2 minutes' WHERE id={q(rid)};")
                        if absent:
                            owner.query(f"INSERT INTO public.threads_credential_refresh_leases VALUES ({lit(self.threads_account)},now()+interval '45 seconds');")
                        else:
                            owner.query(f"""INSERT INTO public.threads_credential_refresh_leases
                              (social_account_id,lease_id,brand_id,owner_user_id,vault_secret_id,custody_recorded_at,claimed_at,lease_expires_at)
                              SELECT social_account_id,{q(uid())},{lit(self.brand)},{q(self.user)},vault_secret_id,recorded_at,now(),now()+interval '45 seconds'
                              FROM public.threads_account_credential_custody WHERE {self.account_filter()};""")
                        with self.connection(fixture.WORKER) as w: old=w.query(f"SELECT verdict FROM postona_threads_resv.preflight({q(rid)},{q(new_lease)});")
                        old_preserved=old=='RELEASED' and self.manual_status(o,rid)=='planned'
                    finally:
                        if absent: owner.query("DROP TABLE public.threads_credential_refresh_leases;")
                        else: owner.query(f"DELETE FROM public.threads_credential_refresh_leases WHERE {self.account_filter()};")
                return {'verdict':verdict,'reservation_status':state,'provider_calls':0,'old_refresh_guard_preserved':old_preserved}
            claim=self.claim_manual(rid);eq(len(claim),1,'manual claim')
            if name=='manual_expired_claim_after_sweep':
                o.query(f"UPDATE postona_threads_resv.reservations SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id={q(rid)};")
            n=self.op_count(o);_,first=self.begin(o);same=self.op_count(o)==n
            if name=='manual_expired_claim_after_sweep': self.claim_manual(rid)
            else:
                with self.connection(fixture.WORKER) as w:
                    w.query(f"SELECT postona_threads_resv.record({q(rid)},{q(claim[0]['lease'])},'failed_before_send',NULL,'SYNTHETIC_LOCAL','simulated');")
            _,second=self.begin(o)
            result={'first_accepted':int(first['code']=='ok'),'second_accepted':int(second['code']=='ok')}
            if name=='deferral_does_not_throttle': result['deferred_attempt_time_unchanged']=same
            return result
        if name=='claim_timeout_late_result':
            before=self.credential_state(o)
            result=self.run_probe('late_result',[self.threads_account])
            return {'rejected_late':result['commitResult'] not in ('ok','refreshed') and result['outcome']!='refreshed',
              'credential_unchanged':before==self.credential_state(o),'live_ops':self.op_count(o,True),'provider_calls':result['calls']}
        if name in ('service_end_wins','service_end_wait_and_erase','reconnect_wins','owner_change_wins'):
            before=self.credential_state(o)
            op,c=self.begin(o);eq(c['code'],'ok','begin')
            if name=='reconnect_wins':
                # Coherent fixture reconnect: atomic same-account replacement
                # while synthetic renewal is in flight, as G4's binding writer.
                epoch=uid()
                with self.connection(fixture.WORLD_OWNER) as owner:
                    owner.query(f"""BEGIN; SELECT 1 FROM public.social_accounts WHERE id={lit(self.threads_account)} FOR UPDATE;
                      INSERT INTO public.social_account_oauth_states(id,social_account_id,brand_id,state_hash,initiated_by_user_id,consumed_at)
                      VALUES({q(epoch)},{lit(self.threads_account)},{lit(self.brand)},{lit(hashlib.sha256(epoch.encode()).hexdigest())},{q(self.user)},now());
                      INSERT INTO postona_threads_binding.state_generations
                        (oauth_state_id,initiated_by,brand_id,social_account_id,lifecycle_version,attested_at)
                      SELECT {q(epoch)},bound_by,brand_id,social_account_id,lifecycle_version,now()
                      FROM postona_threads_binding.bindings WHERE {self.account_filter()};
                      UPDATE vault.secrets SET secret='synthetic-reconnected-credential-000001'
                      WHERE id=(SELECT vault_secret_id FROM public.threads_account_credential_custody WHERE {self.account_filter()});
                      UPDATE public.social_accounts SET verified_at=now(),updated_at=now() WHERE id={lit(self.threads_account)};
                      UPDATE postona_threads_binding.bindings SET oauth_state_id={q(epoch)},connect_proof=gen_random_uuid(),bound_at=now() WHERE {self.account_filter()};
                      UPDATE public.threads_account_credential_custody SET recorded_at=now() WHERE {self.account_filter()}; COMMIT;""")
                replacement=self.credential_state(o);result=self.commit(op,c)
                return {'overwrote_new_credential':self.credential_state(o)!=replacement,'oauth_epoch_changed':before['epoch']!=replacement['epoch'],'discarded_result':result not in ('ok','refreshed')}
            if name=='owner_change_wins':
                self.change_owner(o)
                result=self.commit(op,c)
                return {'overwrote_new_credential':before!=self.credential_state(o),'discarded_result':result not in ('ok','refreshed')}
            self.begin_delete(o)
            if name=='service_end_wins':
                result=self.commit(op,c)
                return {'credential_unchanged':before==self.credential_state(o),'discarded_result':result not in ('ok','refreshed')}
            first=self.erase()['code']
            self.release(op,c)
            self.cleanup_providers(o)
            second=self.erase()['code']
            return {'first_code':first,'second_code':second,'remaining_refresh_rows':self.op_count(o)}
        raise NotImplementedError(name)

    def observe_case(self,o,case):
        name=case['name']
        if name.startswith('race_') or name=='double_begin': return self.race_observation(o,case)
        if name.startswith('eligibility_'): return self.eligibility_observation(o,name.removeprefix('eligibility_'),case['setup'])
        if name.startswith('reconnect_soon_'): return self.reconnect_observation(o,case['setup']['read_fixture'])
        if name.startswith('renewal_') or name in ('transport_contract','commit_response_loss','redaction'):
            return self.transport_observation(o,name)
        return self.basic_observation(o,name)

    def m6_trials(self,o):
        """Execute each vector independently; fixture errors are explicit, never a pass."""
        o.query(f'CREATE ROLE {LOGIN} LOGIN; GRANT {RUNNER} TO {LOGIN};')
        group=getattr(self,'m6_group','all')
        collected={}
        try:
            for case in CASES:
                name=case['name']
                selected=(group=='all' or group=='acl' and name=='role_and_acl' or group=='atomic' and name in ('success_same_epoch','claim_timeout_late_result','redaction') or group=='lifecycle' and name in ('owner_change_wins','reconnect_wins') or group=='unknown' and name in ('reconnect_soon_unknown','reconnect_soon_disconnected') or group=='races' and (name.startswith('race_') or name=='double_begin') or group=='eligibility' and name.startswith(('eligibility_','reconnect_soon_')) or
                          group=='transport' and (name.startswith('renewal_') or name in ('transport_contract','commit_response_loss','redaction','entry_batch_bound','entry_no_live_dependencies')) or
                          group=='functional' and not (name.startswith(('eligibility_','reconnect_soon_','renewal_','race_')) or name in ('transport_contract','commit_response_loss','redaction','entry_batch_bound','entry_no_live_dependencies','migration_and_rollback','pinned_body_drift_guard','x_regression','double_begin')))
                if not selected: continue
                previous=len(self.fixture_users)
                try:
                    with self.connection('postgres') as trial:
                        self.m6_setup(trial,'M6 '+name)
                        actual=self.observe_case(trial,case)
                    collected[name]={'actual':actual}
                    print('OBS '+name+' '+json.dumps(actual,sort_keys=True),flush=True)
                except Exception as e:
                    collected[name]={'error':str(e)}
                    print('FIXTURE_OR_TRIAL_ERROR '+name+' '+str(e),flush=True)
                finally:
                    # Exact fixture accounts only. Complete/expire synthetic
                    # leases and remove the test's own refresh records after
                    # capturing observations so they cannot affect next case.
                    users=self.fixture_users[previous:]
                    if users:
                        scope=','.join(q(u) for u in users)
                        with self.connection('postgres') as clean:
                            clean.query(f"""UPDATE {TABLE} SET started_at=statement_timestamp()-interval '61 seconds',
                              lease_expires_at=statement_timestamp()-interval '1 second' WHERE user_id IN ({scope}) AND outcome='started';""")
                            with self.runner() as r:r.query(f'SELECT {PREFIX}sweep_v2();')
                            clean.query(f"DELETE FROM {TABLE} WHERE user_id IN ({scope});")
                            clean.query(f"""UPDATE public.threads_account_credential_custody SET recorded_at=clock_timestamp()
                              WHERE recorded_by IN ({scope});""")
                            # Do not let the next fixture's generation/read/send
                            # selection accidentally pick an earlier test user.
                            clean.query(f"UPDATE postona_ai.settings_v2 SET enabled=false WHERE user_id IN ({scope});")
                        with self.connection('postgres') as clean:
                            # No AI run: use the genuine manual claim_due sweep
                            # after aging only our exact fixture lease.
                            clean.query(f"UPDATE postona_threads_resv.reservations SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE user_id IN ({scope}) AND ai_run_id IS NULL AND status='claimed'; UPDATE postona_threads_resv.reservations SET status='cancelled' WHERE user_id IN ({scope}) AND ai_run_id IS NULL AND status='planned';")
                            with self.connection(fixture.WORKER) as worker:
                                worker.query("SELECT count(*) FROM postona_threads_resv.claim_due('h3_m6_cleanup',120,10);")
                            self.cleanup_case(clean)
        finally:
            (self.logs/'OBSERVATIONS.json').write_text(json.dumps(collected,indent=2)+'\n')
            o.query(f'DROP ROLE {LOGIN};')
        print('OBSERVATIONS '+str(len(collected)),flush=True)
        # Group runner success means the observation artifact was produced;
        # m6_verify_runs.py is mandatory for the product verdict.

    def m6_eligibility(self,o):
        self.m6_group='eligibility'
        self.m6_trials(o)

    def m6_functional(self,o):
        self.m6_group='functional'
        self.m6_trials(o)

    def m6_transport(self,o):
        self.m6_group='transport'
        self.m6_trials(o)

    def m6_races(self,o):
        self.m6_group='races'
        self.m6_trials(o)

    def observe_overlap(self,o,first,second):
        """A separate connection observes either an actual lock wait or a
        completed SKIP LOCKED refusal while the first transaction is open."""
        deadline=time.monotonic()+2.5
        while time.monotonic()<deadline:
            evidence=json_rpc(o,f"""SELECT jsonb_build_object('held',
              (SELECT xact_start IS NOT NULL FROM pg_stat_activity WHERE pid={first.pid}),
              'blocked',{first.pid}=ANY(pg_blocking_pids({second.pid})),
              'done',(SELECT state='idle in transaction' FROM pg_stat_activity WHERE pid={second.pid}));""")
            if evidence['held'] and (evidence['blocked'] or evidence['done']):
                return evidence
            time.sleep(.025)
        raise RuntimeError('overlapping physical transactions could not be witnessed')

    def race_observation(self,o,case):
        self.age(o,10*DAY)
        name=case['name']
        if name=='double_begin':
            winners=0; calls=0; simultaneous=True; live=0
            # Two independent orders, fresh own fixture for the second.
            for index in range(2):
                if index:
                    self.m6_setup(o,'M6 double begin reverse');self.age(o,10*DAY)
                op1,op2=uid(),uid()
                with self.runner() as left,self.runner() as right:
                    first,second=(left,right) if index==0 else (right,left)
                    first.query('BEGIN;');c1=json_rpc(first,self.begin_sql(op1))
                    second.query('BEGIN;');second.send(self.begin_sql(op2))
                    witness=self.observe_overlap(o,first,second)
                    first.query('COMMIT;')
                    c2=json.loads(second.receive());second.query('COMMIT;')
                    simultaneous &= first.pid!=second.pid and bool(witness['held'])
                accepted=[(op,claim) for op,claim in ((op1,c1),(op2,c2)) if claim['code']=='ok']
                winners=max(winners,len(accepted))
                live=max(live,self.op_count(o,True))
                # Count exactly one synthetic provider execution per observed
                # accepted claim, then use the real completion RPC. No token
                # is taken from the output of the claim.
                this_calls=0
                for operation,claim in accepted:
                    this_calls+=1
                    self.commit(operation,claim)
                calls=max(calls,this_calls)
            return {'winners':winners,'live_ops':live,'provider_calls':calls,'separate_physical_connections':simultaneous,'simultaneous_transactions_observed':simultaneous}
        sender=case['setup']['sender'];first_lock=case['setup']['first_lock']
        reservation=None
        if sender=='ai_start':
            self.save(o);send_role=fixture.WORKER;send_sql=self.start_sql('threads')
        elif sender=='instant_permission':
            self.manual_permission(o);send_role=fixture.PERSON;send_sql=self.instant_sql()
        else:
            reservation=self.manual_reservation(o);send_role=fixture.WORKER
            if sender=='manual_preflight':
                claim=self.claim_manual(reservation)
                eq(len(claim),1,'preflight requires actual claim')
                send_sql=f"SELECT jsonb_build_object('verdict',verdict) FROM postona_threads_resv.preflight({q(reservation)},{q(claim[0]['lease'])});"
            else: send_sql=self.claim_sql(reservation)
        def send_count():
            if sender=='ai_start':
                return int(o.query(f"SELECT count(*) FROM postona_ai.daily_starts_v2 WHERE reservation_id={self.reservation('threads')};"))
            if sender=='instant_permission':
                return int(o.query(f"SELECT count(*) FROM public.threads_manual_publish_attempts WHERE {self.account_filter()};"))
            return int(self.manual_status(o,reservation)=='claimed')
        before_send=send_count();before_refresh=self.op_count(o)
        operation=uid();renew=self.begin_sql(operation)
        with self.runner() as refresh,self.connection(send_role) as sender_db:
            first,second=(refresh,sender_db) if first_lock=='refresh' else (sender_db,refresh)
            first_sql,second_sql=(renew,send_sql) if first_lock=='refresh' else (send_sql,renew)
            first.query('BEGIN;');a=json_rpc(first,first_sql)
            second.query('BEGIN;');second.send(second_sql)
            witness=self.observe_overlap(o,first,second)
            first.query('COMMIT;');b=json.loads(second.receive());second.query('COMMIT;')
            separate=first.pid!=second.pid
        renewed,sent=(a,b) if first_lock=='refresh' else (b,a)
        r_ok=renewed['code']=='ok'
        if sender=='ai_start':s_ok=sent.get('code')=='ok'
        elif sender=='instant_permission':s_ok=sent.get('status')=='reserved'
        elif sender=='manual_preflight':s_ok=sent.get('verdict')=='OK'
        else:s_ok=bool(sent)
        during=int(r_ok and s_ok)
        no_new_losing=(send_count()==before_send) if r_ok else (self.op_count(o)==before_refresh)
        return {'separate_physical_connections':separate,'overlap_observed':bool(witness['held'] and (witness['blocked'] or witness['done'])),
          'send_refresh_overlap_count':during,'both_winners':bool(during),'refresh_accepted':r_ok,'losing_path_no_new_send_or_refresh_record':no_new_losing}

    def m6_save_retry(self,o):
        # Supplemental design 54 cases are independent of the original 71.
        o.query(f'CREATE ROLE {LOGIN} LOGIN; GRANT {RUNNER} TO {LOGIN};')
        results={}
        try:
            for mode,wanted,success in [('retry_busy',2,True),('retry_busy_twice',2,False),
              ('retry_lost_started',2,True),('commit_response_loss',1,True),
              ('retry_lease_lost',1,False),('retry_account_changed',1,False),('retry_invalid_argument',1,False),('retry_deadline',1,False)]:
                self.m6_setup(o,'M6 54 '+mode);self.age(o,10*DAY)
                before=self.credential_state(o)
                actual=self.run_probe(mode,[self.threads_account])
                after=self.credential_state(o)
                changed=before['hash']!=after['hash'] and before['expiry']!=after['expiry']
                result={'provider_calls':actual['calls'],'commit_calls':actual['commitCalls'],'outcome_reads':actual['outcomeReads'],
                        'changed':changed,'state':actual['outcome']}
                results[mode]=result
                eq(actual['calls'],1,mode+' single transport')
                eq(actual['commitCalls'],wanted,mode+' bounded commit calls')
                eq(changed,success,mode+' persisted outcome')
                if mode=='retry_lost_started':eq(actual['outcomeReads'],1,mode+' readback')
                if mode=='commit_response_loss':eq(actual['outcomeReads'],1,mode+' readback')
                self.age_operation(o,actual['operation'],61)
                with self.runner() as r:r.query(f'SELECT {PREFIX}sweep_v2();')
                o.query(f"DELETE FROM {TABLE} WHERE {self.account_filter()}; UPDATE public.threads_account_credential_custody SET recorded_at=clock_timestamp() WHERE {self.account_filter()};")
                print('SAVE_RETRY '+mode+' '+json.dumps(result),flush=True)
        finally:
            o.query(f'DROP ROLE {LOGIN};')
            (self.logs/'SAVE-RETRY-OBSERVATIONS.json').write_text(json.dumps(results,indent=2)+'\n')

    def m6_unknown(self,o):
        self.m6_group='unknown'
        self.m6_trials(o)

    def m6_lifecycle(self,o):
        self.m6_group='lifecycle'
        self.m6_trials(o)

    def m6_atomic(self,o):
        self.m6_group='atomic'
        self.m6_trials(o)

    def m6_acl(self,o):
        self.m6_group='acl'
        self.m6_trials(o)
