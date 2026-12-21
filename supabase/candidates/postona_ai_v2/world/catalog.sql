set search_path = ''; select md5(concat_ws('|',
    (select string_agg(p.oid::regprocedure::text || '=' || md5(p.prosrc) || ':' || coalesce(array_to_string(p.proacl::text[], ','), '-') || ':' || p.proowner::regrole::text
       || ':' || p.provolatile::text || p.prosecdef::text || ':' || coalesce(array_to_string(p.proconfig, ','), '-'), ' ' order by p.oid::regprocedure::text)
     from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace where n.nspname !~ '^(pg_|information_schema|t39$|t41$)'),
    (select string_agg(n.nspname || '.' || c.relname || ':' || c.relkind::text || ':' || c.relowner::regrole::text || ':' || coalesce(array_to_string(c.relacl::text[], ','), '-'),
       ' ' order by n.nspname, c.relname)
     from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace where n.nspname !~ '^(pg_|information_schema|t39$|t41$)'),
    (select string_agg(n.nspname || '.' || co.conname || '=' || pg_catalog.pg_get_constraintdef(co.oid) || ':' || co.convalidated::text, ' ' order by n.nspname, co.conname)
     from pg_catalog.pg_constraint co join pg_catalog.pg_namespace n on n.oid = co.connamespace where n.nspname !~ '^(pg_|information_schema|t39$|t41$)'),
    (select string_agg(n.nspname || ':' || n.nspowner::regrole::text || ':' || coalesce(array_to_string(n.nspacl::text[], ','), '-'), ' ' order by n.nspname)
     from pg_catalog.pg_namespace n where n.nspname !~ '^(pg_|information_schema|t39$|t41$)'),
    (select string_agg(r.rolname || ':' || r.rolcanlogin::text || r.rolinherit::text || r.rolsuper::text || r.rolbypassrls::text, ' ' order by r.rolname)
     from pg_catalog.pg_roles r where r.rolname in ('postona_resv_api', 'postona_resv_worker')),
    (select string_agg(m.roleid::regrole::text || '>' || m.member::regrole::text || ':' || m.admin_option::text || m.inherit_option::text || m.set_option::text,
       ' ' order by m.roleid::regrole::text, m.member::regrole::text)
     from pg_catalog.pg_auth_members m where m.roleid::regrole::text in ('postona_resv_api', 'postona_resv_worker')
        or m.member::regrole::text in ('postona_resv_api', 'postona_resv_worker'))));
