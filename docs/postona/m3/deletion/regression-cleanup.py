"""Run the unmodified H3 M2g case with a post-assertion M3a fixture teardown."""
import sys
from pathlib import Path
repo=Path.home()/'Developer/postona-m3a'
sys.path.insert(0,str(repo/'supabase/candidates/postona_ai_v2/tests/concurrency'))
from m2g_cases import RefreshTests
from run import eq

class M3aRefreshTests(RefreshTests):
    def cleanup_test_data(self,observer):
        # The old teardown directly deletes a claimed reservation. Advance the
        # sweep's synthetic time and use the real sweep first. This executes only
        # after all original case assertions, on a dedicated test cluster.
        observer.query("BEGIN; SET LOCAL ROLE postona_resv_worker; SELECT postona_ai.sweep_v2(clock_timestamp()+interval '121 seconds'); COMMIT;")
        super().cleanup_test_data(observer)
        eq(observer.query("SELECT count(*) FROM postona_ai.unconfirmed_posts_v2;"),'1','fixture sweep leaves one witness')
        observer.query("""BEGIN;
          UPDATE postona_ai.unconfirmed_posts_v2 SET expires_at=clock_timestamp()-interval '1 second';
          SET LOCAL ROLE postona_resv_worker;
          SELECT postona_ai.unconfirmed_purge_v2(10);
          COMMIT;""")
        eq(observer.query("SELECT count(*) FROM postona_ai.unconfirmed_posts_v2;"),'0','expired fixture witness removed')

socket,port,logs,expect=sys.argv[1:]
test=M3aRefreshTests(socket,port,Path(logs))
test.expectation=Path(expect)
test.run_case('begin_start')
