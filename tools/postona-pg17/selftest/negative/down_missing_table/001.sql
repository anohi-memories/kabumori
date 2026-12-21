-- Preserve one table and its schema/owner accidentally. Other teardown works.
DROP FUNCTION m3.read_value();
DROP TABLE m3.items;
REVOKE USAGE ON SCHEMA m3 FROM m3_worker, m3_other;
DROP ROLE m3_worker;
DROP ROLE m3_other;
