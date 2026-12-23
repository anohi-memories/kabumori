"""Independent design ACL oracle. Does not derive approvals from actual grants."""
import json
from pathlib import Path
import sys

CONTRACT = Path(__file__).resolve().parents[1]/'expected-acl.json'
TABLE_PRIVS = ('SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN')


def lit(value):
    return "'" + str(value).replace("'", "''") + "'"


def query_json(db, statement):
    return json.loads(db.query(statement))


def audit(db, contract_path=CONTRACT):
    contract = json.loads(contract_path.read_text())
    if 'extends' in contract:
        extension=contract
        contract=json.loads((contract_path.parent/extension['extends']).read_text())
        for name, spec in extension.get('additional_functions',{}).items():
            if name in contract['functions']:
                raise ValueError(f'overlay cannot replace existing function contract: {name}')
            contract['functions'][name]=spec
        for name, grants in extension['additional_execute'].items():
            contract['functions'][name]['execute'].extend(grants)
    world_owner=contract['world_owner']
    roles = contract['owners'] + contract['runtime_roles'] + [world_owner]
    role_sql = ','.join(map(lit, roles))
    catalog = query_json(db, f"""SELECT jsonb_build_object(
      'roles', (SELECT coalesce(jsonb_agg(jsonb_build_object('name',rolname,'login',rolcanlogin,'super',rolsuper,'inherit',rolinherit)), '[]') FROM pg_roles WHERE rolname IN ({role_sql})),
      'memberships', (SELECT coalesce(jsonb_agg(jsonb_build_object('member',m.member::regrole::text,'role',m.roleid::regrole::text,'admin_option',m.admin_option,'inherit_option',m.inherit_option,'set_option',m.set_option)), '[]') FROM pg_auth_members m WHERE m.roleid::regrole::text IN ({','.join(map(lit, contract['owners']))}) OR m.member::regrole::text IN ({','.join(map(lit, contract['owners']))})),
      'tables', (SELECT coalesce(jsonb_agg(jsonb_build_object('name',c.relname,'owner',pg_get_userbyid(c.relowner),'oid',c.oid)), '[]') FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='postona_ai' AND c.relkind IN ('r','p','v','m','f')),
      'functions', (SELECT coalesce(jsonb_agg(jsonb_build_object('name',p.proname,'args',oidvectortypes(p.proargtypes),'oid',p.oid,'owner',pg_get_userbyid(p.proowner),'definer',p.prosecdef,'config',p.proconfig,'volatility',p.provolatile,'returns',pg_get_function_result(p.oid))), '[]') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='postona_ai'),
      'i1', (SELECT jsonb_build_object('oid',p.oid,'owner',pg_get_userbyid(p.proowner)) FROM pg_proc p WHERE p.oid=to_regprocedure({lit(contract['i1']['signature'])}))
    );""")
    errors = []
    unresolved = []
    def check(condition, message):
        if not condition:
            errors.append(message)
    by_role = {r['name']: r for r in catalog['roles']}
    for role in roles:
        check(role in by_role, 'missing role '+role)
        if role in by_role and role in contract['owners']:
            r = by_role[role]
            check(not (r['login'] or r['super'] or r['inherit']), 'owner flags '+role)
        elif role in by_role and role in ('postona_resv_worker','postona_ai_daily_runner'):
            check(not (by_role[role]['login'] or by_role[role]['super']), 'runtime role flags '+role)
    expected_options=contract['world_owner_membership']
    for member in catalog['memberships']:
        check(member['member']==world_owner and member['role'] in contract['owners'] and
              all(member[k] == v for k,v in expected_options.items()),
              f'forbidden owner membership: {member}')
    for owner in contract['owners']:
        matches=[m for m in catalog['memberships'] if m['role']==owner and m['member']==world_owner]
        check(len(matches)==1, f'{owner}: expected exactly one WORLD_OWNER ADMIN-only membership')
        inherited=db.query(f"""SELECT pg_has_role({lit(world_owner)}, {lit(owner)}, 'USAGE') OR
            pg_has_role({lit(world_owner)}, {lit(owner)}, 'SET');""") if owner in by_role and world_owner in by_role else 't'
        check(inherited=='f', f'{owner}: WORLD_OWNER retains INHERIT or SET')
    reach = query_json(db, f"""SELECT coalesce(jsonb_agg(jsonb_build_array(r.rolname,o.rolname)), '[]')
      FROM pg_roles r CROSS JOIN pg_roles o
      WHERE (r.rolcanlogin AND r.rolname NOT IN ('postgres',{lit(world_owner)}) OR
        r.rolname IN ({','.join(map(lit,contract['runtime_roles']))}))
      AND o.rolname IN ({','.join(map(lit,contract['owners']))})
      AND pg_has_role(r.oid,o.oid,'MEMBER');""")
    check(not reach, f'runtime owner reachability: {reach}')
    if all(r in by_role for r in ('postona_ai_g5_owner','postona_ai_g4_owner')):
        for role in ('postona_ai_g5_owner','postona_ai_g4_owner'):
            actual=db.query(f"""SELECT has_table_privilege({lit(role)},'public.social_accounts','UPDATE') OR
                has_any_column_privilege({lit(role)},'public.social_accounts','UPDATE');""")
            check(actual=='f', f'{role}: forbidden social_accounts UPDATE')
    if contract.get('private_no_access'):
        owner_sql=','.join(map(lit,contract['owners']))
        # Effective privileges include indirect role grants and PUBLIC.
        # Check schema, routines, relations/columns and sequences individually.
        private_access=query_json(db,f"""SELECT coalesce(jsonb_agg(jsonb_build_array(role,kind,object)), '[]') FROM (
          SELECT r.rolname role,'schema' kind,n.nspname object FROM pg_roles r CROSS JOIN pg_namespace n
          WHERE r.rolname IN ({owner_sql}) AND n.nspname='private'
          AND (has_schema_privilege(r.oid,n.oid,'USAGE') OR has_schema_privilege(r.oid,n.oid,'CREATE'))
          UNION ALL
          SELECT r.rolname,'routine',p.oid::regprocedure::text FROM pg_roles r CROSS JOIN pg_proc p
          JOIN pg_namespace n ON n.oid=p.pronamespace WHERE r.rolname IN ({owner_sql}) AND n.nspname='private'
          AND has_function_privilege(r.oid,p.oid,'EXECUTE')
          UNION ALL
          SELECT r.rolname,'relation',c.oid::regclass::text FROM pg_roles r CROSS JOIN pg_class c
          JOIN pg_namespace n ON n.oid=c.relnamespace WHERE r.rolname IN ({owner_sql}) AND n.nspname='private'
          AND CASE WHEN c.relkind='S' THEN has_sequence_privilege(r.oid,c.oid,'USAGE, SELECT, UPDATE')
                   WHEN c.relkind IN ('r','p','v','m','f') THEN
                     has_table_privilege(r.oid,c.oid,'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
                     OR has_any_column_privilege(r.oid,c.oid,'SELECT, INSERT, UPDATE, REFERENCES')
                   ELSE false END
        ) permissions;""")
        check(not private_access, f'forbidden private privileges: {private_access}')
    if contract.get('social_accounts_no_select'):
        for role in contract['owners']:
            check(db.query(f"SELECT has_table_privilege({lit(role)},'public.social_accounts','SELECT') OR has_any_column_privilege({lit(role)},'public.social_accounts','SELECT');")=='f',
                  f'{role}: forbidden direct social_accounts SELECT')
    existing = {t['name']: t for t in catalog['tables']}
    check(set(existing) == set(contract['tables']), 'v2 relation inventory differs')
    # All explicit table grants for runtime/PUBLIC, plus effective via roles.
    runtime_roles = contract['runtime_roles']
    for name, t in existing.items():
        check(t['owner'] == contract['tables'].get(name), 'owner of '+name)
        privileges = query_json(db, f"""SELECT coalesce(jsonb_agg(jsonb_build_array(r.rolname, p)), '[]')
          FROM pg_roles r CROSS JOIN unnest(ARRAY[{','.join(map(lit,TABLE_PRIVS))}]) p
          WHERE r.rolname IN ({','.join(map(lit,runtime_roles))}) AND has_table_privilege(r.oid,{t['oid']}::oid,p);""")
        check(not privileges, f'{name}: runtime table privileges {privileges}')
        login_grants = query_json(db, f"""SELECT coalesce(jsonb_agg(jsonb_build_array(r.rolname,p)), '[]')
          FROM pg_roles r CROSS JOIN unnest(ARRAY[{','.join(map(lit,TABLE_PRIVS))}]) p
          WHERE r.rolcanlogin AND NOT r.rolsuper AND r.rolname <> {lit(t['owner'])} AND has_table_privilege(r.oid,{t['oid']}::oid,p);""")
        check(not login_grants, f'{name}: LOGIN table privileges {login_grants}')
        public = db.query(f"SELECT count(*) FROM pg_class c CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE c.oid={t['oid']} AND a.grantee=0;")
        check(public == '0', f'{name}: PUBLIC table ACL')
        column = db.query(f"SELECT count(*) FROM pg_attribute a CROSS JOIN LATERAL aclexplode(a.attacl) e WHERE a.attrelid={t['oid']} AND (e.grantee=0 OR EXISTS (SELECT 1 FROM pg_roles r WHERE r.rolname IN ({','.join(map(lit,runtime_roles))}) AND pg_has_role(r.oid,e.grantee,'MEMBER')));")
        check(column == '0', f'{name}: runtime/PUBLIC column ACL')

    def function_acl(oid, name, owner, granted, existing=False):
        # WORLD_OWNER also inherits the pre-existing API/worker roles in IR12.
        # Its direct grant is audited below, separately from runtime effective
        # access inherited through those roles.
        acl = query_json(db, f"""SELECT jsonb_build_object('execute', coalesce((SELECT jsonb_agg(rolname ORDER BY rolname) FROM pg_roles WHERE rolname IN ({role_sql}) AND has_function_privilege(oid,{oid}::oid,'EXECUTE')), '[]'),
          'grant_option',coalesce((SELECT jsonb_agg(rolname) FROM pg_roles WHERE rolname IN ({role_sql}) AND rolname <> {lit(owner)} AND has_function_privilege(oid,{oid}::oid,'EXECUTE WITH GRANT OPTION')), '[]'),
          'public', (SELECT EXISTS (SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid={oid} AND a.grantee=0)));""")
        expected = (set(granted) | ({owner} if owner in roles else set()))-{world_owner}
        actual = set(acl['execute'])-{world_owner}
        check(actual == expected, f'{name}: execute expected={sorted(expected)} actual={sorted(actual)}')
        check(not acl['public'] and not set(acl['grant_option'])-{world_owner}, f'{name}: PUBLIC or grant option')
        if not existing:
            direct = query_json(db, f"""SELECT coalesce(jsonb_agg(jsonb_build_array(pg_get_userbyid(a.grantee),a.is_grantable)), '[]')
              FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
              WHERE p.oid={oid} AND a.grantee<>0 AND a.grantee<>p.proowner;""")
            check(set(x[0] for x in direct) == set(granted) and not any(x[1] for x in direct), f'{name}: direct EXECUTE grants {direct}')

    for name, spec in contract['functions'].items():
        matches = [f for f in catalog['functions'] if f['name'] == name]
        check(len(matches) == 1, f'{name}: missing or ambiguous overload')
        if len(matches) != 1:
            continue
        f = matches[0]
        if spec['args'] is not None:
            check(f['args'] == spec['args'], f'{name}: signature differs: {f["args"]}')
        else:
            unresolved.append(f'{name}: design has no exact signature')
        check(f['owner'] == spec['owner'], f'{name}: wrong owner')
        config=f['config'] or []
        check(f['definer']==spec.get('definer',True) and 'search_path=""' in config and
              (not spec.get('lock_timeout_required',True) or 'lock_timeout=3s' in config),
              f'{name}: security mode/search_path/lock_timeout')
        if 'volatility' in spec:
            check(f['volatility']==spec['volatility'], f'{name}: volatility')
        if 'returns' in spec:
            check(f['returns']==spec['returns'], f'{name}: return type')
        function_acl(f['oid'], name, spec['owner'], spec['execute'])
    for f in catalog['functions']:
        if f['name'] in contract['functions']:
            continue
        # Helpers have no independent approved cross-owner permission list yet.
        function_acl(f['oid'], f['name'], f['owner'], [])
        check(f['definer'] and 'search_path=""' in (f['config'] or []), f'{f["name"]}: helper security config')
        unresolved.append('additional routine requires design inventory: '+f['name'])
    if catalog['i1'] is None:
        errors.append('I1 missing')
    else:
        function_acl(catalog['i1']['oid'], 'I1', catalog['i1']['owner'], contract['i1']['execute'], existing=True)
    for spec in contract['credential_generations']:
        fn=query_json(db,f"""SELECT coalesce((SELECT jsonb_build_object('oid',p.oid,'owner',pg_get_userbyid(p.proowner))
          FROM pg_proc p WHERE p.oid=to_regprocedure({lit(spec['signature'])})), 'null'::jsonb);""")
        check(fn is not None, 'missing '+spec['signature'])
        if fn:
            check(fn['owner']==world_owner,'credential owner changed '+spec['signature'])
            function_acl(fn['oid'],spec['signature'],fn['owner'],spec['execute'])
    for spec in contract['existing_execute_additions']:
        sig=lit(spec['signature'])
        exists=db.query(f'SELECT to_regprocedure({sig}) IS NOT NULL;')
        check(exists=='t','missing '+spec['signature'])
        if exists!='t':
            continue
        # These prerequisite functions already have their own ACLs, including
        # PUBLIC on auth.uid(). Compare only newly approved direct v2 grants.
        grants=query_json(db,f"""SELECT coalesce(jsonb_agg(jsonb_build_array(a.grantee::regrole::text,a.is_grantable)), '[]')
            FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
            WHERE p.oid=to_regprocedure({sig}) AND a.grantee::regrole::text IN ({','.join(map(lit,contract['owners']))});""")
        check({g[0] for g in grants}==set(spec['execute']) and not any(g[1] for g in grants),
              f'{spec["signature"]}: v2 EXECUTE grants {grants}')
    approved_existing=[contract['i1'],*contract['credential_generations'],*contract['existing_execute_additions']]
    expected_existing={(spec['signature'],role) for spec in approved_existing for role in spec['execute']}
    approved_oids={}
    for spec in approved_existing:
        oid=db.query(f"SELECT coalesce(to_regprocedure({lit(spec['signature'])})::oid::text,'missing');")
        if oid!='missing':
            approved_oids[int(oid)]=spec['signature']
    actual_existing=query_json(db,f"""SELECT coalesce(jsonb_agg(jsonb_build_array(p.oid,a.grantee::regrole::text,a.is_grantable)), '[]')
        FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
        CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
        WHERE n.nspname<>'postona_ai' AND a.grantee::regrole::text IN ({','.join(map(lit,contract['owners']))})
          AND a.privilege_type='EXECUTE';""")
    actual_pairs={(approved_oids.get(int(oid),f'unapproved oid {oid}'),role) for oid,role,_ in actual_existing}
    check(actual_pairs==expected_existing and not any(grantable for _,_,grantable in actual_existing),
          f'existing routine v2 grants mismatch: extra={sorted(actual_pairs-expected_existing)} missing={sorted(expected_existing-actual_pairs)}')
    if contract.get('m2g_security'):
        runner='postona_x_refresh_runner'
        flags=db.query(f"""SELECT (NOT (rolcanlogin OR rolinherit OR rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls))::text
          FROM pg_roles WHERE rolname={lit(runner)};""")
        check(flags=='true','refresh runner role flags')
        access=query_json(db,f"""SELECT coalesce(jsonb_agg(rolname),'[]') FROM pg_roles
          WHERE NOT rolsuper AND rolname NOT IN ('postona_ai_stop_owner','pg_read_all_data')
          AND (has_table_privilege(oid,'postona_ai.controls_v2','SELECT')
               OR has_any_column_privilege(oid,'postona_ai.controls_v2','SELECT'));""")
        check(not access,f'controls_v2 SELECT increased: {access}')
        for r in contract['owners']+contract['runtime_roles']+[world_owner]:
            check(db.query(f"SELECT pg_has_role({lit(r)},'pg_read_all_data','MEMBER');")=='f',f'{r}: read-all-data membership')
        direct=query_json(db,f"""SELECT coalesce(jsonb_agg(rolname),'[]') FROM pg_roles WHERE NOT rolsuper
          AND rolname NOT IN ({lit(world_owner)},{lit(runner)})
          AND has_function_privilege(oid,'postona_ai.x_refresh_begin_v2(text,uuid)','EXECUTE');""")
        check(not direct,f'unexpected refresh credential EXECUTE: {direct}')
        # Fixture LOGIN may deliberately be a runner member, but no product
        # role may inherit or SET the runner.
        for r in contract['owners']+contract['runtime_roles']:
            if r!=runner:
                check(db.query(f"SELECT pg_has_role({lit(r)},{lit(runner)},'MEMBER');")=='f',f'{r}: runner membership')
        for table in ('x_refresh_ops_v2','x_refresh_requests_v2'):
            check(db.query(f"""SELECT relrowsecurity FROM pg_class WHERE oid=to_regclass('postona_ai.{table}');""")=='t',table+' RLS')
            check(db.query(f"""SELECT count(*) FROM pg_class c CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
              WHERE c.oid=to_regclass('postona_ai.{table}') AND a.grantee<>c.relowner;""")=='0',table+' direct ACL')
    return {'ok': not errors and not unresolved, 'contract_complete': not unresolved and not errors, 'errors': errors, 'unresolved': unresolved, 'catalog': catalog}


if __name__ == '__main__':
    socket, port, logs, expectations = sys.argv[1:]
    root = Path(__file__).resolve().parent.parents[4]
    sys.path.insert(0, str(root/'tools/postona-pg17/concurrency'))
    from session import Session
    with Session(socket, port, 'postgres', Path(logs)/'m2-acl-session.log') as db:
        print(json.dumps(audit(db, Path(expectations))))
