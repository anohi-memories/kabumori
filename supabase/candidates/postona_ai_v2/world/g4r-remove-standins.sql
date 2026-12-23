-- Replace only the empty synthetic refresh tables with original migrations.
DROP TABLE public.x_account_refresh_state_v2;
DROP TABLE public.x_account_refresh_rollout;
ALTER TABLE public.publish_claims ADD UNIQUE (brand_id, post_type, date_jst);
