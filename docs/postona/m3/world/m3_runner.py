"""Local PG17 only. Install pinned prerequisites, then run independent tests."""
import argparse
import datetime
import hashlib
import json
from pathlib import Path
import subprocess
import sys
from types import SimpleNamespace
from uuid import uuid4
from zoneinfo import ZoneInfo

REPO = Path.home()/'Developer/postona-m3-tests'
CORE = REPO/'supabase/candidates/postona_ai_v2'
TESTS = CORE/'tests/m3'
sys.path.insert(0,str(REPO/'tools/postona-pg17'))
from run import Run, ENV, world

class M3Run(Run):
    def probe(self,name,action):
        try:
            self.stage(name,action)
            return True
        except Exception:
            return False

    def execute_contract(self):
        _, steps = world.prepare(self,self.args.world_manifest)
        att = 'g3ro-throwaway-'+uuid4().hex
        self.rollout_env = {**ENV,'G3RO_PGHOST':str(self.socket),'G3RO_PGPORT':'5432',
                            'G3RO_DB':'postgres','G3RO_OWNER':world.OWNER,'G3RO_DB_ATTESTATION':att}
        self.psql('identity','-c',f"""
CREATE ROLE {world.OWNER} LOGIN NOSUPERUSER NOCREATEDB CREATEROLE;
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE ROLE authenticator NOLOGIN; GRANT anon, authenticated, service_role TO {world.OWNER};
ALTER DATABASE postgres OWNER TO {world.OWNER};
ALTER DATABASE postgres SET g3ro.throwaway_attestation = '{att}';""")
        for step in steps[:60]:
            self.stage('world-'+step['step'],lambda s=step:self.psql('world-'+s['step'],'-f',s['staged'],
                role=world.OWNER if s['identity']=='owner' else 'postgres'))
            step['status']='PASS'
            self.save()
        self.psql('authority-acl','-At','-c',"""SELECT jsonb_build_object(
          'completion',to_regprocedure('public.complete_vault_account_brand_post(uuid,text,text,text)') IS NOT NULL,
          'reader',to_regprocedure('public.read_social_mobile_publish_settings(uuid,text)') IS NOT NULL,
          'authority',to_regclass('public.x_account_publish_authority') IS NOT NULL,
          'service_read',has_table_privilege('service_role','public.x_account_publish_authority','SELECT'),
          'anon_read',has_table_privilege('anon','public.x_account_publish_authority','SELECT'),
          'authenticated_read',has_table_privilege('authenticated','public.x_account_publish_authority','SELECT'))""",stdout=self.root/'authority.json')
        assert json.loads((self.root/'authority.json').read_text())=={'completion':True,'reader':True,'authority':True,'service_read':True,'anon_read':False,'authenticated_read':False}
        if self.args.ledger:
            # Install exact shared ledger source before both rollback baselines.
            # The ledger belongs to the same WORLD_OWNER as the future 14.
            names=("20261010050613_ai_provider_budget_ledger.sql",
                   "20261017120000_ai_consumer_call_store.sql",
                   "20261017150000_ai_ledger_user_erasure.sql")
            expected=("680aeb3f2e540b184476b0c1e3534d8586b4857ec29856e40793ed44eff35737",
                      "83348599d46324e797032ee77c3ef4b074b61ab7cfc5aae4cf6675b9e8d75072",
                      "a9ecd9828cf5e8bd8a3863381e29a9de1c0911dab0dd544cd9cd93e3a9c82166")
            self.result['ledger_inputs']={}
            for name,digest in zip(names,expected):
                p=self.args.product.parent/'migrations'/name
                actual=hashlib.sha256(p.read_bytes()).hexdigest()
                assert actual==digest,(name,actual,digest)
                self.result['ledger_inputs'][name]=actual
                self.stage('ledger-'+name,lambda p=p:self.psql('ledger-'+p.name,'-f',p,role=world.OWNER))
        self.stage('g3-baseline',lambda:self.snapshot('g3-before'))
        # G3 candidate is supplied by the explicitly approved prototype
        # or the future pinned integration HEAD. Record the actual bytes,
        # not the historical baseline hashes in W-FULL-M3.
        manifest=self.args.product/'postona_reservations_rollout/MANIFEST.tsv'
        self.result['rollout_manifest_sha256']=hashlib.sha256(manifest.read_bytes()).hexdigest()
        self.result['rollout_actual_steps']=[]
        for line in manifest.read_text().splitlines():
            if not line.startswith('install\t'):continue
            _,name,rel,digest=line.split('\t')
            actual=hashlib.sha256((self.args.product/rel).read_bytes()).hexdigest()
            assert actual==digest,(name,actual,digest)
            self.result['rollout_actual_steps'].append({'step':name,'file':rel,'sha256':actual})
        assert len(self.result['rollout_actual_steps'])==17
        self.stage('rollout-install',lambda:self.rollout('install'))
        for step,actual in zip(steps[60:77],self.result['rollout_actual_steps']):
            assert step['source'].split(':')[-1].endswith(actual['file'])
            step['actual_sha256']=actual['sha256']
            step['status']='PASS_ROLLOUT'
        for step in steps[77:]:
            self.stage('world-'+step['step'],lambda s=step:self.psql('world-'+s['step'],'-f',s['staged'],
                role=world.OWNER if s['identity']=='owner' else 'postgres'))
            step['status']='PASS'
            self.save()
        self.stage('v2-baseline',lambda:self.snapshot('baseline'))
        product=self.args.product/'postona_ai_v2'
        if (self.args.product/'MUTATION.json').exists():
            self.result['mutation']=json.loads((self.args.product/'MUTATION.json').read_text())

        up=sorted(product.glob('[0-9][0-9]_*.sql'))
        self.result['product_inputs']={str(p.relative_to(product)):hashlib.sha256(p.read_bytes()).hexdigest() for p in up+sorted((product/'down').glob('[0-9][0-9]_*.sql'))}

        for path in up:
            self.stage('up-'+path.name,lambda p=path:self.psql('up-'+p.name,'-f',p,role=world.OWNER))
        if self.args.audit:
            self.stage('formal-acl',lambda:self.audit('audit'))
        self.result['tests']={}
        for case in self.args.cases:
            success=self.probe(case,lambda c=case:self.command(c,[sys.executable,'-B',TESTS/'cases.py',self.socket,'5432',self.logs,c,self.args.product],timeout=150))
            self.result['tests'][case]='PASS' if success else 'FAIL'
            self.save()
        if self.args.audit:
            self.stage('formal-acl-after',lambda:self.audit('audit-after-tests'))
        if self.args.down_guard:
            self.psql('down-guard-fixture','-c',"INSERT INTO postona_ai.unconfirmed_posts_v2(reservation_id,provider,subject_sha256,origin,scheduled_at,outcome_code,recorded_at,expires_at) VALUES ('00000000-0000-4000-8000-000000000071','x',repeat('a',64),'manual',now(),'PROVIDER_UNKNOWN',now(),now()+interval '90 days');")
            path=product/'down/10_m3a_service_end_down.sql'
            refused=not self.probe('down-guard-refusal',lambda:self.psql('down-guard-refusal','-f',path,role=world.OWNER))
            assert refused and 'POSTONA_UNCONFIRMED_EVIDENCE_PRESENT' in (self.logs/'down-guard-refusal.log').read_text()
            self.psql('down-guard-check','-At','-c',"SELECT count(*) FROM postona_ai.unconfirmed_posts_v2;",stdout=self.root/'down-guard-count.txt')
            assert (self.root/'down-guard-count.txt').read_text().strip()=='1'
            self.psql('down-guard-expire','-c',"UPDATE postona_ai.unconfirmed_posts_v2 SET expires_at=clock_timestamp()-interval '1 day',recorded_at=clock_timestamp()-interval '91 days' WHERE reservation_id='00000000-0000-4000-8000-000000000071'; SET ROLE postona_resv_worker; SELECT postona_ai.unconfirmed_purge_v2(1);")
            self.result['down_guard']='EXPECTED_REFUSAL'
        # The local fixture transactions may have committed. Each case cleans
        # its own reservation rows even when the oracle fails. No live rows
        # are discarded by rollback; the original down guards still run.
        for path in sorted((product/'down').glob('[0-9][0-9]_*.sql'),reverse=True):
            self.stage('down-'+path.name,lambda p=path:self.psql('down-'+p.name,'-f',p,role=world.OWNER))
        self.snapshot('after-down')
        self.stage('v2-diff',self.compare)
        for name in ('002_x_service_end_saga_stop_rollback.sql','001_x_publish_entitlement_guard_rollback.sql'):
            path=self.root/'world'/name
            content=world.git(REPO,'show','e9c8451e29e61fa02974428cb41e1b0cdb2cc46a:supabase/candidates/postona_x_publish_entitlement/'+name)
            path.write_bytes(content)
            self.stage('down-'+name,lambda p=path:self.psql('down-'+p.name,'-f',p,role=world.OWNER))
        self.stage('g4-reader-down',lambda:self.psql('g4-reader-down','-f',
            self.args.product/'postona_g4_credential_verdict/003_x_send_credential_read_rollback.sql',role=world.OWNER))
        self.psql('restore-role-options','-c',f'GRANT postona_resv_api,postona_resv_worker TO {world.OWNER} WITH SET FALSE, INHERIT FALSE;')
        self.stage('rollout-down',lambda:self.rollout('rollback'))
        self.snapshot('g3-after')
        import difflib
        changes=[]
        for suffix in ('schema.sql','roles.sql','databases.txt'):
            a=self.root/('g3-before-'+suffix);b=self.root/('g3-after-'+suffix)
            changes.extend(difflib.unified_diff(a.read_text().splitlines(True),b.read_text().splitlines(True),fromfile=a.name,tofile=b.name))
        (self.root/'g3-baseline.diff').write_text(''.join(changes))
        assert not changes,'G3 rollback differs'
        if 'FAIL' in self.result['tests'].values():
            raise RuntimeError('independent test failure; see case logs')

    def rollout(self,mode):
        fixture=self.args.product/'postona_reservations_rollout'
        # Explicit row acknowledgments are only permitted for this isolated
        # test fixture. Tests remove their exact synthetic reservations first.
        with (self.logs/('rollout-'+mode+'.log')).open('w') as out:
            subprocess.run(['/bin/bash',str(fixture/'rollout.sh'),mode],env=self.rollout_env,
                check=True,stdout=out,stderr=subprocess.STDOUT,timeout=150)

