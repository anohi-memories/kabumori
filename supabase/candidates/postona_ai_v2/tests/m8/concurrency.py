"""SQL 19. Two synthetic sessions on the runner's owned PG17 socket only."""
from pathlib import Path
import json
import sys
import time
import uuid

sys.path.insert(0, str(Path.cwd()/'tools/postona-pg17/concurrency'))
from session import Session, wait_for_lock

socket = Path(sys.argv[1])
assert socket.is_absolute() and (socket/'.s.PGSQL.5432').is_socket()
logs = Path(sys.argv[2])
def ident():
    return "'"+str(uuid.uuid4())+"'::uuid"

user, operation, token = ident(), ident(), ident()
erase = f"SELECT public.common_account_ai_ledger_erase({user},{operation},{token});"
count = f"SELECT public.common_account_ai_ledger_remaining({user});"
def code(data):
    return json.loads(data)['code']

with Session(socket,'5432','postgres',logs/'first.log') as a, Session(socket,'5432','postgres',logs/'second.log') as b:
    a.query(f"""BEGIN;
        INSERT INTO auth.users(id) VALUES ({user});
        INSERT INTO public.common_accounts(user_id,status) VALUES ({user},'deleting');
        INSERT INTO private.account_lifecycle_operations(id,user_id,subject_sha256,operation_type,owner_lease,owner_lease_expires_at,owner_fence)
        VALUES ({operation},{user},repeat('a',64),'account_deletion',{token},clock_timestamp()+interval '120 seconds',1);
        INSERT INTO ai_ledger.budget_policies(policy_key,scope_application,scope_subject_kind,scope_user_id,period,max_calls)
        VALUES ('m8.concurrent','postona','user',{user},'day',5);
        COMMIT;""")
    b.query('SET ROLE service_role;')
    a.query('BEGIN;')
    a.query(f'SELECT id FROM private.account_lifecycle_operations WHERE id={operation} FOR UPDATE;')
    start=time.monotonic()
    assert code(b.query(erase))=='busy'
    delta=time.monotonic()-start
    assert 2.9<=delta<7,delta
    assert a.query(count)=='1'
    a.query("ROLLBACK;")
    print('lock timeout, no changes',round(delta,2),flush=True)

    # A late lease loss after both forget RPCs must abort the whole transaction.
    a.query(f"UPDATE private.account_lifecycle_operations SET owner_lease_expires_at=clock_timestamp()+interval '1 second' WHERE id={operation};")
    a.query("BEGIN;")
    a.query("SELECT pg_advisory_xact_lock(hashtextextended('ai_ledger:reserve',0));")
    b.send(erase)
    wait_for_lock(a,b,a)
    time.sleep(1.1)
    a.query("COMMIT;")
    assert code(b.receive())=='lease_lost' and a.query(count)=='1'
    print('lease expired while waiting: no renewal',flush=True)

    a.query(f"UPDATE private.account_lifecycle_operations SET owner_lease_expires_at=clock_timestamp()+interval '2 minutes' WHERE id={operation};")
    a.query('BEGIN;')
    first=json.loads(a.query(erase))
    assert first['code']=='ok' and first['budget_policies']==1
    b.send(erase)
    wait_for_lock(a,b,a)
    a.query("COMMIT;")
    second=json.loads(b.receive())
    assert second['code']=='ok' and sum(v for k,v in second.items() if k!='code')==0
    assert b.query(count)=='0'
    a.query(f"""INSERT INTO ai_ledger.budget_policies(policy_key,scope_application,scope_subject_kind,scope_user_id,period,max_calls)
        VALUES ('m8.late','postona','user',{user},'day',5);""")
    assert b.query(count)=='1'
    print('two concurrent requests serialize; late write detected',flush=True)
