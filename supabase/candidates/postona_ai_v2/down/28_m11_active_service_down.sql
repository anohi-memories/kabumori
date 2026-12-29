-- 28. Permanent service check for AI settings, enable and resume. Does not depend on 25..27.
-- The common-account lock precedes the fresh active-instance lookup. Keep stop/off available.
BEGIN;
SET LOCAL search_path = '';
SET LOCAL lock_timeout = '3s';
-- Verify every pinned body before changing any object.
DO $pin$
DECLARE item record;
BEGIN
  IF (SELECT rolsuper FROM pg_roles WHERE rolname=current_user) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'M11_OWNER_REQUIRED';
  END IF;
  FOR item IN SELECT * FROM (VALUES
    ('postona_ai.stop_v2(text,text,boolean)','postona_ai_stop_owner','2d727656ffb074dea8754e08555ef29d9c15aa00bd784f1b5952fee00ad140ce'),
    ('postona_ai.update_settings_v2(text,text,jsonb,bigint)','postona_ai_g5_owner','16040775bc270d0304fa3ddf4a86cb6d08b1f734074ed2dc32ce356e3fc8ff20'),
    ('postona_ai.set_enabled_v2(text,text,boolean)','postona_ai_g5_owner','6df35dd4881ac684f47a9e051aa1413f5ba969e862c30dc3d825a4d26012caf4'),
    ('postona_ai.service_instance_v2(uuid)',current_user::text,'3dc784505998ad91b6067fea3b3a50ddea49aba2c9d1396e77625fcca8d9f6f8')
  ) AS pinned(signature,owner_name,digest) LOOP
    IF NOT EXISTS (SELECT FROM pg_proc WHERE oid=to_regprocedure(item.signature)
        AND proowner=item.owner_name::regrole AND prosecdef
        AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')=item.digest) THEN
      RAISE EXCEPTION 'M11_DEFINITION_MISMATCH: %',item.signature;
    END IF;
  END LOOP;
  IF has_function_privilege('postona_ai_stop_owner','postona_ai.service_instance_v2(uuid)','EXECUTE') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'M11_INSTANCE_GRANTS_CHANGED';
  END IF;
END;
$pin$;

GRANT postona_ai_g5_owner, postona_ai_stop_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
GRANT CREATE ON SCHEMA postona_ai TO postona_ai_g5_owner, postona_ai_stop_owner;

SET LOCAL ROLE postona_ai_g5_owner;
-- postona_ai.update_settings_v2(text,text,jsonb,bigint): retain the existing owner, signature, function configuration and ACL.
DO $edit$
BEGIN
  EXECUTE replace(pg_get_functiondef('postona_ai.update_settings_v2(text,text,jsonb,bigint)'::regprocedure),
    $from$  IF postona_ai.service_instance_v2(v_user) IS NULL THEN
    RETURN jsonb_build_object('code','SERVICE_NOT_ACTIVE');
  END IF;
  PERFORM postona_ai.initialize_controls_v2(v_user,p_brand);$from$,
    $to$  PERFORM postona_ai.initialize_controls_v2(v_user,p_brand);$to$);
  IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc
        WHERE oid='postona_ai.update_settings_v2(text,text,jsonb,bigint)'::regprocedure) IS DISTINCT FROM '7e74fd2e1856b7f772e73644af523c5ea549282afc77979f43312106b80bff80' THEN
    RAISE EXCEPTION 'M11_POSTCONDITION_FAILED';
  END IF;
END;
$edit$;

-- postona_ai.set_enabled_v2(text,text,boolean): retain the existing owner, signature, function configuration and ACL.
DO $edit$
BEGIN
  EXECUTE replace(pg_get_functiondef('postona_ai.set_enabled_v2(text,text,boolean)'::regprocedure),
    $from$  IF p_enabled AND postona_ai.service_instance_v2(v_user) IS NULL THEN
    RETURN jsonb_build_object('code','SERVICE_NOT_ACTIVE');
  END IF;
  PERFORM postona_ai.initialize_controls_v2(v_user,p_brand);$from$,
    $to$  PERFORM postona_ai.initialize_controls_v2(v_user,p_brand);$to$);
  IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc
        WHERE oid='postona_ai.set_enabled_v2(text,text,boolean)'::regprocedure) IS DISTINCT FROM '581489d2e4718f23705a30a6eabc03216ff87934363afeb251620d3531f1949d' THEN
    RAISE EXCEPTION 'M11_POSTCONDITION_FAILED';
  END IF;
END;
$edit$;

RESET ROLE;
SET LOCAL ROLE postona_ai_stop_owner;
-- postona_ai.stop_v2(text,text,boolean): retain the existing owner, signature, function configuration and ACL.
DO $edit$
BEGIN
  EXECUTE replace(pg_get_functiondef('postona_ai.stop_v2(text,text,boolean)'::regprocedure),
    $from$  IF NOT p_stopped AND postona_ai.service_instance_v2(v_user) IS NULL THEN
    RETURN jsonb_build_object('code','SERVICE_NOT_ACTIVE');
  END IF;
  PERFORM postona_ai.initialize_controls_v2(v_user,p_brand);$from$,
    $to$  PERFORM postona_ai.initialize_controls_v2(v_user,p_brand);$to$);
  IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc
        WHERE oid='postona_ai.stop_v2(text,text,boolean)'::regprocedure) IS DISTINCT FROM 'e293f4d7f358b457ca0ba2ce55afea7206db746db867ea6d873d4b9c00fba14f' THEN
    RAISE EXCEPTION 'M11_POSTCONDITION_FAILED';
  END IF;
END;
$edit$;

RESET ROLE;
REVOKE EXECUTE ON FUNCTION postona_ai.service_instance_v2(uuid) FROM postona_ai_stop_owner;
REVOKE CREATE ON SCHEMA postona_ai FROM postona_ai_g5_owner, postona_ai_stop_owner;
REVOKE postona_ai_g5_owner, postona_ai_stop_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
COMMIT;
