-- PostgreSQL schema candidate only. No writer, role, receipt, send, or migration registration.
BEGIN;
DO $guard$ BEGIN
  RAISE EXCEPTION 'POSTONA_PERSONAL_DAILY_WEEK_LEDGER_NON_APPLY';
END $guard$;

-- The stable key is the existing G3 week scope without its week. Owner is
-- bound to the scope; reconnects, replacements of internal X IDs and new
-- consents cannot create parallel budgets for the same external X identity.
CREATE TABLE postona_x_resv.ai_personal_daily_scope_v1 (
  workspace_id text NOT NULL CHECK (workspace_id <> ''),
  provider text NOT NULL CHECK (provider = 'x'),
  platform_user_id text NOT NULL CHECK (platform_user_id <> ''),
  owner_user_id uuid NOT NULL,
  cutover_week date NOT NULL CHECK (
    pg_catalog.isfinite(cutover_week) AND EXTRACT(ISODOW FROM cutover_week) = 1
  ),
  lane text NOT NULL CHECK (lane IN ('legacy', 'closed', 'daily')),
  fence_epoch bigint NOT NULL CHECK (fence_epoch > 0),
  legacy_barrier_sha256 text CHECK (legacy_barrier_sha256 ~ '^[0-9a-f]{64}$'),
  PRIMARY KEY (workspace_id, provider, platform_user_id),
  UNIQUE (workspace_id, provider, platform_user_id, owner_user_id, cutover_week),
  CHECK (lane <> 'daily' OR legacy_barrier_sha256 IS NOT NULL)
);

-- The inventory status records a trusted post-barrier observation in the
-- future contract. A digest column only stores provenance; no issuer is bound.
-- Proven legacy allocation still consumes one unit even when the old save or
-- send is uncertain. Unknown allocation leaves usage NULL and the week closed.
CREATE TABLE postona_x_resv.ai_personal_daily_budget_v1 (
  workspace_id text NOT NULL,
  provider text NOT NULL,
  platform_user_id text NOT NULL,
  owner_user_id uuid NOT NULL,
  cutover_week date NOT NULL,
  week_from date NOT NULL CHECK (
    pg_catalog.isfinite(week_from) AND EXTRACT(ISODOW FROM week_from) = 1
  ),
  legacy_state text NOT NULL CHECK (legacy_state IN (
    'unverified', 'absent', 'refused_no_debit', 'allocated_pending',
    'allocated_confirmed', 'allocated_send_unknown'
  )),
  legacy_run_id uuid UNIQUE,
  legacy_inventory_sha256 text CHECK (legacy_inventory_sha256 ~ '^[0-9a-f]{64}$'),
  legacy_debit smallint GENERATED ALWAYS AS (
    CASE
      WHEN legacy_state = 'unverified' THEN NULL
      WHEN legacy_state IN ('absent', 'refused_no_debit') THEN 0
      ELSE 1
    END
  ) STORED,
  consented_weekly_limit integer,
  approved_weekly_limit integer,
  admitted_epoch bigint,
  PRIMARY KEY (workspace_id, provider, platform_user_id, week_from),
  FOREIGN KEY (workspace_id, provider, platform_user_id, owner_user_id, cutover_week)
    REFERENCES postona_x_resv.ai_personal_daily_scope_v1
      (workspace_id, provider, platform_user_id, owner_user_id, cutover_week)
    ON DELETE RESTRICT,
  UNIQUE (workspace_id, provider, platform_user_id, week_from,
          owner_user_id, approved_weekly_limit, admitted_epoch),
  CHECK (legacy_state = 'unverified' OR legacy_inventory_sha256 IS NOT NULL),
  CHECK (legacy_state NOT IN (
    'allocated_pending', 'allocated_confirmed', 'allocated_send_unknown'
  ) OR legacy_run_id IS NOT NULL),
  CHECK (legacy_state <> 'absent' OR legacy_run_id IS NULL),
  CHECK (
    (admitted_epoch IS NULL AND approved_weekly_limit IS NULL
      AND consented_weekly_limit IS NULL)
    OR (
      admitted_epoch IS NOT NULL AND admitted_epoch > 0
      AND consented_weekly_limit IS NOT NULL AND consented_weekly_limit > 0
      AND approved_weekly_limit IS NOT NULL
      AND approved_weekly_limit = consented_weekly_limit
      AND week_from > cutover_week AND legacy_state = 'absent'
    )
  )
);

