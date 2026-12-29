#!/usr/bin/env python3
"""Run from the candidate root under the m9 offline wrapper, python3 -I -B."""
import importlib.util
import json
import sys
import subprocess
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

assert sys.flags.isolated and __debug__
here = Path(__file__).resolve().parent
scratch = Path(sys.argv[1]).resolve()
assert scratch.parent == Path.home() / 'Developer/postona-pg17-runs'
assert not scratch.is_symlink()
sys.argv = [sys.argv[0], 'queue', str(scratch)]
spec = importlib.util.spec_from_file_location('m10local', here.parent / 'deletion-retry/run.py')
rig = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rig)
core = rig.m4.CORE
up = next(core.glob('25_*.sql'))
down = next((core / 'down').glob('25_*.sql'))
assert 10 <= datetime.now(ZoneInfo('Asia/Tokyo')).hour * 60 + datetime.now(ZoneInfo('Asia/Tokyo')).minute < 1430
assert not any(scratch.glob('*/runs/run-*/data/postmaster.pid'))
folder = scratch / ('queue-' + rig.uuid4().hex[:6])
rig.helper.start_world(folder)

class Proof(rig.Rig,rig.helper.m.base.LocalRig):
    candidate_count = 26
    fixture_additional = ()
    def audit(self, label):
        with self.db(label) as db:
            for role in ('postona_resv_worker','postona_ai_daily_runner','service_role','authenticated','anon','postona_ai_g3_owner','postona_ai_g4_owner'):
                assert db.query(f"""SELECT NOT has_any_column_privilege('{role}','postona_ai.runs_v2','UPDATE')
                  AND NOT has_column_privilege('{role}','postona_x_resv.reservations','ai_run_id','UPDATE')
                  AND NOT has_column_privilege('{role}','postona_threads_resv.reservations','ai_run_id','UPDATE')
                  AND NOT has_table_privilege('{role}','postona_ai.runs_v2','INSERT,DELETE,TRUNCATE')
                  AND NOT has_table_privilege('{role}','postona_ai.runs_v2','SELECT')
                  AND (has_function_privilege('{role}','postona_ai.reservation_matches_v2(uuid,text,uuid,uuid)','EXECUTE') = {str(role=='postona_ai_g3_owner').lower()});""")=='t',role
                assert db.query(f"SELECT has_function_privilege('{role}','postona_ai.due_provider_runs_v2(text[],int)','EXECUTE');")==('t' if role in ('postona_resv_worker','postona_ai_g3_owner') else 'f'),role
        self.result[label]='PASS'

    def setup(self):
        rig.helper.m.base.LocalRig.setup(self)
        for i,person in enumerate([self.fixture_data,self.fixture_data['other']]):
            user,brand,session = (person[k] for k in ('user','brand','session'))
            with self.db(f'consent-{i}',rig.a.PERSON) as actor:
                actor.query(rig.a.claims(user,session))
                tm=actor.query("SELECT to_char(clock_timestamp() AT TIME ZONE 'Asia/Tokyo','HH24:MI');")
                settings=json.dumps({'theme':'synthetic','tone':'plain','frequency':{'perDay':1},'posting_window':{'start':tm,'end':tm}})
                for provider in ('x','threads'):
                    assert json.loads(actor.query(f"SELECT postona_ai.update_settings_with_consent_v2('{brand}','{provider}','{settings}'::jsonb,0,repeat('a',64));"))['code']=='ok'
                    assert json.loads(actor.query(f"SELECT postona_ai.set_enabled_v2('{brand}','{provider}',true);"))['code']=='ok'
            with self.db(f'age-consent-{i}') as db:
                db.query(f"UPDATE postona_ai.consents_v2 SET granted_at=clock_timestamp()-interval '1 day' WHERE user_id='{user}';")

    def test_api(self):
        with self.db('queue') as admin:
            assert admin.query("SELECT inet_server_addr() IS NULL AND current_setting('server_version_num')::int/10000=17;")=='t'
            self.exercise(admin)
        self.result['checks']['matrix_errors']=[]

    def exercise(self,db):
        owner=rig.owner
        f=self.fixture_data
        other=f['other']
        due="postona_ai.due_provider_runs_v2"
        legacy="postona_ai.due_runs_v2"
        worker="postona_resv_worker"
        def note(label):
            self.result["checks"][label]="PASS"
            self.save()
            print(label,flush=True)
        def val(sql,want):
            actual=db.query(sql)
            assert actual==want,(sql[:68],actual[:100],want[:64])
        def role(sql):
            return f"SET LOCAL ROLE {worker}; {sql} RESET ROLE;"
        def start(run):
            return f"SELECT postona_ai.start_v2('{run}',gen_random_uuid())->>'code';"
        def table(p):
            return f"postona_{p}_resv.reservations"
        def queue(p,limit=50):
            return f"SELECT run_id FROM {due}('{{{p}}}',{limit})"
        def install(label,path):
            self.psql(label,'-f',path,role=owner)
        def schema():
            return db.query("""SELECT md5(string_agg(pg_get_functiondef(oid)||proacl::text||proowner::text,'/' ORDER BY proname))
              FROM pg_proc WHERE pronamespace='postona_ai'::regnamespace AND proname IN
              ('due_provider_runs_v2','reservation_matches_v2','due_runs_v2','start_v2');""")
        # Compare the owner, grants and definitions without depending on OIDs.
        original=schema()
        install('out25',down)
        assert db.query(f"SELECT to_regprocedure('{due}(text[],int)') IS NULL AND to_regprocedure('postona_ai.reservation_matches_v2(uuid,text,uuid,uuid)') IS NULL;")=='t'
        install('in25',up)
        assert original==schema()
        note("B8 install down reinstall")
        for bad in ("NULL","'{}'","'{x,other}'","'{NULL}'","'{threads,NULL}'"):
            val(f"""DO $$ BEGIN
              PERFORM * FROM {due}({bad}::text[],50);
              RAISE EXCEPTION 'INVALID_SET_ACCEPTED';
              EXCEPTION WHEN invalid_parameter_value THEN NULL; END $$;""",'')
        for n in ("NULL","0","-1","51"):
            val(f"SELECT count(*) FROM {due}('{{x}}',{n});",'0')
        note("A1 invalid sets")
        # Each scenario has real consent, synthetic claims and normal AI save/start.
        # Populate additional rows through the same owner insert to model an
        # already existing backlog without consuming generation capacity.
        def reserve(run,p,from_run,minutes):
            return f"""SELECT postona_ai.insert_reservation_v2(v.user_id,v.brand_id,'{p}',v.social_account_id,
              '{run}',gen_random_uuid(),date_trunc('minute',clock_timestamp())-interval '{minutes} min',
              v.body,r.bound_lifecycle_version)
              FROM postona_ai.runs_v2 v JOIN {table(p)} r ON r.ai_run_id=v.id WHERE v.id='{from_run}';"""
        def backlog(seed,p,first=3,last=52):
            db.query(f"""DO $$ DECLARE data postona_ai.runs_v2; slot uuid; job uuid; reservation uuid;
            BEGIN
              SELECT * INTO STRICT data FROM postona_ai.runs_v2 WHERE id='{seed}';
              FOR n IN {first}..{last} LOOP
                job:=gen_random_uuid(); reservation:=gen_random_uuid();
                INSERT INTO postona_ai.generation_receipts_v2(user_id,brand_id,slot_at,generation_run_id,mode,saved_xid)
                VALUES(data.user_id,data.brand_id,date_trunc('minute',now())-make_interval(mins=>n),gen_random_uuid(),'mock',pg_current_xact_id())
                RETURNING id INTO slot;
                INSERT INTO postona_ai.runs_v2 SELECT (jsonb_populate_record(data,
                  jsonb_build_object('id',job,'receipt_id',slot,'reservation_id',reservation,'saved_xid',pg_current_xact_id()))).*;
                PERFORM postona_ai.insert_reservation_v2(data.user_id,data.brand_id,data.provider,data.social_account_id,
                  job,reservation,date_trunc('minute',now())-make_interval(mins=>n),data.body,
                  (SELECT bound_lifecycle_version FROM {table(p)} WHERE ai_run_id=data.id));
              END LOOP;
            END $$;""")
        def snapshot(p):
            return db.query(f"""SELECT md5(jsonb_agg(r ORDER BY id)::text) FROM {table(p)} r WHERE ai_run_id IS NOT NULL;
              SELECT count(*) FROM postona_ai.daily_starts_v2 WHERE provider='{p}';
              SELECT count(*) FROM postona_ai.x_daily_quota_v2 q JOIN {table(p)} r ON r.id=q.reservation_id;
              SELECT md5(jsonb_agg((id,credential_generation) ORDER BY id)::text) FROM postona_ai.runs_v2 WHERE provider='{p}';""")
        for p,closed in [('x','threads'),('threads','x')]:
            for same in (True,False):
                db.query('BEGIN;')
                target=self.make(db,f,p,1)
                first=self.make(db,f if same else other,closed,2)
                backlog(first,closed)
                val(f"SELECT count(*) FROM {table(closed)} WHERE ai_run_id IS NOT NULL AND status='planned';",'51')
                if same:
                    val(f"SELECT count(*) FROM {legacy}(50) WHERE provider='{p}';",'0')
                before=snapshot(closed)
                val(role(queue(p)+';'),target)
                val(role(start(target)),'ok')
                val(f"SELECT count(*) FROM postona_ai.daily_starts_v2 WHERE provider='{closed}' AND credential_issued_at IS NOT NULL;",'0')
                val(f"SELECT count(*) FROM {table(closed)} WHERE ai_run_id IS NOT NULL AND outcome_code IS NOT NULL;",'0')
                assert snapshot(closed)==before
                val("SELECT count(*) FROM postona_ai.daily_starts_v2;",'1')
                val(f"SELECT count(*) FROM postona_ai.x_daily_quota_v2;",str(int(p=='x')))
                val(role(queue(p)+';'),'')
                db.query('ROLLBACK;')
                note(f'B1-B2 {p} same={same} 51+1')
        db.query('BEGIN;')
        for i,who in enumerate((f,other)):
            for p in ('x','threads'):
                self.make(db,who,p,2+i*2+(p=='x'))
        val(f"SELECT ARRAY(SELECT run_id FROM {legacy}(50))=ARRAY({queue('x,threads')}) AND (SELECT count(*) FROM {legacy}(50))=4;",'t')
        for p in ('x','threads'):
            val(f"SELECT count(*) FROM {due}('{{{p}}}',1);",'1')
        db.query('ROLLBACK;')
        note('B3 ordering')
        for p,other_p in [('x','threads'),('threads','x')]:
            db.query('BEGIN;')
            run=self.make(db,f,p,1)
            shadow=self.make(db,f,other_p,2)
            db.query(reserve(run,other_p,shadow,5))
            val(queue(other_p,1)+';',shadow)
            val(f"SELECT count(*) FROM {due}('{{{other_p}}}',50) WHERE run_id='{run}';",'0')
            val("SELECT count(*) FROM postona_ai.daily_starts_v2;",'0')
            val("SELECT count(*) FROM postona_ai.x_daily_quota_v2;",'0')
            db.query('ROLLBACK;')
            for col in ['reservation_id','user_id']:
                db.query('BEGIN;')
                bad=self.make(db,f,p,1)
                db.query(f"UPDATE postona_ai.runs_v2 SET {col}=gen_random_uuid() WHERE id='{bad}';")
                val(queue(p)+';','')
                val("SELECT count(*) FROM postona_ai.daily_starts_v2;",'0')
                val("SELECT count(*) FROM postona_ai.x_daily_quota_v2;",'0')
                db.query('ROLLBACK;')
            note(f'B5 read guards {p}')
        def mutant(label,run,sql,expected):
            # Replace only the new query in a rollback-only transaction.
            db.query('SAVEPOINT mutation; '+sql)
            assert db.query(run+';')!=expected,label
            db.query('ROLLBACK TO mutation;')
            note('B8 detected '+label)
        source=up.read_text()
        body=source[source.index('CREATE FUNCTION '+due):].split('$$;',1)[0].replace('CREATE FUNCTION','CREATE OR REPLACE FUNCTION',1)+'$$;'
        def no_binding():
            return '\n'.join(line for line in body.splitlines() if 'reservation_matches_v2' not in line)
        def late_filter():
            raw='\n'.join(line for line in body.splitlines() if '=ANY(p_providers)' not in line)
            return raw.replace('WITH due AS (','WITH all_due AS (').replace('), ranked AS (',"""), due AS (
            SELECT * FROM (SELECT * FROM all_due ORDER BY scheduled_at,id LIMIT 50) z WHERE sns=ANY(p_providers)
          ), ranked AS (""")
        def early_cap():
            return body.replace('), ranked AS (','), first_page AS (SELECT * FROM due ORDER BY scheduled_at,id LIMIT p_limit), ranked AS (').replace('AS n FROM due','AS n FROM first_page')
        db.query('BEGIN;')
        r=self.make(db,f,'threads',1)
        seed=self.make(db,f,'x',2)
        backlog(seed,'x')
        mutant('media-after-cap',queue('threads'),late_filter(),r)
        self.make(db,other,"threads",1)
        correct=db.query(queue('x,threads',2)+';')
        mutant('cap-before-fairness',queue('x,threads',2),early_cap(),correct)
        db.query('ROLLBACK;')
        db.query('BEGIN;')
        for p in ('x','threads'):
            seed=self.make(db,f,p,1 if p=='x' else 2)
            backlog(seed,p,420+(p=='x'),420+(p=='x'))
            val(queue(p)+';',seed)
        val(f"SELECT count(*) FROM {due}('{{x,threads}}',50);",'2')
        db.query('ROLLBACK;')
        note('B3 expired both')
        note('B6 send-role ACL and column privileges')
        # Bound to a provider but also present as a stray in the other table.
        for p,alt in [('x','threads'),('threads','x')]:
            db.query('BEGIN;')
            run=self.make(db,f,p,1)
            seed=self.make(db,f,alt,2)
            bad=reserve(run,alt,seed,4)
            db.query(bad)
            mutant('unbound-'+p,queue(alt,1),no_binding(),seed)
            db.query('ROLLBACK;')
            target=self.make(db,f if p=='x' else other,p,10)
            sibling=self.make(db,f if p=='x' else other,alt,11)
            install('remove-'+p,down)
            for key,fixture in [
                ('duplicate',reserve(target,alt,sibling,12)),
                ('wrong-id',f"UPDATE postona_ai.runs_v2 SET reservation_id=gen_random_uuid() WHERE id='{target}';"),
                ('wrong-user',f"UPDATE postona_ai.runs_v2 SET user_id='{(other if p=='x' else f)['user']}' WHERE id='{target}';")]:
                # Isolated administrator injects drift. The install itself always
                # runs as the ordinary world owner. ON_ERROR_STOP aborts the tx.
                label=key+'-'+p
                path=self.root/(label+'.sql')
                path.write_text("BEGIN;\n"+fixture+f"\nSET SESSION AUTHORIZATION {owner};\n"+source.replace('BEGIN;\n','',1))
                try:
                    self.psql(label,'-f',path)
                except subprocess.CalledProcessError:
                    assert 'QUEUE_BINDING_MISMATCH' in (self.logs/(label+'.log')).read_text(),label
                else:
                    raise AssertionError(label)
                val(f"SELECT to_regprocedure('{due}(text[],int)') IS NULL;",'t')
            install('restore-'+p,up)
            assert schema()==original
            note('B5 preflight '+p)
            # Both clients select the same row before either one starts.
            with self.db('first-'+p) as first,self.db('second-'+p) as second:
                for conn in (first,second):
                    assert conn.query(f"BEGIN; SET LOCAL ROLE {worker}; "+queue(p,1)+';')==target
                assert first.query(start(target))=='ok'
                second.send(start(target))
                rig.wait_for_lock(db,second,first)
                first.query('COMMIT;')
                assert second.receive()=='ALREADY_STARTED'
                second.query('COMMIT;')
            val(f"SELECT count(*) FROM postona_ai.daily_starts_v2 WHERE ai_run_id='{target}';",'1')
            note('B4 parallel '+p)
            # Advance synthetic time only in the explicit maintenance call.
            val(queue(p)+';','')
            val(f"SELECT outcome FROM postona_ai.daily_starts_v2 WHERE ai_run_id='{target}';",'started')
            db.query("SET ROLE postona_resv_worker; SELECT postona_ai.sweep_v2(clock_timestamp()+interval '3 minutes'); RESET ROLE;")
            val(f"SELECT outcome FROM postona_ai.daily_starts_v2 WHERE ai_run_id='{target}';",'unknown')
            val(f"SELECT status FROM {table(p)} WHERE ai_run_id='{target}';",'uncertain')
            # Consume neither credentials nor network. Prevent this synthetic row
            # from entering subsequent cases by advancing maintenance past expiry.
            db.query("SET ROLE postona_resv_worker; SELECT postona_ai.sweep_v2(clock_timestamp()+interval '8 hours'); RESET ROLE;")
            note('B7 S06 '+p)

    def make(self,db,f,p,offset):
        u,b=f['user'],f['brand']
        run=str(rig.uuid4())
        rid=str(rig.uuid4())
        reply=db.query(f"""INSERT INTO postona_ai.generation_claims_v2(id,user_id,brand_id,slot_at,state,items,claimed_at,lease_expires_at)
        SELECT '{run}',user_id,'{b}',date_trunc('minute',now())-interval '{offset} minutes','claimed',
        jsonb_build_array(jsonb_build_object('provider',provider,'runId',gen_random_uuid(),'reservationId','{rid}','consentId',id,'settingsVersion',settings_version)),
        now(),now()+interval '10 min' FROM postona_ai.consents_v2 WHERE user_id='{u}' AND provider='{p}' AND revoked_at IS NULL;
        SELECT postona_ai.generation_save_v2('{run}',jsonb_build_array(jsonb_build_object('provider','{p}','body','synthetic {offset}')))->>'code';""")
        assert reply=='ok',reply
        return db.query(f"SELECT id FROM postona_ai.runs_v2 WHERE reservation_id='{rid}';")

sys.exit(Proof(rig.helper.run_args(None), [], [], [], {}).execute())
