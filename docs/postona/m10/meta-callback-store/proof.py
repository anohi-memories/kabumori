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

class Path30(m5.M5Path):
    candidate_count=25
    fixture_other=True
    fixture_additional=("exit",)

    def audit(self,label):
        # Compare only this candidate, before actors. The predecessor's ACL list stops at SQL14.
        if label!="audit": return
        up,=core.glob("26_*.sql")
        down,=(core/"down").glob("26_*.sql")
        self.snapshot("first")
        self.psql("rollback26","-f",down,role=owner)
        self.snapshot("pre26")
        self.psql("reinstall26","-f",up,role=owner)
        self.snapshot("second")
        for suffix in ["schema.sql","roles.sql","databases.txt"]:
            assert (self.root/("before26-"+suffix)).read_bytes()==(self.root/("pre26-"+suffix)).read_bytes(),suffix
            assert (self.root/("first-"+suffix)).read_bytes()==(self.root/("second-"+suffix)).read_bytes(),suffix
        self.result["before_down"]=self.result["up_down_up"]="MATCH"
        self.save()

    def test_api(self):
        self.prove()

    def stage(self,name,action):
        if name.startswith("up-26_"):
            self.snapshot("before26")
        result=super().stage(name,action)
        if name=="api-lanes":
            # End the focused test after its recorded stage. No legacy M4 lanes.
            raise ProofFinished()
        return result

    def execute_contract(self):
        try:
            super().execute_contract()
        except ProofFinished:
            return
        raise AssertionError("Proof step not reached")

    def mutations(self):
        source,=core.glob("26_*.sql")
        sql=source.read_text()
        me=self.fixture_data
        self.result["mutants"]={}
        with m4.Session(self.socket,port,"postgres",self.logs/"settled.log") as db:
            db.query("SELECT pg_sleep(1.1);")
        cases=[
            ('time', 'receive', 'IF p_issued>floor(extract(epoch FROM a.verified_at)) THEN', 'IF true THEN', ''),
            ('binding', 'resume', 'postona_meta.generation(a) IS DISTINCT FROM r.generation', 'false', "UPDATE postona_meta.receipts SET generation=repeat('0',64)"),
            ('refresh', 'resume', "o.outcome IN ('started','uncertain')", 'false', "INSERT INTO postona_ai.threads_refresh_ops_v2(id,social_account_id,user_id,oauth_state_id,lifecycle_version,\n    credential_recorded_at,credential_expires_at,lease_token,started_at,lease_expires_at,outcome)\n  SELECT gen_random_uuid(),:'target',user_id,oauth_state_id,lifecycle_version,recorded_at,expires_at,gen_random_uuid(),now(),now()+interval '60 seconds','started' FROM postona_ai.threads_refresh_lineage_v2(:'target')"),
            ('ai', 'resume', 'postona_ai.threads_send_unresolved_v26(a.id)', 'false', "GRANT postona_ai_g3_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER; SET LOCAL ROLE postona_ai_g3_owner; INSERT INTO postona_ai.daily_starts_v2\n (reservation_id,provider,ai_run_id,user_id,brand_id,social_account_id,attempt_token,stop_epoch_all,\n  stop_epoch_provider,consent_id,consent_generation,credential_generation,started_xid,started_at,lease_expires_at,outcome)\n VALUES(gen_random_uuid(),'threads',gen_random_uuid(),:'actor'::uuid,:'space',:'target',gen_random_uuid(),1,1,gen_random_uuid(),1,\n  repeat('a',64),pg_current_xact_id(),now(),now()+interval '90 seconds','unknown'); RESET ROLE"),
            ('manual', 'resume', "t.status NOT IN ('published','published_unidentified','failed')", 'false', "INSERT INTO public.threads_manual_publish_attempts\n (social_account_id,brand_id,requested_by,idempotency_key,post_text,text_sha256,status)\n VALUES(:'target',:'space',:'actor'::uuid,gen_random_uuid(),'synthetic',repeat('a',64),'reserved')"),
            ('unclear', 'resume', "q.status IN ('claimed','uncertain')", "q.status='claimed'", "INSERT INTO postona_threads_resv.reservations(user_id,brand_id,social_account_id,client_request_id,body,content_sha256,scheduled_at,bound_lifecycle_version)\n    SELECT :'actor'::uuid,:'space',:'target',gen_random_uuid(),'synthetic',postona_x_resv.sha256_hex('synthetic'),clock_timestamp()+interval '-1 minute',lifecycle_version\n    FROM public.common_accounts WHERE user_id=:'actor'::uuid; UPDATE postona_threads_resv.reservations SET status='uncertain',outcome_code='LEASE_EXPIRED' WHERE social_account_id=:'target'"),
        ]
        for tag,name,guard,missing,damage in cases:
            body=sql.split("CREATE FUNCTION postona_meta."+name+"(",1)[1].split("END $$;",1)[0]
            assert body.count(guard)==1,tag
            changed="CREATE OR REPLACE FUNCTION postona_meta."+name+"("+body.replace(guard,missing)+"END $$;"
            early=tag=="time"
            stamp="0" if early else "floor(extract(epoch FROM clock_timestamp()))::bigint"
            probe="SELECT NOT EXISTS(SELECT FROM public.social_accounts WHERE id=:'target')"
            for mode in ("control","without"):
                src=self.root/(tag+"-"+mode+".sql")
                src.write_text(f"""
BEGIN;
SET LOCAL search_path='';
{changed if mode=='without' else ''}
SELECT {m4.lit(me['threads'])} AS target,{m4.lit(me['brand'])} AS space,{m4.lit(me['user'])} AS actor \\gset
{damage if tag!='binding' else ''};
SELECT postona_meta.receive('erase',encode(sha256(convert_to('threads:'||s.platform_user_id,'UTF8')),'hex'),repeat('a',64),{stamp}) AS receipt
 FROM public.social_accounts s WHERE id=:'target' \\gset
{damage if tag=='binding' else ''};
SELECT postona_meta.resume(:'receipt'::uuid) AS answer \\gset
{probe};
ROLLBACK;
""")
                out=self.logs/(src.stem+".txt")
                self.psql(src.stem,"-qAt","-f",src,role=owner,stdout=out)
                assert out.read_text().strip().splitlines()[-1]==("f" if mode=="control" else "t"),(tag,mode)
            self.result["mutants"][tag]="DETECTED"
            self.save()

    def prove(self):
        self.result["007_sha256"]=PIN
        self.result["fixture"]="synthetic"
        me=self.fixture_data
        self.mutations()
        self.result["lanes"]=[]
        socket=str(self.socket/(".s.PGSQL."+port))
        cmd=["deno","run","--cached-only","--no-config","--no-lock","--node-modules-dir=none","--allow-net=unix:"+socket,
            "--allow-read="+str(self.socket),"--allow-write="+socket,str(HERE/"callbacks.ts"),str(self.socket),owner,me["user"],me["brand"],me["threads"],me["other"]["user"],me["other"]["threads"],me["x"],me["session"],me["exit"]["user"],me["exit"]["threads"]]
        with (self.logs/"path.log").open("w") as out:
            subprocess.run(cmd,stdin=subprocess.DEVNULL,stdout=out,stderr=subprocess.STDOUT,timeout=120,check=True)
        rollback,=(core/"down").glob("26_*.sql")
        try:
            self.psql("deny-rollback26","-f",rollback,role=owner)
        except subprocess.CalledProcessError:
            assert any("META_RECEIPTS_EXIST" in x.read_text(errors="replace") for x in self.logs.glob("*deny-rollback26*") if x.is_file())
        else:
            raise AssertionError("receipt rollback unexpectedly allowed")
        with m4.Session(self.socket,port,"postgres",self.logs/"receipt-readback.log") as db:
            result=db.query("SELECT CASE WHEN count(*)>0 THEN 'kept' ELSE 'lost' END FROM postona_meta.receipts;")
            assert result.strip()=="kept"
        self.result["down_with_data"]="REJECTED"
        self.result["lanes"]=(self.logs/"path.log").read_text().splitlines()
        for tag in ("C"+str(n)+" PASS" for n in range(1,8)):
            assert tag in self.result["lanes"],tag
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
    sys.exit(Path30(opts,[],[],[],{}).execute())
