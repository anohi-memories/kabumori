"""Run only via the offline Unix-only sandbox and the repository's disposable PG17 harness."""
import datetime, hashlib, importlib.util, re, subprocess, sys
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

class Path32(m5.M5Path):
    candidate_count=27
    fixture_other=True
    fixture_additional=("exit","person")

    def audit(self,label):
        # Compare only this candidate, before actors. The predecessor's ACL list stops at SQL14.
        if label!="audit": return
        up,=core.glob("27_*.sql")
        down,=(core/"down").glob("27_*.sql")
        # A pre-27 completion must get a fresh window; changed 26 code must refuse the upgrade.
        legacy=self.root/"legacy.sql"
        legacy.write_text("""
INSERT INTO postona_meta.receipts(action,event_hash,subject_hash,state,recorded_at)
VALUES('erase',repeat('0',64),repeat('0',64),'completed',now()-interval '110 days');
""")
        self.psql("seed-legacy","-f",down,role=owner)
        self.psql("old-completion","-f",legacy,role=owner)
        self.psql("install-legacy","-f",up,role=owner)
        with m4.Session(self.socket,port,"postgres",self.logs/"legacy-check.log") as db:
            assert db.query("SELECT count(*) FROM postona_meta.receipts WHERE completed_at BETWEEN clock_timestamp()-interval '5 minutes' AND clock_timestamp();").strip()=="1"
            db.query("DELETE FROM postona_meta.receipts WHERE event_hash=repeat('0',64);")
        self.result["legacy"]="KEPT"
        self.snapshot("first")
        self.psql("rollback27","-f",down,role=owner)
        self.snapshot("pre27")
        original,=core.glob("26_*.sql")
        body=original.read_text().split("CREATE FUNCTION postona_meta.resume(",1)[1].split("END $$;",1)[0]
        broken=self.root/"drift.sql"
        broken.write_text("BEGIN; CREATE OR REPLACE FUNCTION postona_meta.resume("+body+" END $$;\n"+
            up.read_text().split("BEGIN;",1)[1].split("ALTER TABLE postona_meta.receipts ADD COLUMN",1)[0]+"ROLLBACK;")
        try:
            self.psql("guard-pin","-f",broken,role=owner)
        except subprocess.CalledProcessError:
            assert any("META_27_PREDECESSOR" in z.read_text(errors="replace") for z in self.logs.glob("*guard-pin*") if z.is_file())
        else:
            raise AssertionError("unexpected predecessor")
        self.result["pin"]="REJECTED"
        self.psql("reinstall27","-f",up,role=owner)
        self.snapshot("second")
        for suffix in ["schema.sql","roles.sql","databases.txt"]:
            assert (self.root/("before27-"+suffix)).read_bytes()==(self.root/("pre27-"+suffix)).read_bytes(),suffix
            assert (self.root/("first-"+suffix)).read_bytes()==(self.root/("second-"+suffix)).read_bytes(),suffix
        self.result["before_down"]=self.result["up_down_up"]="MATCH"
        self.save()

    def test_api(self):
        self.prove()

    def stage(self,name,action):
        if name.startswith("up-27_"):
            self.snapshot("before27")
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
        patch,=core.glob("27_*.sql")
        sql=patch.read_text().replace("CREATE OR REPLACE FUNCTION","CREATE FUNCTION")+source.read_text()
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

    def retention_guards(self):
        up,=core.glob("27_*.sql")
        sql=up.read_text()
        cases=[
            ("absent","resume","IF a.id IS NOT NULL THEN","IF a.id IS NULL THEN","SELECT postona_meta.resume(code)='completed' FROM postona_meta.receipts;"),
            ("age","purge","interval '2160 hours'","interval '2136 hours'","SELECT postona_meta.purge(3)=0;"),
            ("keep","purge","(action='stop' OR (action='erase' AND state='completed'))","true","SELECT postona_meta.purge(3)=0;"),
            ("origin","purge","coalesce(completed_at,recorded_at)<=","recorded_at<=","SELECT postona_meta.purge(3)=0;"),
        ]
        for label,name,guard,missing,check in cases:
            block=sql.split("FUNCTION postona_meta."+name+"(",1)[1].split("END $$;",1)[0]
            assert block.count(guard)==1,label
            changed="CREATE OR REPLACE FUNCTION postona_meta."+name+"("+block.replace(guard,missing)+"END $$;"
            for mode in ["original","missing"]:
                f=self.root/(label+"-"+mode+".sql")
                seed=("INSERT INTO postona_meta.receipts(action,event_hash,subject_hash,recorded_at,state,completed_at) "
                      "VALUES('erase',repeat('1',64),repeat('2',64),now()-interval '100 days',"+
                      ("'completed',now()-interval '89 days 1 minute'" if label in ("age","origin") else "'received',null")+")")
                f.write_text("BEGIN;\n"+(changed if mode=="missing" else "")+"\n"+seed+";\n"+check+"\nROLLBACK;\n")
                out=self.logs/(f.stem+".txt")
                self.psql(f.stem,"-qAt","-f",f,role=owner,stdout=out)
                assert out.read_text().strip().splitlines()[-1]==("t" if mode=="original" else "f"),(label,mode)
            self.result["mutants"][label]="DETECTED"
            self.save()

    def previous_batch(self):
        # Exact candidate9 retry_pending body. The disposable session rolls back on error.
        template=r'''BEGIN;
DROP FUNCTION postona_meta.retry_pending(integer);
CREATE FUNCTION postona_meta.retry_pending(p_limit integer)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE
  item uuid;
  done integer:=0;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'META_BATCH'; END IF;
  FOR item IN SELECT code FROM postona_meta.receipts WHERE action='erase' AND state='received'
    ORDER BY last_checked_at NULLS FIRST,recorded_at,code LIMIT p_limit FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE postona_meta.receipts SET last_checked_at=clock_timestamp() WHERE code=item;
    BEGIN
      IF postona_meta.resume(item)='completed' THEN done:=done+1; END IF;
    EXCEPTION
      WHEN lock_not_available OR deadlock_detected THEN CONTINUE;
      WHEN raise_exception THEN
        IF SQLERRM NOT IN ('CALLBACK_BUSY','CALLBACK_LIFECYCLE','META_CHANGED') THEN RAISE; END IF;
    END;
  END LOOP;
  RETURN done;
END $$;
INSERT INTO postona_meta.receipts(action,event_hash,subject_hash,recorded_at)
 VALUES ('erase',repeat('0',64),repeat('0',64),clock_timestamp()-interval '104 days'),
        ('erase',repeat('1',64),repeat('0',64),clock_timestamp());
CREATE FUNCTION postona_meta.proof_failure() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.event_hash=repeat('0',64) AND NEW.state='completed' THEN
   IF current_setting('proof.cancel',true)='on' THEN
     RAISE EXCEPTION 'fixture cancel' USING ERRCODE='57014';
   END IF;
   RAISE EXCEPTION 'META_OWNER';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER proof_failure AFTER UPDATE OF state ON postona_meta.receipts
 FOR EACH ROW EXECUTE FUNCTION postona_meta.proof_failure();
SELECT postona_meta.retry_pending(50);
ROLLBACK;
'''
        self.result["previous_batch"]={}
        for limit in (1,50):
            label="previous-batch-"+str(limit)
            path=self.root/(label+".sql")
            path.write_text(template.replace("SELECT postona_meta.retry_pending(50);",f"SELECT postona_meta.retry_pending({limit});"))
            try:
                self.psql(label,"-f",path,role=owner)
            except subprocess.CalledProcessError:
                assert any(re.search(r"ERROR:\s+META_OWNER\s*$",line)
                    for f in self.logs.glob("*"+label+"*") if f.is_file()
                    for line in f.read_text(errors="replace").splitlines())
            else:
                raise AssertionError("pre-fix batch should have failed")
            self.result["previous_batch"][label]="META_OWNER"
        self.save()

    def prove(self):
        self.result["007_sha256"]=PIN
        self.result["fixture"]="synthetic"
        me=self.fixture_data
        self.mutations()
        self.retention_guards()
        self.previous_batch()
        self.result["lanes"]=[]
        socket=str(self.socket/(".s.PGSQL."+port))
        cmd=["deno","run","--cached-only","--no-config","--no-lock","--node-modules-dir=none","--allow-net=unix:"+socket,
            "--allow-read="+str(self.socket),"--allow-write="+socket,str(HERE/"callbacks.ts"),str(self.socket),owner,me["user"],me["brand"],me["threads"],me["other"]["user"],me["other"]["threads"],me["x"],me["session"],me["exit"]["user"],me["exit"]["threads"],me["person"]["threads"]]
        with (self.logs/"path.log").open("w") as out:
            subprocess.run(cmd,stdin=subprocess.DEVNULL,stdout=out,stderr=subprocess.STDOUT,timeout=120,check=True)
        rollback,=(core/"down").glob("27_*.sql")
        try:
            self.psql("deny-rollback27","-f",rollback,role=owner)
        except subprocess.CalledProcessError:
            assert any("META_RECEIPTS_EXIST" in x.read_text(errors="replace") for x in self.logs.glob("*deny-rollback27*") if x.is_file())
        else:
            raise AssertionError("receipt rollback unexpectedly allowed")
        with m4.Session(self.socket,port,"postgres",self.logs/"receipt-readback.log") as db:
            result=db.query("SELECT CASE WHEN count(*)>0 THEN 'kept' ELSE 'lost' END FROM postona_meta.receipts;")
            assert result.strip()=="kept"
        self.result["down_with_data"]="REJECTED"
        self.result["lanes"]=(self.logs/"path.log").read_text().splitlines()
        for tag in ("C"+str(n)+" PASS" for n in range(1,10)):
            assert tag in self.result["lanes"],tag
        for n in range(1,6):
            assert f"D{n} PASS" in self.result["lanes"]
        self.save()

