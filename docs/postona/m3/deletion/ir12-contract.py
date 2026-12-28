"""Replay two H3 IR12 cases with only the new design's reason expectations."""
import inspect
from pathlib import Path
import sys
import textwrap

repo=Path(__file__).resolve().parents[4]
sys.path.insert(0,str(repo/'supabase/candidates/postona_ai_v2/tests/concurrency'))
from run import Tests,code
import v23_cases

# Deletion/ended service has no active service instance; changed owner only
# retains the former SERVICE_NOT_ACTIVE verdict. All other assertions stay.
old="eq(code(worker.query(self.start_sql())),'SERVICE_NOT_ACTIVE','start service gate')"
new="eq(code(worker.query(self.start_sql())),'SERVICE_NOT_ACTIVE' if reason=='owner' else 'CONSENT_REVOKED','start service gate')"
method=textwrap.dedent(inspect.getsource(v23_cases.V23Cases.service_gate))
if (method.count(old),method.count(new)) not in ((1,0),(0,1)):
    raise AssertionError('expected a unique legacy or current service gate assertion')
if old in method:
    method=method.replace(old,new)
namespace=dict(vars(v23_cases))
exec(method,namespace)

class M3aTests(Tests):
    service_gate=namespace['service_gate']

    def check_writer_response(self,operation,result):
        # A consent racing with service deletion now requires an active instance.
        if operation=='consent' and code(result)=='SERVICE_NOT_ACTIVE':
            return
        super().check_writer_response(operation,result)

socket,port,logs,expect,case=sys.argv[1:]
test=M3aTests(socket,port,Path(logs),True,True)
test.expectation=Path(expect)
test.run([case])
