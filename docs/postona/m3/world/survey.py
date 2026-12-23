"""Local-only survey using the existing owned PG17 cluster harness."""
import argparse
import csv
import datetime
import hashlib
import json
from pathlib import Path
import subprocess
import sys
from types import SimpleNamespace
from uuid import uuid4
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[4]
PIN = '83884eae740e335c0ef4ea7d0af2ca5d270c05f8'
sys.path.insert(0, str(ROOT/'tools/postona-pg17'))
from run import Run, ENV, world
WORLD = ROOT / world.WORLD_DIR
TESTS = WORLD.parent/'tests'
EXPECT = TESTS/'expected-acl-m2g-g4r.json'

class Survey(Run):
    def apply_step(self, step):
        role = world.OWNER if step['identity']=='owner' else 'postgres'
        label = 'world-'+step['step']
        try:
            self.psql(label,'-f',step['staged'],role=role)
        except subprocess.CalledProcessError:
            log = (self.logs/(label+'.log')).read_text()
            step['error'] = '\n'.join(l for l in log.splitlines() if 'ERROR:' in l or 'DETAIL:' in l or 'CONTEXT:' in l)
            if Path(step['staged']).name.endswith(world.OPTIONAL):
                step['status']='REFERENCE_TOLERATED_FAILURE'
            else:
                step['status']='FAIL'
                self.save()
                return False
        else:
            step['status']='PASS'
        self.save()
        return True

    def attempt(self, name, fn):
        try:
            self.stage(name,fn)
            return True
        except Exception:
            return False

    def rollout(self, mode):
        env = {**ENV, 'G3RO_PGHOST':str(self.socket), 'G3RO_PGPORT':'5432',
               'G3RO_DB':'postgres','G3RO_OWNER':world.OWNER,'G3RO_DB_ATTESTATION':self.attestation}
        log=self.logs/('rollout-'+mode+'.log')
        with log.open('w') as out:
            subprocess.run(['/bin/bash',str(CAND/'postona_reservations_rollout/rollout.sh'),mode],
                           env=env,stdout=out,stderr=subprocess.STDOUT,check=True,timeout=100)

    def check_bodies(self,label):
        self.psql(label,'-At','-c',"""SELECT n.nspname||'.'||p.proname, pg_get_function_identity_arguments(p.oid),
          md5(p.prosrc),p.proowner::regrole,p.prosecdef,p.proacl
          FROM pg_proc p JOIN pg_namespace n ON p.pronamespace=n.oid
          WHERE n.nspname IN ('postona_x_resv','postona_threads_resv','postona_ai','postona_g4_credential')
          ORDER BY 1,2""",stdout=self.root/(label+'.txt'))

    def legacy_audit(self):
        self.psql('legacy-acl','-At','-c',"""SELECT jsonb_build_object(
          'unexpected_function_exec', (SELECT coalesce(jsonb_agg(p.oid::regprocedure::text||':'||r.rolname),'[]'::jsonb)
            FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace CROSS JOIN pg_roles r
            WHERE n.nspname IN ('postona_x_resv','postona_threads_resv')
            AND r.rolname IN ('anon','authenticated','service_role','authenticator')
            AND has_function_privilege(r.oid,p.oid,'EXECUTE')),
          'unexpected_table_access', (SELECT coalesce(jsonb_agg(c.oid::regclass::text||':'||r.rolname),'[]'::jsonb)
            FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN pg_roles r
            WHERE n.nspname IN ('postona_x_resv','postona_threads_resv') AND c.relkind IN ('r','p','v','m')
            AND r.rolname IN ('anon','authenticated','service_role','authenticator','postona_resv_worker','postona_resv_api')
            AND (has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
            OR has_any_column_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,REFERENCES'))),
          'public_function_exec', (SELECT coalesce(jsonb_agg(p.oid::regprocedure::text),'[]'::jsonb)
            FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
            CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
            WHERE n.nspname IN ('postona_x_resv','postona_threads_resv') AND a.grantee=0),
          'role_flags', (SELECT jsonb_agg(to_jsonb(r)-'rolpassword' ORDER BY r.rolname) FROM pg_roles r
            WHERE r.rolname IN ('postona_resv_worker','postona_resv_api')))""",stdout=self.root/'legacy-acl.json')
        audit=json.loads((self.root/'legacy-acl.json').read_text())
        assert not any(audit[k] for k in ('unexpected_function_exec','unexpected_table_access','public_function_exec')),audit
        assert all(not any(r[k] for k in ['rolsuper','rolcreaterole','rolcreatedb','rolcanlogin','rolreplication','rolbypassrls']) for r in audit['role_flags'] or []),audit

    def execute_contract(self):
        self.attestation = 'g3ro-throwaway-'+uuid4().hex
        repo,steps=world.prepare(self,self.args.world_manifest)
        self.psql('identity','-c',f"""
CREATE ROLE {world.OWNER} LOGIN NOSUPERUSER NOCREATEDB CREATEROLE;
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS; CREATE ROLE authenticator NOLOGIN;
GRANT anon, authenticated, service_role TO {world.OWNER};
ALTER DATABASE postgres OWNER TO {world.OWNER};
ALTER DATABASE postgres SET g3ro.throwaway_attestation = '{self.attestation}';
""")
        for step in steps[:56]:
            if step['step']=='56':
                authority=FIXED/'supabase/migrations/20261006160200_x_account_publish_authority.sql'
                self.result['publish_authority_sha256']=hashlib.sha256(authority.read_bytes()).hexdigest()
                self.psql('authority-prerequisites','-At','-c',"SELECT jsonb_build_object('refresh_rollout',to_regclass('public.x_account_refresh_rollout') IS NOT NULL,'completion',to_regprocedure('public.complete_vault_account_brand_post(uuid,text,text,text)') IS NOT NULL,'settings_reader',to_regprocedure('public.read_social_mobile_publish_settings(uuid,text)') IS NOT NULL,'brand_settings',to_regclass('public.brand_settings') IS NOT NULL)",stdout=self.root/'authority-prerequisites.json')

                self.attempt('real-publish-authority',lambda:self.psql('real-publish-authority','-f',authority,role=world.OWNER))
            if not self.apply_step(step):
                raise RuntimeError('base prerequisite failed at '+step['step'])
        self.stage('g3-baseline',lambda:self.snapshot('g3-before'))
        strict=self.attempt('rollout-preflight',lambda:self.rollout('preflight'))
        applied=[]
        g3_rows=steps[56:73]
        # Use the actual runner when preflight succeeds; otherwise capture the
        # failure and survey individual pinned files only in this isolated DB.
        if strict and self.args.variant=='full':
            if self.attempt('rollout-install',lambda:self.rollout('install')):
                applied=g3_rows
                for step in applied:step['status']='PASS_ROLLOUT'
            else:
                self.result['rollout_install_failed']=True
        else:
            self.result['direct_file_survey']='preflight refused or deliberate alternative placement'
        if not applied:
            for step in g3_rows:
                if self.args.variant=='without-018' and step['step']=='73':
                    step['status']='SKIPPED_ALTERNATE_ORDER';continue
                if not self.apply_step(step):
                    break
                applied.append(step)
        self.save()
        self.result['g3_applied']=[r['step'] for r in applied]
        self.attempt('legacy-acl',self.legacy_audit)
        self.check_bodies('legacy-bodies')
        if len(applied) >= 14:
            self.attempt('g3-postcheck',lambda:self.psql('g3-postcheck','-v','mode=postcheck','-f',CAND/'postona_reservations_rollout/preflight.sql',role=world.OWNER))
            grant=steps[73]; reader=steps[74]
            self.result['harness_membership_before_m2']=True
            if self.apply_step(grant) and self.apply_step(reader):
                self.stage('m2-baseline',lambda:self.snapshot('baseline'))
                m2=[]
                for step in steps[75:]:
                    if not self.apply_step(step):break
                    m2.append(step)
                self.result['m2_applied']=[s['step'] for s in m2]
                self.check_bodies('m2-bodies')
                if len(m2)==9 and self.args.variant=='full':
                    self.psql('x018-boundary','-At','-c',"""SELECT jsonb_build_object(
                      'trigger_invoker',(SELECT NOT prosecdef FROM pg_proc WHERE oid='postona_x_resv.record_reservation_event()'::regprocedure),
                      'g3_ai_owner',(SELECT proowner::regrole::text FROM pg_proc WHERE oid='postona_ai.complete_v2(uuid,uuid,text,text,text)'::regprocedure),
                      'insert_events',has_table_privilege('postona_ai_g3_owner','postona_x_resv.reservation_events','INSERT'),
                      'select_candidates',has_table_privilege('postona_ai_g3_owner','postona_x_resv.approval_candidates','SELECT'),
                      'trigger_enabled',(SELECT tgenabled FROM pg_trigger WHERE tgrelid='postona_x_resv.reservations'::regclass AND tgname='reservations_record_event'))""",stdout=self.root/'x018-boundary.json')

                if len(m2)==9:
                    self.attempt('m2-acl',lambda:self.audit_contract('audit'))
                    if self.args.smoke:
                        functional=FIXED/'docs/postona/m2g/implementation-v2.7/functional.sql'
                        self.attempt('m2g-functional',lambda:self.psql('m2g-functional','-f',functional))
                    if self.args.smoke:
                        prefix = functional.read_text().split('-- In this proof, all fixture rows roll back at the end.',1)[0]
                        combined = self.root/'representative.sql'
                        combined.write_text(prefix + (Path(__file__).parent/'representative.sql').read_text())
                        self.attempt('representative',lambda:self.psql('representative','-f',combined))
                        refresh = self.root/'refresh-only.sql'
                        text = functional.read_text()
                        schedule = text[text.index('-- Create one real manual scheduled reservation'):text.index('SAVEPOINT gates_ready;')]
                        # The isolated refresh case needs only the scheduled reservation.
                        schedule = schedule[:schedule.index('SELECT reservation_id AS single_id')]
                        schedule += "RESET ROLE; UPDATE postona_x_resv.reservations SET scheduled_at=now()-interval '1 minute',consent_scheduled_at=now()-interval '1 minute',expires_at=now()+interval '6 hours' WHERE id=:'manual_id';\n"
                        refresh.write_text(prefix + schedule + text[text.index('-- success, committed for the later start'):])
                        self.attempt('refresh-only',lambda:self.psql('refresh-only','-f',refresh))
                        quota = self.root/'manual-quota.sql'
                        quota.write_text(prefix + (Path(__file__).parent/'manual-quota.sql').read_text())
                        self.attempt('manual-quota',lambda:self.psql('manual-quota','-f',quota))
                        for case in ('threads','approvals'):
                            if case=='approvals' and self.args.variant=='without-018':
                                self.skip(case,'018 intentionally absent')
                                continue
                            probe=self.root/(case+'.sql')
                            probe.write_text(prefix + (Path(__file__).parent/(case+'.sql')).read_text())
                            self.attempt(case,lambda c=case,p=probe:self.psql(c,'-f',p))
                        self.attempt('m2-acl-after',lambda:self.audit_contract('audit-after-tests'))
                elif m2:
                    self.attempt('partial-m2-acl',self.partial_acl)
                for step in reversed(m2):
                    path=Path(step['staged']).name.split('-',1)[1].replace('.sql','_down.sql')
                    if not self.attempt('down-'+step['step'],lambda p=path:self.psql('down-'+p,'-f',CAND/'postona_ai_v2/down'/p,role=world.OWNER)):
                        break
                self.stage('m2-after-down',lambda:self.snapshot('after-down'))
                self.attempt('m2-diff',self.compare)
                self.attempt('g4-reader-down',lambda:self.psql('g4-reader-down','-f',CAND/'postona_g4_credential_verdict/003_x_send_credential_read_rollback.sql',role=world.OWNER))
            if grant['status']=='PASS':
                # Restore the creator's original ADMIN-only membership; it is
                # a fixture grant, not part of any product rollout.
                self.psql('undo-harness-role-options','-c',f'GRANT postona_resv_api,postona_resv_worker TO {world.OWNER} WITH SET FALSE, INHERIT FALSE;')
        self.result['g3_rollback_attempted']=True
        # Survey direct rollbacks in official order. The runner's own check
        # is independently logged; partial install legitimately refuses.
        self.attempt('rollback-preflight',lambda:self.psql('rollback-preflight','-v','mode=rollback','-f',CAND/'postona_reservations_rollout/preflight.sql',role=world.OWNER))
        if len(applied)==17 and self.attempt('rollout-rollback',lambda:self.rollout('rollback')):
            self.result['g3_rollback']='strict_runner'
        else:
            for kind,name,path,digest in self.rollback_rows:
                if not any(Path(s['staged']).name.split('-',1)[1]==Path(path).name.replace('_rollback.sql','.sql') for s in applied):
                    continue
                assert hashlib.sha256((CAND/path).read_bytes()).hexdigest()==digest
                if not self.attempt('legacy-down-'+name,lambda p=path,n=name:self.psql('legacy-down-'+n,'-f',CAND/p,role=world.OWNER)):
                    break
        self.snapshot('g3-after')
        import difflib
        changes=[]
        for suffix in ('schema.sql','roles.sql','databases.txt'):
            a=self.root/('g3-before-'+suffix);b=self.root/('g3-after-'+suffix)
            changes.extend(difflib.unified_diff(a.read_text().splitlines(True),b.read_text().splitlines(True),fromfile=a.name,tofile=b.name))
        (self.root/'g3-baseline.diff').write_text(''.join(changes))
        self.result['g3_diff_lines']=len(changes)
        self.save()
        if changes or len(applied)!=17 or len(self.result.get('m2_applied',[]))!=9 or any(s['status']=='FAIL' for s in self.result['stages']):
            raise RuntimeError('survey found incompatibilities (see RESULT and logs)')

    def audit_contract(self,label):
        self.audit(label)
        assert json.loads((self.root/(label+'.json')).read_text())['contract_complete']

    def partial_acl(self):
        # Preserve complete catalog evidence, and verify no client or PUBLIC
        # access to AI tables / credential RPCs for the installed prefix.
        self.psql('partial-ai-acl','-At','-c',"""SELECT jsonb_build_object(
        'tables',(SELECT jsonb_agg(jsonb_build_object('name',c.oid::regclass::text,'owner',c.relowner::regrole::text,'rls',c.relrowsecurity,'acl',c.relacl))
          FROM pg_class c WHERE c.relnamespace='postona_ai'::regnamespace AND c.relkind='r'),
        'client_table_grants',(SELECT coalesce(jsonb_agg(c.oid::regclass::text||':'||r.rolname),'[]'::jsonb)
          FROM pg_class c CROSS JOIN pg_roles r WHERE c.relnamespace='postona_ai'::regnamespace AND c.relkind='r'
          AND r.rolname IN ('anon','authenticated','service_role','authenticator','postona_resv_api','postona_resv_worker')
          AND (has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
          OR has_any_column_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,REFERENCES'))),
        'public_functions',(SELECT coalesce(jsonb_agg(p.oid::regprocedure::text),'[]'::jsonb)
          FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
          WHERE p.pronamespace='postona_ai'::regnamespace AND a.grantee=0))""",stdout=self.root/'partial-ai-acl.json')
        report=json.loads((self.root/'partial-ai-acl.json').read_text())
        assert not report['client_table_grants'] and not report['public_functions'] and all(t['rls'] for t in report['tables']),report

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--product',type=Path,required=True,help='independent temporary checkout of the pinned survey commit')
    parser.add_argument('--variant',choices=['full','without-018'],default='full')
    parser.add_argument('--smoke',action='store_true')
    args=parser.parse_args()
    now=datetime.datetime.now(ZoneInfo('Asia/Tokyo'))
    assert now.hour*60+now.minute not in {*range(1430,1440),*range(10)},'JST day boundary'
    FIXED=args.product.resolve(strict=True)
    assert FIXED.is_relative_to(Path('/tmp').resolve()),'survey only uses an independent temporary checkout'
    CAND=FIXED/'supabase/candidates'
    assert subprocess.check_output(['git','-C',str(FIXED),'rev-parse','HEAD'],text=True).strip()==PIN
    assert not subprocess.check_output(['git','-C',str(FIXED),'status','--porcelain'],text=True)
    args=SimpleNamespace(**vars(args),expect=EXPECT,concurrency=None,prereq_files=[],catalog_audit=TESTS/'concurrency/acl.py',bootstrap_sql=None,prereq_role=None,concurrency_arg=[],mutation_spec=None,world_manifest=WORLD/'W-FULL.tsv',world_reference=None,world_only=False,cleanup=True)
    survey=Survey(args,[],[],[],{})
    survey.rollback_rows=[line.split('\t') for line in (CAND/'postona_reservations_rollout/MANIFEST.tsv').read_text().splitlines() if line.startswith('rollback\t')]
    sys.exit(survey.execute())
