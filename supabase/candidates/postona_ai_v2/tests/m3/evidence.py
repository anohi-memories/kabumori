"""Independent oracle for design 26a. No product implementation assumptions."""
import json
from acl import lit
from run import eq,uid
import fixture

COLUMNS={'reservation_id','provider','subject_sha256','origin','scheduled_at','outcome_code','recorded_at','expires_at'}

class EvidenceCases:
    def evidence(self,o,reservation):
        return json.loads(o.query(f"SELECT coalesce(jsonb_agg(to_jsonb(e)),'[]') FROM postona_ai.unconfirmed_posts_v2 e WHERE reservation_id={lit(reservation)}::uuid;"))

    def evidence_acl(self,o):
        columns=json.loads(o.query("""SELECT jsonb_agg(attname) FROM pg_attribute
          WHERE attrelid='postona_ai.unconfirmed_posts_v2'::regclass AND attnum>0 AND NOT attisdropped;"""))
        eq(set(columns),COLUMNS,'exact eight evidence columns')
        eq(o.query("""SELECT (relowner='kb_postona_rb41_owner'::regrole AND relrowsecurity)::text FROM pg_class
          WHERE oid='postona_ai.unconfirmed_posts_v2'::regclass;"""),'true','owner and RLS')
        eq(o.query("""SELECT count(*) FROM pg_roles r WHERE r.rolname IN
          ('anon','authenticated','authenticator','service_role','postona_resv_api','postona_resv_worker','postona_ai_daily_runner','postona_x_refresh_runner')
          AND (has_table_privilege(r.oid,'postona_ai.unconfirmed_posts_v2','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
            OR has_any_column_privilege(r.oid,'postona_ai.unconfirmed_posts_v2','SELECT,INSERT,UPDATE,REFERENCES'));"""),'0','no direct effective runtime rights')
        eq(o.query("""SELECT count(*) FROM pg_class c CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
          WHERE c.oid='postona_ai.unconfirmed_posts_v2'::regclass AND a.grantee<>c.relowner;"""),'0','owner-only direct grants')
        eq(o.query("""SELECT count(*) FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
          WHERE p.oid IN (SELECT tgfoid FROM pg_trigger WHERE tgrelid IN ('postona_x_resv.reservations'::regclass,'postona_threads_resv.reservations'::regclass)
           AND NOT tgisinternal AND pg_get_triggerdef(oid) LIKE '%BEFORE DELETE%uncertain%') AND a.grantee<>p.proowner;"""),'0','evidence trigger cannot be called')
        eq(o.query("""SELECT count(*) FROM pg_roles r WHERE r.rolname IN ('anon','authenticated','service_role','postona_resv_api','postona_ai_daily_runner','postona_x_refresh_runner')
           AND has_function_privilege(r.oid,'postona_ai.unconfirmed_purge_v2(integer)','EXECUTE');"""),'0','purge only worker')

    def validate_evidence(self,o,reservation,provider,origin,scheduled,reason):
        entries=self.evidence(o,reservation)
        eq(len(entries),1,'one evidence row')
        record=entries[0]
        eq(set(record),COLUMNS,'minimal data')
        eq(record['provider'],provider,'provider')
        eq(record['origin'],origin,'origin')
        eq(record['outcome_code'],reason,'fixed outcome')
        eq(record['scheduled_at'],scheduled,'scheduled timestamp')
        expected=o.query(f"SELECT public.social_mobile_account_deletion_subject({lit(self.user)}::uuid);")
        eq(record['subject_sha256'],expected,'subject pseudonym')
        assert self.user not in json.dumps(record) and self.x_account not in json.dumps(record) and self.threads_account not in json.dumps(record)
        eq(o.query(f"""SELECT (abs(extract(epoch FROM (expires_at-recorded_at))-7776000)<1)::text
          FROM postona_ai.unconfirmed_posts_v2 WHERE reservation_id={lit(reservation)}::uuid;"""),'true','90 day expiry')

    def evidence_transactions(self,o):
        self.setup(o,'evidence')
        self.save(o)
        self.evidence_acl(o)
        # AI rows use actual start/credential/completion. Manual X uses real
        # reservation creation, claim and finish. Threads legacy positive path
        # is exercised separately after M3c; a synthetic historical uncertain
        # manual row is also needed to test evidence on the unmodified U8 world.
        known=[]
        for provider in ('x','threads'):
            eq(self.start(provider),'ok',provider+' start')
            eq(self.credential(provider)['code'],'ok',provider+' issued')
            self.complete(provider)
            r=self.item(provider)['reservationId']
            known.append((provider,'ai',r))
        r,lease=self.scheduled_claim(o)
        eq(self.run_manual_check(r,lease),'OK','manual X preflight')
        with self.connection(self.writer_role) as w:
            eq(w.query(f"SELECT postona_x_resv.finish({lit(r)}::uuid,{lit(lease)}::uuid,'uncertain',NULL,'PROVIDER_UNKNOWN');"),'uncertain','manual X unknown')
        known.append(('x','manual',r))
        # M3c permits genuine manual Threads reservation creation under U8.
        r=self.manual_unknown(o,'threads')
        known.append(('threads','manual',r))
        self.evidence_fixture_ids=[r for _,_,r in known]
        for provider,origin,reservation in known:
            table='postona_'+provider+'_resv.reservations'
            prior=json.loads(o.query(f"""SELECT jsonb_build_object('date',scheduled_at,'reason',outcome_code)
              FROM {table} WHERE id={lit(reservation)}::uuid;"""))
            o.query('BEGIN;')
            o.query(f'DELETE FROM {table} WHERE id={lit(reservation)}::uuid;')
            self.validate_evidence(o,reservation,provider,origin,prior['date'],prior['reason'])
            o.query('ROLLBACK;')
            eq(self.evidence(o,reservation),[],'rollback preserves no evidence')
            eq(o.query(f'SELECT count(*) FROM {table} WHERE id={lit(reservation)}::uuid;'),'1','rollback restored reservation')
            # Reinsert the exact historical reservation inside a transaction
            # to test duplicate protection, then rollback the reinsert/delete.
            previous_row=o.query(f'SELECT to_jsonb(r) FROM {table} r WHERE id={lit(reservation)}::uuid;')
            o.query(f'DELETE FROM {table} WHERE id={lit(reservation)}::uuid;')
            self.validate_evidence(o,reservation,provider,origin,prior['date'],prior['reason'])
            if provider=='threads' and origin=='manual':
                # A fixture row with the same PK forces the trigger's actual
                # ON CONFLICT path (not merely DELETE 0).
                o.query(f"INSERT INTO {table} SELECT * FROM jsonb_populate_record(NULL::{table},{lit(previous_row)}::jsonb);")
                o.query(f'DELETE FROM {table} WHERE id={lit(reservation)}::uuid;')
            eq(o.query(f'DELETE FROM {table} WHERE id={lit(reservation)}::uuid RETURNING id;'),'','repeat no row')
            eq(len(self.evidence(o,reservation)),1,'repeat single evidence')
        with self.connection(self.writer_role) as w:
            eq(w.query('SELECT postona_ai.unconfirmed_purge_v2(100);'),'0','before expiry no purge')
        for _,_,r in known:
            eq(len(self.evidence(o,r)),1,'still retained before expiry')
        o.query(f"""UPDATE postona_ai.unconfirmed_posts_v2 SET recorded_at=now()-interval '91 days',expires_at=now()-interval '1 day'
          WHERE reservation_id={lit(known[0][2])}::uuid;""")
        with self.connection(self.writer_role) as w:
            eq(w.query('SELECT postona_ai.unconfirmed_purge_v2(100);'),'1','exact expired evidence purged')
        eq(self.evidence(o,known[0][2]),[],'expired removed')
        for _,_,r in known[1:]:
            eq(len(self.evidence(o,r)),1,'future evidence retained')

    def evidence_disconnect(self,o):
        self.setup(o,'disconnect evidence')
        self.save(o)
        for provider in ('x','threads'):
            eq(self.start(provider),'ok',provider+' start')
            eq(self.credential(provider)['code'],'ok',provider+' issued')
            self.complete(provider)
        x=self.item('x')['reservationId'];t=self.item('threads')['reservationId']
        # X disconnect intentionally retains the account and reservation:
        # evidence is generated on actual deletion, not merely disconnection.
        with self.connection(fixture.WORLD_OWNER) as owner:
            owner.query('SELECT postona_g4_x_oauth.set_x_disconnect_enabled(true);')
        try:
            with self.connection(fixture.PERSON) as p:
                eq(p.query('SELECT public.disconnect_social_mobile_x_connection();'),'unconnected','X disconnect')
            eq(len(self.evidence(o,x)),0,'X retained reservation not archived prematurely')
            eq(self.row(o,'x')['status'],'uncertain','X unknown preserved')
        finally:
            with self.connection(fixture.WORLD_OWNER) as owner:
                owner.query('SELECT postona_g4_x_oauth.set_x_disconnect_enabled(false);')
        # The Threads disconnect static gate is closed at this phase. Exercise
        # the actual disconnect function in a rollback-contained synthetic
        # owner transaction, changing only the gate in that transaction.
        # No persistent/genuine activation, no network.
        with self.connection(fixture.WORLD_OWNER) as owner:
            owner.query('BEGIN;')
            owner.query(f"UPDATE public.social_accounts SET handle='synthetic_thread' WHERE id={lit(self.threads_account)};")
            owner.query("CREATE OR REPLACE FUNCTION public.threads_disconnect_gate_open() RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path='' AS $$ SELECT true $$;")
            owner.query(fixture.claims(self.user,self.session_id))
            result=json.loads(owner.query(f"SELECT public.disconnect_threads_account({lit(self.threads_account)},'synthetic_thread');"))
            eq(result.get('code'),'LOCAL_REMOVED','Threads disconnect deletes account')
            e=self.evidence(owner,t)
            eq(len(e),1,'Thread cascade archives unknown')
            eq(e[0]['origin'],'ai','Threads evidence origin')
            owner.query('ROLLBACK;')
        eq(self.evidence(o,t),[],'rollback disconnect leaves no evidence')
        eq(self.row(o,'threads')['status'],'uncertain','rollback restored Threads reservation')
        eq(o.query("SELECT public.threads_disconnect_gate_open()::text;"),'false','static gate remains closed')

    def manual_unknown(self,o,provider):
        """Create an unknown manual reservation through the real RPCs."""
        if provider=='x':
            r,lease=self.scheduled_claim(o)
            eq(self.run_manual_check(r,lease),'OK','manual X preflight')
            with self.connection(self.writer_role) as w:
                eq(w.query(f"SELECT postona_x_resv.finish({lit(r)}::uuid,{lit(lease)}::uuid,'uncertain',NULL,'PROVIDER_UNKNOWN');"),'uncertain','manual X unknown')
            return r
        import hashlib
        body='synthetic manual Threads'
        with self.connection(fixture.API) as api:
            r=api.query(f"""SELECT reservation_id FROM postona_threads_resv.create_reservation({lit(self.threads_account)},gen_random_uuid(),{lit(body)},{lit(hashlib.sha256(body.encode()).hexdigest())},now()+interval '3 hours');""")
        # Advance only the test reservation schedule to due, through owner.
        o.query(f"UPDATE postona_threads_resv.reservations SET scheduled_at=now()-interval '1 minute' WHERE id={lit(r)}::uuid;")
        with self.connection(self.writer_role) as w:
            lease=w.query(f"SELECT lease_token FROM postona_threads_resv.claim_due('h3-m3',120,20) WHERE reservation_id={lit(r)}::uuid;")
            assert lease,'real manual claim'
            eq(w.query(f"SELECT postona_threads_resv.record({lit(r)}::uuid,{lit(lease)}::uuid,'uncertain',NULL,'PROVIDER_UNKNOWN','simulated');"),'uncertain','manual Threads unknown')
        return r

    def evidence_manual_lifecycle(self,o):
        # Full M3c required. All four variants use actual manual/AI paths
        # in the same account, then actual provider cleanup.
        self.prepare(o)
        self.save(o)
        known=[]
        for provider in ('x','threads'):
            eq(self.start(provider),'ok',provider+' AI start')
            eq(self.credential(provider)['code'],'ok',provider+' AI issued')
            self.complete(provider)
            known.append((provider,'ai',self.item(provider)['reservationId']))
            known.append((provider,'manual',self.manual_unknown(o,provider)))
        old={}
        for provider,origin,r in known:
            table='postona_'+provider+'_resv.reservations'
            old[r]=json.loads(o.query(f"SELECT jsonb_build_object('date',scheduled_at,'reason',outcome_code) FROM {table} WHERE id={lit(r)}::uuid;"))
        self.begin_delete(o)
        self.cleanup_providers(o)
        result=self.erase()
        eq(result['code'],'ok','service erase')
        eq(result['unknown'],{'x':2,'threads':2},'AI and manual unknown counts')
        eq(sum(self.counts(o).values()),0,'zero user rows')
        eq(self.finish_service()['status'],'ended','service ended')
        for provider,origin,r in known:
            self.validate_evidence(o,r,provider,origin,old[r]['date'],old[r]['reason'])
        o.query(f"DELETE FROM auth.users WHERE id={lit(self.user)}::uuid;")
        for provider,origin,r in known:
            self.validate_evidence(o,r,provider,origin,old[r]['date'],old[r]['reason'])

    def evidence_manual_disconnect(self,o):
        self.setup(o,'manual disconnect evidence')
        x=self.manual_unknown(o,'x')
        t=self.manual_unknown(o,'threads')
        with self.connection(fixture.WORLD_OWNER) as owner:
            owner.query('SELECT postona_g4_x_oauth.set_x_disconnect_enabled(true);')
        try:
            with self.connection(fixture.PERSON) as person:
                eq(person.query('SELECT public.disconnect_social_mobile_x_connection();'),'unconnected','X disconnect')
            eq(self.evidence(o,x),[],'X still retains manual reservation')
        finally:
            with self.connection(fixture.WORLD_OWNER) as owner:
                owner.query('SELECT postona_g4_x_oauth.set_x_disconnect_enabled(false);')
        with self.connection(fixture.WORLD_OWNER) as owner:
            owner.query('BEGIN;')
            owner.query(f"UPDATE public.social_accounts SET handle='synthetic_thread' WHERE id={lit(self.threads_account)};")
            owner.query("CREATE OR REPLACE FUNCTION public.threads_disconnect_gate_open() RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path='' AS $$ SELECT true $$;")
            owner.query(fixture.claims(self.user,self.session_id))
            result=json.loads(owner.query(f"SELECT public.disconnect_threads_account({lit(self.threads_account)},'synthetic_thread');"))
            eq(result.get('code'),'LOCAL_REMOVED','Threads disconnect')
            row=self.evidence(owner,t)
            eq(len(row),1,'manual Threads cascade archived')
            eq(row[0]['origin'],'manual','manual origin')
            owner.query('ROLLBACK;')
        eq(self.evidence(o,t),[],'rollback no evidence')

    def evidence_collision(self,o):
        self.setup(o,'different-provider evidence UUID conflict')
        self.save(o)
        eq(self.start('x'),'ok','X start')
        eq(self.credential('x')['code'],'ok','issued')
        self.complete('x')
        r=self.item('x')['reservationId']
        # Create an exact collision with another provider's evidence. The
        # conflict test must retain both the existing evidence and the
        # reservation, and rollback a preceding update in the same statement.
        o.query(f"""INSERT INTO postona_ai.unconfirmed_posts_v2(reservation_id,provider,subject_sha256,origin,scheduled_at,outcome_code,recorded_at,expires_at)
          SELECT id,'threads',public.social_mobile_account_deletion_subject(user_id),'ai',scheduled_at,outcome_code,now(),now()+interval '90 days'
          FROM postona_x_resv.reservations WHERE id={lit(r)}::uuid;""")
        prior=self.evidence(o,r)
        old=self.row(o,'x')
        # PL/pgSQL subtransaction includes an unrelated synthetic update.
        o.query("CREATE TEMP TABLE h3_rollback_probe(v int); INSERT INTO h3_rollback_probe VALUES(1);")
        o.query("""CREATE FUNCTION pg_temp.conflict_probe(p_id uuid) RETURNS text LANGUAGE plpgsql AS $$
          BEGIN UPDATE h3_rollback_probe SET v=2;
            DELETE FROM postona_x_resv.reservations WHERE id=p_id;
            RETURN 'unexpected_success';
          EXCEPTION WHEN SQLSTATE 'P0001' THEN RETURN SQLERRM; END $$;""")
        eq(o.query(f"SELECT pg_temp.conflict_probe({lit(r)}::uuid);"),'POSTONA_UNCONFIRMED_EVIDENCE_CONFLICT','different reservation witness conflicts')
        eq(o.query('SELECT v FROM h3_rollback_probe;'),'1','preceding write rolled back')
        eq(self.evidence(o,r),prior,'prior evidence unchanged')
        eq(self.row(o,'x'),old,'reservation unchanged')
        # Reconcile this intentionally forged test evidence only. Remove it
        # inside the fixture then let the genuine archive trigger record X.
        o.query(f"DELETE FROM postona_ai.unconfirmed_posts_v2 WHERE reservation_id={lit(r)}::uuid;")
        o.query(f"DELETE FROM postona_x_resv.reservations WHERE id={lit(r)}::uuid;")
        eq(self.evidence(o,r)[0]['provider'],'x','real evidence archived after fixture correction')

    def expired_count(self,o):
        self.prepare(o)
        self.save(o)
        for provider in ('x','threads'):
            eq(self.start(provider),'ok',provider+' start')
            eq(self.credential(provider)['code'],'ok',provider+' issued')
            self.complete(provider)
        self.begin_delete(o)
        self.cleanup_providers(o)
        first=self.item('x')['reservationId']
        o.query(f"UPDATE postona_ai.unconfirmed_posts_v2 SET recorded_at=now()-interval '91 days',expires_at=now()-interval '1 day' WHERE reservation_id={lit(first)}::uuid;")
        result=self.erase()
        eq(result.get('unknown'),{'x':0,'threads':1},'only unexpired evidence included')
