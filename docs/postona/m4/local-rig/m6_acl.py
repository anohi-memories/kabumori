"""Extend the reviewed M5 oracle for the ten M6 functions and refresh role/table."""
import json

def write_expectation(base, target):
    contract=json.loads(base.read_text());world=contract['world_owner'];runner='postona_threads_refresh_runner'
    contract['design']='Design 45 + M6 42/47 independent scope contract'
    contract['runtime_roles'].append(runner);contract['tables']['threads_refresh_ops_v2']=world
    contract['functions']['m4b_connection_v2']['returns']='TABLE(account_id text, account_handle text, connected boolean, credential_generation text, reconnect_soon boolean)'
    new={
     'threads_send_inflight_v2':('text','boolean','v','postona_ai_g3_owner',[world]),
     'threads_access_gate_v2':('text','text','v',world,['postona_ai_g3_owner']),
     'threads_refresh_lineage_v2':('text','TABLE(user_id uuid, oauth_state_id uuid, lifecycle_version bigint, recorded_at timestamp with time zone, expires_at timestamp with time zone)','s',world,[]),
     'threads_refresh_eligible_v2':('text, timestamp with time zone','boolean','s',world,[]),
     'threads_refresh_candidates_v2':('integer','TABLE(social_account_id text)','s',world,[runner]),
     'threads_refresh_begin_v2':('text, uuid','TABLE(code text, lease_token uuid, access_token text)','v',world,[runner]),
     'threads_refresh_commit_v2':('uuid, uuid, text, timestamp with time zone','text','v',world,[runner]),
     'threads_refresh_release_v2':('uuid, uuid, text','text','v',world,[runner]),
     'threads_refresh_op_v2':('uuid','text','s',world,[runner]),
     'threads_refresh_sweep_v2':('','integer','v',world,[runner]),
    }
    for name,(args,returns,volatility,owner,execute) in new.items():
     assert name not in contract['functions'];contract['functions'][name]={'args':args,'returns':returns,'owner':owner,'execute':execute,'volatility':volatility,'lock_timeout_required':True}
    assert len(contract['tables'])==13 and len(contract['functions'])==91
    contract['design'] += ' + M7 design 60 ledger recovery'
    contract['functions']['generation_ledger_recover_v2'] = {
        'args': 'integer', 'returns': 'jsonb', 'owner': world,
        'execute': ['postona_ai_daily_runner'], 'volatility': 'v', 'lock_timeout_required': True,
    }
    target.write_text(json.dumps(contract,indent=2)+'\n');return contract

def verify_refresh_acl(db, contract):
    world=contract['world_owner'];runner='postona_threads_refresh_runner'
    assert db.query("SELECT NOT (rolcanlogin OR rolinherit OR rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls) FROM pg_roles WHERE rolname='postona_threads_refresh_runner';") == 't'
    memberships=json.loads(db.query("SELECT coalesce(jsonb_agg(jsonb_build_object('member',member::regrole::text,'role',roleid::regrole::text,'admin_option',admin_option,'inherit_option',inherit_option,'set_option',set_option)),'[]') FROM pg_auth_members WHERE roleid='postona_threads_refresh_runner'::regrole OR member='postona_threads_refresh_runner'::regrole;"))
    assert memberships == [{'member':world,'role':runner,**contract['world_owner_membership']}], memberships
    assert db.query("SELECT relrowsecurity FROM pg_class WHERE oid='postona_ai.threads_refresh_ops_v2'::regclass;") == 't'
    assert db.query("SELECT count(*) FROM pg_class c CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE c.oid='postona_ai.threads_refresh_ops_v2'::regclass AND a.grantee<>c.relowner;") == '0'
    assert db.query("SELECT count(*) FROM pg_index i WHERE i.indrelid='postona_ai.threads_refresh_ops_v2'::regclass AND i.indisunique AND i.indpred IS NOT NULL AND pg_get_indexdef(i.indexrelid) LIKE '%(social_account_id)%';") == '1'
    assert db.query("SELECT count(*) FROM pg_roles WHERE NOT rolsuper AND rolname NOT IN ('kb_postona_rb41_owner','postona_threads_refresh_runner') AND has_function_privilege(oid,'postona_ai.threads_refresh_begin_v2(text,uuid)','EXECUTE');") == '0'
