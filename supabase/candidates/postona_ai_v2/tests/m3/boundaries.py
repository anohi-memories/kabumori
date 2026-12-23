"""M3a concurrent deletion and M3c independent integration contracts."""
import json
import uuid
from acl import lit
from run import eq,uid,rpc,code
import fixture
from session import wait_for_lock

def q(v):return lit(v)+'::uuid'

class BoundaryCases:
    def approval_definer(self,o):
        self.setup(o,'M3c approval trigger')
        catalog=json.loads(o.query("""SELECT jsonb_build_object('definer',p.prosecdef,'config',p.proconfig,
          'owner',p.proowner=(SELECT relowner FROM pg_class WHERE oid='postona_x_resv.reservations'::regclass),
          'same_tables',p.proowner=(SELECT relowner FROM pg_class WHERE oid='postona_x_resv.approval_candidates'::regclass)
           AND p.proowner=(SELECT relowner FROM pg_class WHERE oid='postona_x_resv.reservation_events'::regclass),
          'extra_grants',(SELECT count(*) FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee<>p.proowner))
          FROM pg_proc p WHERE p.oid='postona_x_resv.record_reservation_event()'::regprocedure;"""))
        eq(catalog,{'definer':True,'config':['search_path=""'],'owner':True,'same_tables':True,'extra_grants':0},'018 trigger isolation')
        self.save(o)
        eq(self.start('x'),'ok','AI start with 018')
        eq(self.credential('x')['code'],'ok','AI issued')
        self.complete('x','published')
        eq(self.row(o,'x')['status'],'published','AI complete with 018')
        # Approval-generated manual reservation produces exactly one event.
        with self.connection(fixture.API) as a:
            candidate=json.loads(a.query(f"""SELECT to_jsonb(c) FROM postona_x_resv.submit_approval({lit(self.x_account)},{q(uid())},
              'synthetic approved',clock_timestamp()+interval '3 hours') c;"""))
            approved=json.loads(a.query(f"""SELECT to_jsonb(c) FROM postona_x_resv.approve_candidate({q(candidate['candidate_id'])},{candidate['revision']},{lit(candidate['content_sha256'])}) c;"""))
            reservation=approved['reservation_id']
            result=a.query(f"SELECT status FROM postona_x_resv.cancel({q(reservation)},1);")
            eq(result,'cancelled','approved manual cancelled')
        eq(o.query(f"SELECT count(*) FROM postona_x_resv.reservation_events WHERE reservation_id={q(reservation)} AND status='cancelled';"),'1','ordinary approval still records event')

    def threads_manual(self,o):
        self.setup(o,'M3c Threads manual')
        eq(o.query(f"SELECT publish_enabled::text FROM public.social_accounts WHERE id={lit(self.threads_account)};"),'false','U8 still enforced')
        body='synthetic Threads reservation'
        import hashlib
        digest=hashlib.sha256(body.encode()).hexdigest()
        create=f"SELECT reservation_id FROM postona_threads_resv.create_reservation({lit(self.threads_account)},{q(uid())},{lit(body)},{lit(digest)},now()+interval '3 hours')"
        with self.connection(fixture.API) as api:
            reservation=api.query(create+';')
            uuid.UUID(reservation)
            eq(api.query(f"SELECT postona_threads_resv.cancel_reservation({q(reservation)});"),'cancelled','manual Threads works without publish_enabled')
        eq(o.query("SELECT count(*) FROM pg_constraint WHERE conrelid='public.social_accounts'::regclass AND conname='social_accounts_meta_publish_disabled' AND convalidated;"),'1','U8 unchanged')
        with self.connection(fixture.WORLD_OWNER) as owner:
            owner.query(f"UPDATE public.social_accounts SET connection_status='unconnected',verified_at=NULL WHERE id={lit(self.threads_account)};")
        with self.connection(fixture.API) as api:
            refused=self.sqlstate(api,create)
            assert refused.startswith('P0001:') and 'PUBLISH_DISABLED' not in refused,refused

    def deletion_parallel(self,o):
        self.setup(o,'claim vs deletion')
        self.save(o)
        # Start holds reservation and ledger locks. An independent delete
        # waits on the real row lock. The guard must inspect the new state.
        for provider in ('x','threads'):
            table='postona_'+provider+'_resv.reservations'
            with self.connection(fixture.WORKER) as w,self.connection('postgres') as deleter:
                w.query('BEGIN;')
                eq(code(w.query(self.start_sql(provider))),'ok','start holds row')
                # Make the expected exception a value, so the same session
                # can retry; still execute real DELETE under invoker role.
                deleter.query("""CREATE FUNCTION pg_temp.try_delete(p text) RETURNS text LANGUAGE plpgsql AS $$
                   BEGIN EXECUTE p; RETURN 'deleted';
                   EXCEPTION WHEN lock_not_available OR deadlock_detected THEN RETURN SQLSTATE||':'||SQLERRM; END $$;""")
                deleter.send(f"SELECT pg_temp.try_delete({lit('DELETE FROM '+table+' WHERE id='+self.reservation(provider))});")
                wait_for_lock(o,deleter,w)
                w.query('COMMIT;')
                eq(deleter.receive(),'55P03:POSTONA_POST_IN_FLIGHT','waiter must refuse newly claimed')
                eq(self.row(o,provider)['status'],'claimed','reservation preserved')
                eq(self.ledger(o,provider)['outcome'],'started','ledger preserved')
                eq(self.credential(provider)['code'],'ok','worker can resume')
                self.complete(provider,'published')
                eq(deleter.query(f"SELECT pg_temp.try_delete({lit('DELETE FROM '+table+' WHERE id='+self.reservation(provider))});"),'deleted','retry after completion')
                eq(self.ledger(o,provider)['outcome'],'sent_confirmed','durable sent record')

    def cleanup_parallel(self,o):
        self.setup(o,'Threads cleanup waits on claimed row')
        self.save(o)
        eq(self.start('threads'),'ok','Threads start')
        eq(self.credential('threads')['code'],'ok','Threads issued')
        self.begin_delete(o)
        with self.connection('postgres') as lock,self.connection(fixture.WORLD_OWNER) as cleaner:
            lock.query('BEGIN;')
            lock.query(f'SELECT 1 FROM postona_threads_resv.reservations WHERE id={self.reservation("threads")} FOR UPDATE;')
            cleaner.send(f'SELECT public.cleanup_threads_provider_footprint({q(self.user)});')
            wait_for_lock(o,cleaner,lock)
            result=json.loads(cleaner.receive(timeout=8))
            eq(result['code'],'BUSY','lock timeout maps to retry')
            lock.query('COMMIT;')
        eq(self.row(o,'threads')['status'],'claimed','cleanup did not drop in-flight row')
        eq(self.ledger(o,'threads')['issued'],True,'issued record survives')
        self.complete('threads','published')
        eq(self.cleanup_threads()['outcome'],'local_removed_remote_unverified','cleanup can retry')

    def deletion_deadlock(self,o):
        self.setup(o,'account-first vs reservation-first deadlock')
        self.save(o)
        eq(self.start('threads'),'ok','start')
        eq(self.credential('threads')['code'],'ok','issued')
        self.begin_delete(o)
        # One session holds the reservation, the genuine G4 cleanup locks
        # the account first and then tries the FK cascade. The observer
        # verifies the dependency before forming the reverse lock edge.
        deadlocks_before=int(o.query("SELECT deadlocks FROM pg_stat_database WHERE datname=current_database();"))
        with self.connection('postgres') as sender,self.connection(fixture.WORLD_OWNER) as cleaner:
            sender.query("""CREATE FUNCTION pg_temp.lock_account(p text) RETURNS text LANGUAGE plpgsql AS $$
            BEGIN PERFORM 1 FROM public.social_accounts WHERE id=p FOR SHARE; RETURN 'ok';
            EXCEPTION WHEN deadlock_detected OR lock_not_available THEN RETURN SQLSTATE; END $$;""")
            sender.query('BEGIN;')
            sender.query(f'SELECT 1 FROM postona_threads_resv.reservations WHERE id={self.reservation("threads")} FOR UPDATE;')
            cleaner.send(f'SELECT public.cleanup_threads_provider_footprint({q(self.user)});')
            wait_for_lock(o,cleaner,sender)
            sender.send(f'SELECT pg_temp.lock_account({lit(self.threads_account)});')
            holder=sender.receive(timeout=10)
            assert holder in ('ok','40P01','55P03'),holder
            sender.query('COMMIT;')
            cleaned=json.loads(cleaner.receive(timeout=10))
            eq(cleaned.get('code'),'BUSY','cleanup refuses or retries deadlock')
        o.query('SELECT pg_stat_clear_snapshot();')
        print('deadlock delta',int(o.query("SELECT deadlocks FROM pg_stat_database WHERE datname=current_database();"))-deadlocks_before,'sender SQL outcome',holder,flush=True)
        eq(self.row(o,'threads')['status'],'claimed','deadlock preserves claimed row')
        eq(self.ledger(o,'threads')['issued'],True,'issuance intact')
        self.complete('threads','published')
        eq(self.cleanup_threads()['outcome'],'local_removed_remote_unverified','recovery retry succeeds')

    def account_delete_parallel(self,o):
        self.setup(o,'account delete vs AI start')
        self.save(o)
        # Synthetic Auth FK model, separate physical connection. The account
        # trigger must refuse the deletion after an already-committed start.
        with self.connection(fixture.WORKER) as w,self.connection('postgres') as deleter:
            w.query('BEGIN;')
            eq(code(w.query(self.start_sql('x'))),'ok','start holds locks')
            deleter.query("""CREATE FUNCTION pg_temp.auth_delete(p uuid) RETURNS text LANGUAGE plpgsql AS $$
             BEGIN DELETE FROM auth.users WHERE id=p; RETURN 'deleted';
             EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE||':'||SQLERRM; END $$;""")
            deleter.send(f'SELECT pg_temp.auth_delete({q(self.user)});')
            # FK/trigger ordering can refuse before waiting. Either way,
            # no deletion may commit, and completing the started send remains possible.
            w.query('COMMIT;')
            result=deleter.receive(timeout=15)
            assert result!='deleted',result
        eq(self.row(o,'x')['status'],'claimed','account delete preserved reservation')
        eq(self.ledger(o,'x')['outcome'],'started','account delete preserved ledger')
        eq(self.credential('x')['code'],'ok','worker can finish')
        self.complete('x','published')

    def disconnect_parallel(self,o):
        self.setup(o,'Threads disconnect vs claimed send')
        self.save(o)
        eq(self.start('threads'),'ok','Threads start')
        eq(self.credential('threads')['code'],'ok','Threads issued')
        with self.connection(fixture.WORLD_OWNER) as cleaner,self.connection('postgres') as lock:
            cleaner.query('BEGIN;')
            cleaner.query(f"UPDATE public.social_accounts SET handle='synthetic_thread' WHERE id={lit(self.threads_account)};")
            cleaner.query("CREATE OR REPLACE FUNCTION public.threads_disconnect_gate_open() RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path='' AS $$ SELECT true $$;")
            cleaner.query(fixture.claims(self.user,self.session_id))
            lock.query('BEGIN;')
            lock.query(f'SELECT 1 FROM postona_threads_resv.reservations WHERE id={self.reservation("threads")} FOR UPDATE;')
            cleaner.send(f"SELECT public.disconnect_threads_account({lit(self.threads_account)},'synthetic_thread');")
            wait_for_lock(o,cleaner,lock)
            lock.query('COMMIT;')
            result=json.loads(cleaner.receive(timeout=10))
            eq(result.get('code'),'BUSY','in-flight disconnect is retryable')
            cleaner.query('ROLLBACK;')
        eq(self.row(o,'threads')['status'],'claimed','disconnect preserved claimed')
        eq(self.ledger(o,'threads')['issued'],True,'disconnect preserved issued')
        eq(o.query("SELECT public.threads_disconnect_gate_open()::text;"),'false','gate rolled back')
        self.complete('threads','published')
