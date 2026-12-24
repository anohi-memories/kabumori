"""Design 39 §3, independent maintenance probe for the fixed H2 HEAD."""
import json
import subprocess
from pathlib import Path
from acl import lit
from run import eq, uid
import fixture

def q(value):
    return lit(value)+'::uuid'

class MaintenanceCases:
    def maintenance_entry(self,o):
        self.prepare(o)
        self.save(o)
        for provider in ('x','threads'):
            eq(self.start(provider),'ok',provider+' actual start')
            eq(self.credential(provider),{'code':'ok','null':False},provider+' actual credential')
        active_reservation=self.row(o,'threads')
        active_start=self.ledger(o,'threads')
        self.fixture_update(o,'x',"lease_expires_at=now()-interval '1 second'")
        # Fixture age only. Exercise active and expired state through the real sweeper.
        live,expired=uid(),uid()
        for claim,age,slot_offset in [(live,1,1),(expired,11,2)]:
            o.query(f"""INSERT INTO postona_ai.generation_claims_v2(id,user_id,brand_id,slot_at,state,items,claimed_at,lease_expires_at)
              VALUES ({q(claim)},{q(self.user)},{lit(self.brand)},now()+interval '{slot_offset} minutes','claimed',
              '[{{"provider":"x"}}]',now()-interval '{age} minutes',now()-interval '{age} minutes'+interval '10 minutes');""")
        active_claim=o.query(f"SELECT to_jsonb(c)::text FROM postona_ai.generation_claims_v2 c WHERE id={q(live)};")
        # More than two complete 100-row batches, plus one locked and one live row.
        locked,valid=uid(),uid()
        self.evidence_fixture_ids=[locked,valid]
        subject=f'public.social_mobile_account_deletion_subject({q(self.user)})'
        o.query(f"""INSERT INTO postona_ai.unconfirmed_posts_v2
          SELECT gen_random_uuid(),'x',{subject},'ai',now()-interval '92 days','PROVIDER_UNKNOWN',now()-interval '91 days',now()-interval '1 day'
          FROM generate_series(1,205);
          INSERT INTO postona_ai.unconfirmed_posts_v2 VALUES
          ({q(locked)},'threads',{subject},'manual',now()-interval '92 days','PROVIDER_UNKNOWN',now()-interval '92 days',now()-interval '2 days'),
          ({q(valid)},'threads',{subject},'manual',now(),'PROVIDER_UNKNOWN',now(),now()+interval '90 days');""")
        # Include runtime and other application roles, exercising effective grants.
        roles=('anon','authenticated','service_role','authenticator','postona_resv_api',
               'postona_resv_worker','postona_ai_daily_runner','postona_x_refresh_runner')
        for signature,allowed in [
            ('postona_ai.unconfirmed_purge_v2(integer)','postona_resv_worker'),
            ('postona_ai.generation_sweep_v2()','postona_ai_daily_runner'),
            ('postona_ai.generation_ledger_recover_v2(integer)','postona_ai_daily_runner'),
            ('postona_ai.sweep_v2(timestamptz)','postona_resv_worker')]:
            got=o.query(f"""SELECT coalesce(string_agg(rolname,',' ORDER BY rolname),'') FROM pg_roles
              WHERE rolname IN ({','.join(map(lit,roles))}) AND has_function_privilege(oid,{lit(signature)},'EXECUTE');""")
            eq(got,allowed,signature+' ACL')
        eq(o.query(f"""SELECT count(*) FROM pg_roles WHERE rolname IN ({','.join(map(lit,roles))})
          AND (has_table_privilege(oid,'postona_ai.unconfirmed_posts_v2','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
            OR has_any_column_privilege(oid,'postona_ai.unconfirmed_posts_v2','SELECT,INSERT,UPDATE,REFERENCES'));"""),'0','evidence table no runtime access')
        path=self.product_root.parent.parent/'h3_m6_maintenance_probe.ts'
        path.write_bytes((Path(__file__).parent/'m6_maintenance_probe.ts').read_bytes())
        def invoke(expected):
            cmd=['/opt/homebrew/bin/deno','run','--cached-only','--no-config','--no-lock','--node-modules-dir=none','--no-prompt',
                 f'--allow-net=unix:{self.socket}/.s.PGSQL.{self.port}',f'--allow-read={self.socket}',
                 f'--allow-write={self.socket}/.s.PGSQL.{self.port}',str(path),str(self.socket),str(self.port),str(expected)]
            subprocess.run(cmd,check=True,timeout=45,env={'PATH':'/usr/bin:/bin','HOME':str(Path.home()),'DENO_DIR':str(Path.home()/'Developer/postona-deno-cache')})
        with self.connection('postgres') as blocker:
            blocker.query('BEGIN;')
            eq(blocker.query(f'SELECT reservation_id FROM postona_ai.unconfirmed_posts_v2 WHERE reservation_id={q(locked)} FOR UPDATE;'),locked,'confirmed locked row')
            invoke(207)
            eq(o.query('SELECT count(*) FROM postona_ai.unconfirmed_posts_v2;'),'2','only locked and nonexpired remain')
            eq(o.query(f'SELECT count(*) FROM postona_ai.unconfirmed_posts_v2 WHERE reservation_id IN ({q(locked)},{q(valid)});'),'2','exact survivor IDs')
            blocker.query('COMMIT;')
        invoke(1)
        eq(o.query('SELECT reservation_id FROM postona_ai.unconfirmed_posts_v2;'),valid,'only nonexpired survivor')
        invoke(0)
        eq(o.query(f"SELECT state||':'||reason_code FROM postona_ai.generation_claims_v2 WHERE id={q(expired)};"),'failed:GENERATION_RESULT_LOST','expired generation')
        eq(o.query(f"SELECT to_jsonb(c)::text FROM postona_ai.generation_claims_v2 c WHERE id={q(live)};"),active_claim,'live generation unchanged')
        eq(self.row(o,'x')['status'],'uncertain','expired send remains uncertain')
        eq(self.ledger(o,'x')['outcome'],'unknown','expired send ledger')
        eq(self.row(o,'threads'),active_reservation,'live send unchanged')
        eq(self.ledger(o,'threads'),active_start,'live send ledger unchanged')
        print('PASS 205 expired + locked deferred + valid retained, live generation/send unchanged, expired generation/send swept, restricted ACL',flush=True)

    def m6_pre15_catalog(self,o):
        # Existing 01–14 only. These observations become the before snapshot for
        # future 15 apply/down. Do not infer its future ACL or result types.
        names=['postona_g4_credential.threads_publish_credential_verdict(uuid,text)',
               'postona_ai.start_v2(uuid,uuid)',
               'postona_threads_resv.claim_due(text,integer,integer)',
               'postona_threads_resv.preflight(uuid,uuid)',
               'public.threads_manual_publish_authorize(uuid,text,boolean)',
               'postona_ai.service_end_remains_v2(uuid)',
               'public.postona_ai_service_end_erase(uuid)',
               'postona_ai.m4b_connection_v2(uuid,text,text)',
               'postona_ai.ai_overview_v2(text)']
        baseline={}
        for signature in names:
            baseline[signature]=json.loads(o.query(f"""SELECT jsonb_build_object(
              'body_md5',md5(prosrc),'definition_md5',md5(pg_get_functiondef(oid)),
              'owner',proowner::regrole::text,'args',pg_get_function_identity_arguments(oid),
              'result',pg_get_function_result(oid),'security_definer',prosecdef,
              'volatility',provolatile,'settings',proconfig,'acl',proacl)
              FROM pg_proc WHERE oid={lit(signature)}::regprocedure;"""))
        # 08 pins the existing G4 verdict; 47 explicitly requires it unchanged.
        eq(baseline[names[0]]['body_md5'],'fb93a0ad84c44c6781521eec4618fff4','G4 verdict body baseline')
        print('PRE15_BASELINE '+json.dumps(baseline,sort_keys=True),flush=True)
