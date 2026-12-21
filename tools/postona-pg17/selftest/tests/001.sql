SET ROLE m3_worker;
DO $$ BEGIN
    IF m3.read_value() IS DISTINCT FROM 0 THEN RAISE EXCEPTION 'read_value failed'; END IF;
    IF has_function_privilege('m3_other', 'm3.read_value()', 'EXECUTE') THEN RAISE EXCEPTION 'unexpected execute'; END IF;
END $$;
RESET ROLE;
