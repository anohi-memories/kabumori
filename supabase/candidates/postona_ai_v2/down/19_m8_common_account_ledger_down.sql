BEGIN;
SET LOCAL search_path = '';
SET LOCAL lock_timeout = '3s';
DROP FUNCTION public.common_account_ai_ledger_erase(uuid,uuid,uuid);
DROP FUNCTION public.common_account_ai_ledger_remaining(uuid);
COMMIT;
