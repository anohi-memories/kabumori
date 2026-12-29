-- Roll the server back together with SQL 24. The standalone withdrawal never changed.
BEGIN;
SET LOCAL search_path = '';
SET LOCAL lock_timeout = '3s';
DROP FUNCTION public.cleanup_threads_provider_footprint(uuid,uuid,uuid,uuid,uuid),
  public.postona_ai_service_end_erase(uuid,uuid,uuid,uuid,uuid),
  public.withdraw_owned_kabumori_service(uuid,uuid,uuid);
DROP FUNCTION postona_ai.lock_cleanup_owner_v2(uuid,uuid,uuid,uuid,uuid,text);
GRANT EXECUTE ON FUNCTION public.cleanup_threads_provider_footprint(uuid), public.postona_ai_service_end_erase(uuid) TO service_role;
COMMIT;
