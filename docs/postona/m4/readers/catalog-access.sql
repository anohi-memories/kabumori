SELECT jsonb_build_object(
 'relations',(SELECT jsonb_agg(jsonb_build_array(n.nspname,c.relname,c.relowner::regrole::text,c.relacl,c.relrowsecurity,c.relforcerowsecurity)
    ORDER BY n.nspname,c.relname) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname IN ('postona_ai','postona_x_resv','postona_threads_resv','public','private','postona_g4_credential')
      AND c.relkind IN ('r','p','v','m','S','f')),
 'columns',(SELECT jsonb_agg(jsonb_build_array(n.nspname,c.relname,a.attname,a.attacl)
    ORDER BY n.nspname,c.relname,a.attname) FROM pg_attribute a
    JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname IN ('postona_ai','postona_x_resv','postona_threads_resv','public','private','postona_g4_credential')
      AND a.attacl IS NOT NULL),
 'functions',(SELECT jsonb_agg(jsonb_build_array(n.nspname,p.proname,oidvectortypes(p.proargtypes),p.proowner::regrole::text,
    p.proacl,p.prosecdef,p.provolatile,p.proconfig,md5(p.prosrc)) ORDER BY n.nspname,p.proname,oidvectortypes(p.proargtypes))
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname IN ('postona_ai','postona_x_resv','postona_threads_resv','public','private','postona_g4_credential')
      AND NOT (n.nspname='postona_ai' AND (left(p.proname::text,4)='m4b_' OR p.proname IN ('ai_overview_v2','ai_posts_v2')))),
 'schemas',(SELECT jsonb_agg(jsonb_build_array(nspname,nspowner::regrole::text,nspacl) ORDER BY nspname)
    FROM pg_namespace WHERE nspname IN ('postona_ai','postona_x_resv','postona_threads_resv','public','private','postona_g4_credential')),
 'memberships',(SELECT jsonb_agg(jsonb_build_array(roleid::regrole::text,member::regrole::text,grantor::regrole::text,
    admin_option,inherit_option,set_option) ORDER BY roleid::regrole::text,member::regrole::text,grantor::regrole::text)
    FROM pg_auth_members));
