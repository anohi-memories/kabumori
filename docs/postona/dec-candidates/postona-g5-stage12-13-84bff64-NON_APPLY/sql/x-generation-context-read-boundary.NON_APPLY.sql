-- Review-only closed G5 entry. This file is outside the B stage manifest.
-- The only argument is the G5 pre-claim schedule key from G3 13.
-- No adopted schedule binding, lock evidence, or committed result reader is available.
BEGIN ISOLATION LEVEL READ COMMITTED;

DO $hold$
BEGIN
  RAISE EXCEPTION 'POSTONA_X_GENERATION_CONTEXT_BOUNDARY_NON_APPLY' USING ERRCODE = '42501';
END;
$hold$;

CREATE FUNCTION private.postona_x_generation_context_lock_v1(p_schedule_binding_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $closed$
BEGIN
  RAISE EXCEPTION 'POSTONA_X_GENERATION_CONTEXT_BINDING_OR_READBACK_UNADOPTED' USING ERRCODE = '42501';
END;
$closed$;

ROLLBACK;
