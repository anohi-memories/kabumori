"""Run only via the offline Unix-only sandbox and the repository's disposable PG17 harness."""
import datetime, hashlib, importlib.util, subprocess, sys
from pathlib import Path
from types import SimpleNamespace
from zoneinfo import ZoneInfo

HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[3]
spec=importlib.util.spec_from_file_location("m5", ROOT/"docs/postona/m5/path/run.py")
m5=importlib.util.module_from_spec(spec)
spec.loader.exec_module(m5)
m4=m5.m4
core=m4.CORE
owner=m4.world.OWNER
port=m4.harness.PORT
assert sys.flags.isolated and __debug__
PIN="bcbfe29027537dcc718de008e99c5b2dfe881ea255143d94714548f482d290ca"
legacy="postona_threads_reservations/007_postona_threads_reservations.sql"
assert hashlib.sha256((m4.CANDIDATES/legacy).read_bytes()).hexdigest()==PIN
assert any(legacy in line and line.endswith(PIN) for line in m4.MANIFEST.read_text().splitlines())
assert "W-FULL-M3" in m4.MANIFEST.name

class ProofFinished(Exception):
    pass

class Path29(m5.M5Path):
    candidate_count=23
    fixture_other=True
    fixture_additional=("ended",)
    def audit(self,label):
        # Compare only this candidate, before actors. The predecessor's ACL list stops at SQL14.
        if label!="audit": return
        up,=core.glob("23_*.sql")
        down,=(core/"down").glob("23_*.sql")
        self.snapshot("first")
        self.psql("rollback23","-f",down,role=owner)
        self.snapshot("pre23")
        self.psql("reinstall23","-f",up,role=owner)
        self.snapshot("second")
        for suffix in ["schema.sql","roles.sql","databases.txt"]:
            assert (self.root/("before23-"+suffix)).read_bytes()==(self.root/("pre23-"+suffix)).read_bytes(),suffix
            assert (self.root/("first-"+suffix)).read_bytes()==(self.root/("second-"+suffix)).read_bytes(),suffix
        self.result["before_down"]=self.result["up_down_up"]="MATCH"
        with m4.Session(self.socket,m4.harness.PORT,'postgres',self.logs/'check.log') as db:
            self.result['column_types']=db.query("SELECT string_agg(attname,',' ORDER BY attnum) FROM pg_attribute WHERE attrelid='postona_threads_resv.reservations'::regclass AND attnum>0 AND NOT attisdropped;")
        self.save()

    def test_api(self):
        self.prove()

    def stage(self,name,action):
        if name.startswith("up-23_"):
            self.snapshot("before23")
        result=super().stage(name,action)
        if name=="api-lanes":
            # End the focused test after its recorded stage. No legacy M4 lanes.
            for label in ("C1 PASS", "C3 PASS", "AI start refuses manual even with a valid context PASS"):
                assert label in self.result["lanes"]
            raise ProofFinished()
        return result

    def execute_contract(self):
        try:
            super().execute_contract()
        except ProofFinished:
            return
        raise AssertionError("Proof step not reached")

    def check_guards(self):
        """Run each single omission in a rolled-back synthetic transaction.
        Return counts only. No rows or credential contents leave the server.
        """
        source,=core.glob("23_*.sql")
        ddl=source.read_text().split("CREATE FUNCTION ",1)[1].split("REVOKE ALL",1)[0]
        ddl="CREATE OR REPLACE FUNCTION "+ddl
        tests=[
            ("lifecycle", "postona_threads_resv.g5_bound_state(r) IS DISTINCT FROM 'active'", "bound_lifecycle_version=bound_lifecycle_version+1"),
            ("worker", "q.claimed_by='postona-threads-worker'", "claimed_by='another-worker'"),
            ("scheduled", "q.scheduled_at<=clock_timestamp()", "scheduled_at=now()+interval '1 hour'"),
            ("lease", "q.lease_expires_at>clock_timestamp()", "lease_expires_at=now()-interval '1 minute'"),
            ("single", "q.issued_for_lease IS DISTINCT FROM p_lease", "issued_for_lease=lease_token"),
            ("generation", "postona_threads_resv.threads_credential_generation(p_account) IS DISTINCT FROM r.bound_generation", "bound_generation=repeat('0',64)"),
        ]
        me=self.fixture_data
        uid,brand,account=map(m4.lit,(me["user"],me["brand"],me["threads"]))
        self.result["mutants"]={}
        for label,condition,damage in tests:
            mutant=ddl.replace(condition,"true" if condition.startswith("q.") else "false")
            assert mutant!=ddl and condition not in mutant
            for variant,definition in (("original",""),("mutant",mutant)):
                path=self.root/("guard-"+label+"-"+variant+".sql")
                path.write_text(f"""
BEGIN;
SET LOCAL search_path='';
{definition}
INSERT INTO postona_threads_resv.reservations(user_id,brand_id,social_account_id,client_request_id,body,content_sha256,scheduled_at,bound_lifecycle_version)
    SELECT {uid}::uuid,{brand},{account},gen_random_uuid(),'synthetic',postona_x_resv.sha256_hex('synthetic'),clock_timestamp()-interval '1 minute',lifecycle_version
    FROM public.common_accounts WHERE user_id={uid}::uuid RETURNING id AS probe_id \\gset
SELECT lease_token AS probe_lease FROM postona_threads_resv.claim_due('postona-threads-worker',120,1)
 WHERE reservation_id=:'probe_id'::uuid \\gset
UPDATE postona_threads_resv.reservations SET {damage} WHERE id=:'probe_id'::uuid;
SET LOCAL ROLE postona_resv_worker;
SELECT count(*) FROM postona_ai.threads_manual_credential_v2(:'probe_id'::uuid,:'probe_lease'::uuid,{account});
ROLLBACK;
""")
                out=self.logs/("guard-"+label+"-"+variant+".txt")
                self.psql(path.stem,"-qAt","-f",path,role=owner,stdout=out)
                count=out.read_text().strip()
                assert count==("0" if variant=="original" else "1"),(label,variant)
            self.result["mutants"][label]="DETECTED"
            self.save()

    def prove(self):
        self.result["007_sha256"]=PIN
        self.result["fixture"]="synthetic"
        me=self.fixture_data
        u,account=map(m4.lit,(me['user'],me['threads']))
        with m4.Session(self.socket,m4.harness.PORT,'postgres',self.logs/'checks.log') as db:
            self.result["publish_off"]=db.query(f"SELECT publish_enabled=false FROM public.social_accounts WHERE id={account};")
            self.result["sender_conditions"]=db.query(f"SELECT concat_ws(',',postona_ai.threads_access_gate_v2({account}),postona_threads_resv.refresh_in_progress({account}),postona_threads_resv.fence({u}::uuid,{account})={m4.lit(me['brand'])},length(postona_threads_resv.threads_credential_generation({account})),length(platform_user_id),platform_user_id ~ '^[1-9][0-9]*$') FROM public.social_accounts WHERE id={account};")
            self.result["verified"]=db.query(f"SELECT code FROM postona_ai.send_credential_read_v2({u},'threads',{account});")
            self.result["worker_acl"]=db.query("SELECT string_agg(rolname,',') FROM pg_roles WHERE has_function_privilege(oid,'postona_ai.threads_manual_credential_v2(uuid,uuid,text)','EXECUTE') AND rolname IN ('anon','authenticated','service_role','postona_resv_api','postona_resv_worker');")

        self.save()
        assert self.result["publish_off"]=="t" and self.result["verified"]=="ok" and self.result["worker_acl"]=="postona_resv_worker"
        assert self.result["sender_conditions"].startswith("ready,f,t,64,")
        self.check_guards()
        socket=str(self.socket/(".s.PGSQL."+port))
        cmd=["deno","run","--cached-only","--no-config","--no-lock","--node-modules-dir=none","--allow-net=unix:"+socket,
             "--allow-read="+str(self.socket),"--allow-write="+socket,str(HERE/"delivery.ts"),str(self.socket),me["user"],me["brand"],me["threads"],me["other"]["user"],me["ended"]["threads"],me["ended"]["brand"],me["ended"]["user"]]
        with (self.logs/"path.log").open("w") as out:
            subprocess.run(cmd,stdin=subprocess.DEVNULL,stdout=out,stderr=subprocess.STDOUT,timeout=120,check=True)
        self.result["lanes"]=(self.logs/"path.log").read_text().splitlines()
        for lane in ("prepublish interrupted PASS", "inactive service PASS", "prepublish reconnect PASS", "prepublish changed PASS"):
            assert lane in self.result["lanes"],lane
        self.save()

if __name__=="__main__":
    dest=Path(sys.argv[1]).resolve()
    assert dest.parent == Path.home()/"Developer/postona-pg17-runs" and dest.is_dir()
    m4.harness.RUNS=dest/"runs"
    now=datetime.datetime.now(ZoneInfo("Asia/Tokyo"))
    assert 10<=now.hour*60+now.minute<1430
    assert not any(q.exists() for q in (dest/"runs").glob("run-*/data/postmaster.pid"))
    opts=SimpleNamespace(expect=m4.EXPECT,concurrency=None,prereq_files=[],catalog_audit=core/"tests/concurrency/acl.py",
        bootstrap_sql=None,prereq_role=None,concurrency_arg=[],mutation_spec=None,world_manifest=m4.MANIFEST,
        world_reference=None,world_only=False,cleanup=True)
    sys.exit(Path29(opts,[],[],[],{}).execute())