if __name__=="__main__":
    dest=Path(sys.argv[1]).resolve()
    assert dest.parent == Path.home()/"Developer/postona-pg17-runs" and dest.is_dir()
    m4.harness.RUNS=dest/"runs"
    # This proof is about 27 as the last step. Later candidates have their own proofs.
    import shutil
    chain=dest/"chain"
    (chain/"down").mkdir(parents=True)
    for part in (".","down"):
        for path in (core/part).glob("[0-9][0-9]_*.sql"):
            if int(path.name[:2])<=27: shutil.copyfile(path,chain/part/path.name)
    assert len(list(chain.glob("*.sql")))==len(list((chain/"down").glob("*.sql")))==27
    m4.CORE=core=chain
    now=datetime.datetime.now(ZoneInfo("Asia/Tokyo"))
    assert 10<=now.hour*60+now.minute<1430
    assert not any(q.exists() for q in (dest/"runs").glob("run-*/data/postmaster.pid"))
    opts=SimpleNamespace(expect=m4.EXPECT,concurrency=None,prereq_files=[],catalog_audit=core/"tests/concurrency/acl.py",
        bootstrap_sql=None,prereq_role=None,concurrency_arg=[],mutation_spec=None,world_manifest=m4.MANIFEST,
        world_reference=None,world_only=False,cleanup=True)
    sys.exit(Path32(opts,[],[],[],{}).execute())
