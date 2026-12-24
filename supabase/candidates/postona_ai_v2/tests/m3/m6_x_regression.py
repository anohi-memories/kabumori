"""Run existing H3 M2g X cases unchanged in the fully integrated 15 world."""
import json
from m2g_cases import RefreshTests, CASES, LOGIN, RUNNER
from run import eq, DEADLOCKS
import fixture

class XRegression:
    def m6_x_regression(self,o):
        # The M2g runner's 09-only catalog oracle is not applicable to 15.
        # The 15 structural before/after audit is a separate test; the
        # actual X case bodies and their assertions are unchanged.
        requested=getattr(self,'x_requested',None)
        names=[requested] if requested else list(CASES)
        # Cases.execute owns the six shared actors. Each X case creates
        # only LOGIN below and drops it before the next case.
        results={}
        for name in names:
            logs=self.logs/('x-'+name)
            logs.mkdir()
            test=RefreshTests(self.socket,self.port,logs)
            login_created=False
            try:
                with test.connection('postgres') as observer:
                    observer.query(f'CREATE ROLE {LOGIN} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE; GRANT {RUNNER} TO {LOGIN};')
                    login_created=True
                    before=observer.query(DEADLOCKS)
                    getattr(test,name)(observer)
                    eq(observer.query(DEADLOCKS),before,'deadlock delta')
                    test.cleanup_test_data(observer)
                    test.scan_logs()
                    results[name]={'state':'PASS'}
            except Exception as exc:
                results[name]={'state':'FAIL','error':str(exc)}
            finally:
                self.fixture_users.extend(test.fixture_users)
                # Use full M3 cleanup after the legacy case's own checks.
                with self.connection('postgres') as cleanup:
                    # The observer may have exited on a SQL error. Drop
                    # only this case's login, from a fresh connection.
                    if login_created:
                        cleanup.query(f'DROP ROLE {LOGIN};')
                    self.cleanup_case(cleanup)
            print('X_CASE '+name+' '+json.dumps(results[name]),flush=True)
        (self.logs/'X-OBSERVATIONS.json').write_text(json.dumps(results,indent=2)+'\n')
        eq([k for k,v in results.items() if v['state']!='PASS'],[],'all X cases pass')
        print('X_RESULT '+json.dumps({'passed':sum(x['state']=='PASS' for x in results.values()),'failed':sum(x['state']=='FAIL' for x in results.values())}),flush=True)