-- A committed occurrence run is a debit from its week. The bounded unique
-- ordinal caps the count even across different dates or simultaneous inserts.
-- The occurrence and canonical UTC instant are independent unique keys.
-- The day labels the JST window; it does not identify an occurrence.
-- The unbound owner admission must read verified entitlement and consent for
-- the authorization and reconcile occupied reservations and pending daily claims while
-- serializing the existing G3 account spacing check before allocation.
-- The weekly ordinal preserves the user's approved frequency only. X plan
-- usage is separate by verified owner, JST start day and final-body class,
-- committed with the unique start attempt. The formal writer is unbound.
-- CHECKs/keys do not grant this authority or prove the spacing lock.
CREATE TABLE postona_x_resv.ai_personal_daily_runs_v1 (
  run_id uuid PRIMARY KEY,
  occurrence_id uuid NOT NULL UNIQUE,
  workspace_id text NOT NULL,
  provider text NOT NULL,
  platform_user_id text NOT NULL,
  owner_user_id uuid NOT NULL,
  week_from date NOT NULL,
  jst_day date NOT NULL,
  scheduled_at timestamptz NOT NULL CHECK (pg_catalog.isfinite(scheduled_at)),
  social_account_id text NOT NULL CHECK (social_account_id <> ''),
  credential_generation text NOT NULL CHECK (credential_generation ~ '^[0-9a-f]{64}$'),
  consent_id uuid NOT NULL,
  approved_weekly_limit integer NOT NULL,
  admitted_epoch bigint NOT NULL,
  budget_slot integer NOT NULL CHECK (budget_slot BETWEEN 1 AND approved_weekly_limit),
  save_state text NOT NULL CHECK (save_state IN ('claimed', 'save_unknown', 'saved')),
  intent_sha256 text CHECK (intent_sha256 ~ '^[0-9a-f]{64}$'),
  reservation_id uuid UNIQUE,
  FOREIGN KEY (workspace_id, provider, platform_user_id, week_from,
               owner_user_id, approved_weekly_limit, admitted_epoch)
    REFERENCES postona_x_resv.ai_personal_daily_budget_v1
      (workspace_id, provider, platform_user_id, week_from,
       owner_user_id, approved_weekly_limit, admitted_epoch)
    ON DELETE RESTRICT,
  UNIQUE (workspace_id, provider, platform_user_id, week_from, budget_slot),
  UNIQUE (workspace_id, provider, platform_user_id, week_from, scheduled_at),
  CHECK (pg_catalog.date_trunc('milliseconds', scheduled_at) = scheduled_at),
  CHECK (jst_day = (scheduled_at AT TIME ZONE 'Asia/Tokyo')::date),
  CHECK (jst_day >= week_from AND jst_day < week_from + 7),
  CHECK (run_id <> occurrence_id),
  CHECK ((save_state = 'saved') = (reservation_id IS NOT NULL)),
  CHECK (reservation_id IS NULL OR (
    reservation_id <> run_id AND reservation_id <> occurrence_id AND intent_sha256 IS NOT NULL
  ))
);

ALTER TABLE postona_x_resv.ai_personal_daily_scope_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE postona_x_resv.ai_personal_daily_scope_v1 FORCE ROW LEVEL SECURITY;
ALTER TABLE postona_x_resv.ai_personal_daily_budget_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE postona_x_resv.ai_personal_daily_budget_v1 FORCE ROW LEVEL SECURITY;
ALTER TABLE postona_x_resv.ai_personal_daily_runs_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE postona_x_resv.ai_personal_daily_runs_v1 FORCE ROW LEVEL SECURITY;
REVOKE ALL ON postona_x_resv.ai_personal_daily_scope_v1,
  postona_x_resv.ai_personal_daily_budget_v1, postona_x_resv.ai_personal_daily_runs_v1
  FROM PUBLIC, anon, authenticated, service_role, authenticator,
       postona_resv_api, postona_resv_worker, postona_common_stop_broker;

-- Extras from default ACLs also block installation into a review database.
-- The eventual eligible owner and effective membership graph remain unbound.
DO $acl$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_class AS c
    CROSS JOIN LATERAL pg_catalog.aclexplode(
      COALESCE(c.relacl, pg_catalog.acldefault('r', c.relowner))
    ) AS a
    WHERE c.oid IN (
      'postona_x_resv.ai_personal_daily_scope_v1'::pg_catalog.regclass,
      'postona_x_resv.ai_personal_daily_budget_v1'::pg_catalog.regclass,
      'postona_x_resv.ai_personal_daily_runs_v1'::pg_catalog.regclass
    )
      AND a.grantee <> c.relowner
  ) THEN
    RAISE EXCEPTION 'POSTONA_PERSONAL_DAILY_WEEK_LEDGER_ACL_UNVERIFIED';
  END IF;
END $acl$;

-- Usage is legacy_debit plus the count of scope/week run rows. If the base
-- debit is NULL, neither absence nor available capacity has been proven.
-- Adoption requires the fixed legacy inventory and quiescence contract before
-- any daily epoch can be published. Lock and compare the live scope fence and
-- week row after the adopted G5/G4 authority prefix in each new issue/start.
-- A retained budget epoch is historical provenance, not a live permission.
-- No G3 receipt is issued here. Existing receipt joins/FKs still use ai_auto_runs.
-- Run and reservation identity markers have no FK to old runs or reservations.
-- The new tables have no purge path. Reversal would require a closed scope and
-- verified empty new ledger, then dependencies removed in runs/budget/scope order.
ROLLBACK;