if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('--product',type=Path,required=True,help='trusted offline candidate tree, supabase/candidates path')
    p.add_argument('--ledger',action='store_true',help='install three pinned shared ledger migrations before M3 baseline')
    p.add_argument('--down-guard',action='store_true')
    p.add_argument('--audit',action='store_true',help='full M3a independent ACL contract')
    p.add_argument('--expect',type=Path,default=CORE/'tests/expected-acl-m3ac-g4r.json')
    p.add_argument('cases',nargs='*')
    a=p.parse_args()
    a.product=a.product.resolve(strict=True)
    assert a.product.is_relative_to(Path('/tmp').resolve()),'stage only in private temporary directory'
    now=datetime.datetime.now(ZoneInfo('Asia/Tokyo'))
    assert 10<=now.hour*60+now.minute<1430,'JST day boundary'
    # The caller must stage the explicitly approved prototype or fixed HEAD
    # in its own directory; no production connections are made.
    a=SimpleNamespace(**vars(a),concurrency=None,prereq_files=[],catalog_audit=CORE/'tests/concurrency/acl.py',bootstrap_sql=None,
        prereq_role=None,concurrency_arg=[],mutation_spec=None,world_manifest=CORE/'world/W-FULL-M3.tsv',
        world_reference=None,world_only=False,cleanup=True)
    sys.exit(M3Run(a,[],[],[],{}).execute())
