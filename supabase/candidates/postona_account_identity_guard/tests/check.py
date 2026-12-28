from pathlib import Path
from types import SimpleNamespace
import datetime, os, sys
from zoneinfo import ZoneInfo
import tempfile

here=Path(__file__).resolve().parent
repo=here.parents[3]
os.chdir(repo)
if not __debug__:
    raise RuntimeError("Run without -O. Checks rely on assertions.")
runs=Path.home()/'Developer'/'postona-pg17-runs'
runs.mkdir(mode=0o700,parents=True,exist_ok=True)
if runs.is_symlink():
    raise RuntimeError("Use a private local evidence directory.")
os.umask(0o077)
root=Path(tempfile.mkdtemp(prefix='identity-',dir=runs))
sys.path.insert(0,str(here))
sys.path.insert(0,str(repo/'tools/postona-pg17'))
import run as h, world
h.RUNS=root
from identity_cases import check
from behavior import run as regressions
core=repo/'supabase/candidates/postona_ai_v2'
manifest=core/'world/W-G4R.tsv'
up=repo/'supabase/candidates/postona_account_identity_guard/001_account_identity_guard.sql'
down=repo/'supabase/candidates/postona_account_identity_guard/001_account_identity_guard_rollback.sql'
# Use the repository harness for cluster ownership, pinned-world checks and cleanup.
args=SimpleNamespace(
    expect=None,concurrency=None,prereq_files=[],catalog_audit=None,bootstrap_sql=None,prereq_role=None,concurrency_arg=[],mutation_spec=None,world_manifest=manifest,world_reference=None,world_only=False,cleanup=True,
)
owner=world.OWNER


class Check(h.Run):
    """Offline PG17 contract. W19 is the provider migration in the pinned manifest."""

    def sql(self,label,value,role=owner):
        path=self.root/(label+'.sql')
        path.write_text(value)
        self.psql(label,'-q','-f',path,role=role)
    def psql(self,name,*args,**kw):
        super().psql(name,*args,**kw)
        if name=='world-19':
            assert '20261007150000' in str(args[-1])
            # First point where the reviewed provider schema is present.
            self.snapshot('providers')
            self.apply('identity',[up],login=owner)
            self.snapshot('protected')
            self.apply('undo-alone',[down],login=owner)
            self.snapshot('alone-reverted')
            self.same('providers','alone-reverted')
            self.apply('protect-before-connect',[up],login=owner)

    def ledger_regression(self, legacy):
        """Compare the unmodified M8 erasure contract on both sides of SQL 22."""
        original = core/'tests/m8/ledger.sql'
        if legacy:
            self.psql('erasure-before-22', '-q', '-f', original)
            self.result['checks']['M8-before-22'] = 'PASS'
            return

        # At M8 the foreign note was accepted and caught only during erasure.
        # Under 22 the same input must fail before reaching the erasure RPC.
        import subprocess
        label = 'erasure-original'
        try:
            self.psql(label, '-q', '-f', original)
        except subprocess.CalledProcessError:
            log = (self.logs/(label+'.log')).read_text()
            assert 'ledger.sql:98:' in log and 'AI_LEDGER_NOTE_WORD_INVALID' in log
        else:
            raise AssertionError('SQL 22 failed to reject the foreign note')
        self.result['checks']['M8-original'] = 'EXPECTED_REJECTION_LINE_98'
        self.save()

        text = original.read_text()
        begin = text.index('UPDATE ai_ledger.budget_policies SET note=')
        stop = text.index('ROLLBACK TO seeded;', begin)
        # Keep the original user, policy and savepoint. Replace just this one
        # pre-M9 assertion; run all subsequent erasure probes, including collisions.
        probe = text[:begin] + r"""
SELECT set_config('fixture.identity_user', :'u', true);
DO $probe$
BEGIN
  BEGIN
    UPDATE ai_ledger.budget_policies SET note=current_setting('fixture.identity_user')
    WHERE policy_key='override.user.b2';
    RAISE EXCEPTION 'FOREIGN_NOTE_ACCEPTED';
  EXCEPTION WHEN invalid_parameter_value THEN
    IF SQLERRM <> 'AI_LEDGER_NOTE_WORD_INVALID' THEN RAISE; END IF;
  END;
END $probe$;
""" + text[stop:]
        case = self.root/'ledger_updated.sql'
        case.write_text(probe.replace('../../../../tests/', str((repo/'supabase/tests').resolve())+'/'))
        self.psql('erasure-vocabulary', '-q', '-f', case)
        self.result['checks']['M8-adapted'] = 'PASS'
        self.save()

    def probe_originals(self):
        self.result['checks']={}
        regressions(self,up)

    def execute_contract(self):
        if mode=='regressions':
            self.probe_originals()
            return
        self.result['checks']={}
        self.stage('prerequisites',lambda: world.install(self,manifest))
        assert self.result['checks'].get('providers-alone-reverted') == 'zero', 'provider prerequisite missing'
        self.apply('ledger',[next((repo/'supabase/migrations').glob(i+'*.sql')) for i in ['20261010050613','20261017120000','20261017150000']],login=owner)
        ledger=repo/'supabase/tests'
        policies=ledger/'ai_provider_budget_ledger_initial_policies.sql'
        self.apply('policies',[policies],login=owner)
        self.snapshot('guard-only')
        self.apply('control-remove',[down],login=owner)
        self.snapshot('without-guard')
        self.apply('control-restore',[up],login=owner)
        files=sorted(core.glob('*.sql'))
        reverse=sorted((core/'down').glob('*.sql'),reverse=True)
        assert len(files)==len(reverse)==22
        assert [f.name[:2] for f in files]==[f'{i:02}' for i in range(1,23)]
        assert [f.name[:2] for f in reverse]==[f.name[:2] for f in reversed(files)]
        self.apply('up',files[:-1],login=owner)
        self.ledger_regression(True)
        self.apply('words',files[-1:],login=owner)
        self.result['checks']['01-22']='PASS'
        self.save()

        # Fixture changes use a transaction or a clone within this disposable server.
        check(self)
        for label,case in [('policies','policies_behavior'),('budget','behavior')]:
            self.psql(label, '-q', '-1', '-c', 'SAVEPOINT fixture',
                      '-f', ledger/'ai_provider_budget_ledger_fixture.sql',
                      '-f', ledger/('ai_provider_budget_ledger_'+case+'.sql'),
                      '-c','ROLLBACK TO fixture')
            self.result['checks'][label]='PASS'
            self.save()
        self.ledger_regression(False)
        self.save()
        self.apply('down',reverse,login=owner)
        self.snapshot('after-ai')
        self.same('guard-only','after-ai')
        self.apply('last',[down],login=owner)
        self.snapshot('after')
        self.same('without-guard','after')

    def same(self,x,y):
        for s in ('schema.sql','roles.sql'):
            assert (self.root/(x+'-'+s)).read_bytes()==(self.root/(y+'-'+s)).read_bytes(),s
        self.result['checks'][x+'-'+y]='zero'
        self.save()

# A fresh server for the historical fixtures; never run it alongside the first.
for mode in ('candidate','regressions'):
    now=datetime.datetime.now(ZoneInfo('Asia/Tokyo'))
    if not 10 <= now.hour*60+now.minute < 1430:
        sys.exit('PG17 start blocked in maintenance window')
    rc=Check(args,[],[],[],{}).execute()
    if rc:
        sys.exit(rc)
