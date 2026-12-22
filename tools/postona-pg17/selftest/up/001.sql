-- Synthetic two-table contract. Separate DDL and runtime identities.
CREATE ROLE m3_owner NOLOGIN;
CREATE ROLE m3_worker LOGIN NOINHERIT;
CREATE ROLE m3_other LOGIN NOINHERIT;
CREATE SCHEMA m3 AUTHORIZATION m3_owner;
CREATE TABLE m3.items (id integer PRIMARY KEY, value integer NOT NULL);
CREATE TABLE m3.receipts (id integer PRIMARY KEY);
ALTER TABLE m3.items OWNER TO m3_owner;
ALTER TABLE m3.receipts OWNER TO m3_owner;
INSERT INTO m3.items VALUES (1, 0);
CREATE FUNCTION m3.read_value() RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT value FROM m3.items WHERE id=1
$$;
ALTER FUNCTION m3.read_value() OWNER TO m3_owner;
REVOKE ALL ON FUNCTION m3.read_value() FROM PUBLIC;
GRANT USAGE ON SCHEMA m3 TO m3_worker, m3_other;
GRANT SELECT, UPDATE ON m3.items TO m3_worker, m3_other;
GRANT EXECUTE ON FUNCTION m3.read_value() TO m3_worker;
