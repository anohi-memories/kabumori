# 基準試験 #704 G3 / f2520aa4

HEAD `f2520aa4ae75cc48f2774ec9bf11936cd3f752b3`
独立worktree `/Users/yuya/Developer/postona-baseline-run-f2520aa4`

Node v24.19.0、npm 11.17.0、Deno 2.9.6。試験は資格情報を除いた最小環境変数で実行。npmはCI/EXPO_OFFLINE/EXPO_NO_TELEMETRY、空のnpm設定を使用。Denoは専用DENO_DIRを使い依存取得後cached-onlyで実行。

| 試験 | 判定 | 合格 | 失敗 | スキップ |
|---|---|---:|---:|---:|
| npm ci | PASS | — | — | — |
| TypeScript | PASS | — | — | — |
| lint | PASS | — | — | — |
| Node | PASS | 342 | 0 | 0 |
| Deno | FAIL | 1376 | 1 | 0 |

Node取消 0、TODO 0。Deno対象 138 ファイル。全batchのrunner集計を加算し、JUnitと照合。

## 実行コマンド

### apps/social-mobile

```sh
npm ci --prefer-offline --no-audit --no-fund
npx --no-install tsc --noEmit
npm run lint -- --no-cache
node --test --test-reporter=tap tests/*.test.mjs
```

npm ciは正常終了。npm 11.17.0がunrs-resolverのpostinstallをallow-scripts未承認として警告した。追加承認なし。lintの--no-cacheは生成キャッシュを避けるため。

### Deno（リポジトリルート）

専用DENO_DIRは /private/tmp/postona-h4-baseline-20261221/deno-cache。事前に deno cache --no-config --no-check --no-lock --node-modules-dir=none （compositionでは同じ--import-map）を対象ファイルに対し実行。再現時は同じDENO_DIRを環境に指定する。
--no-configは設定の自動読込を避ける。--no-checkはruntime試験を型検査で打ち切らないため。--cached-only / --no-lock / --node-modules-dir=noneは依存取得と試験実行の分離・lock/製品差分防止。--allow-readは専用worktreeに限定、--allow-run=nodeは既存検証の子Node用、--allow-envは資格情報を除いた環境用。通常batchはネット権限なし。JUnitは専用証跡フォルダに出力。

| batch | 合格 | 失敗 | スキップ | exit |
|---|---:|---:|---:|---:|
| main | 1376 | 1 | 0 | 1 |

対象範囲はPOSTONAと関連する共有認証・AI・ブランド・投稿・Push（_shared/ai_provider・ai_gateway・ai_consumer_bridge・brand・social・postona_*、_sharedのsocial_/x_/postona_単体、postona-*／social-mobile-*／account-delete／send-push-notifications／threads-meta-callbacks／x-oauth-connect-user／x-test-post）。かぶモリ固有のnews/market/MIC等は範囲外。

<details><summary>main コマンド（138ファイル）</summary>

```sh
deno test --no-config --no-check --cached-only --no-lock --node-modules-dir=none --allow-read=/Users/yuya/Developer/postona-baseline-run-f2520aa4 --allow-run=node --allow-env --reporter=pretty --junit-path=/private/tmp/postona-h4-baseline-20261221/validated-deno/f2520aa4.main.xml \
  supabase/functions/_shared/ai_provider/anthropic_adapter_test.ts \
  supabase/functions/_shared/ai_provider/budget_test.ts \
  supabase/functions/_shared/ai_provider/cost_test.ts \
  supabase/functions/_shared/ai_provider/errors_test.ts \
  supabase/functions/_shared/ai_provider/execute_test.ts \
  supabase/functions/_shared/ai_provider/isolation_test.ts \
  supabase/functions/_shared/ai_provider/ledger_guard_test.ts \
  supabase/functions/_shared/ai_provider/openai_adapter_test.ts \
  supabase/functions/_shared/ai_provider/schema_test.ts \
  supabase/functions/_shared/ai_provider/secrets_test.ts \
  supabase/functions/_shared/ai_provider/validate_test.ts \
  supabase/functions/_shared/brand/ai_lab_brand_post_store_test.ts \
  supabase/functions/_shared/brand/ai_lab_dev_diary_context_test.ts \
  supabase/functions/_shared/brand/ai_lab_event_dedupe_test.ts \
  supabase/functions/_shared/brand/ai_lab_scheduled_brand_post_test.ts \
  supabase/functions/_shared/brand/ai_lab_topic_dedup_test.ts \
  supabase/functions/_shared/brand/ai_lab_vault_token_source_test.ts \
  supabase/functions/_shared/brand/brand_context_test.ts \
  supabase/functions/_shared/brand/brand_post_dispatch_guard_test.ts \
  supabase/functions/_shared/brand/brand_post_generator_test.ts \
  supabase/functions/_shared/brand/brand_profiles_test.ts \
  supabase/functions/_shared/brand/cross_brand_dedupe_test.ts \
  supabase/functions/_shared/brand/dispatch_gate_test.ts \
  supabase/functions/_shared/brand/kabumori_recent_fingerprints_test.ts \
  supabase/functions/_shared/brand/post_length_policy_test.ts \
  supabase/functions/_shared/brand/publish_guard_test.ts \
  supabase/functions/_shared/brand/social_mobile_content_settings_hardening_static_test.ts \
  supabase/functions/_shared/brand/social_mobile_content_settings_migration_test.ts \
  supabase/functions/_shared/brand/social_mobile_content_settings_test.ts \
  supabase/functions/_shared/brand/social_mobile_history_access_reader_migration_test.ts \
  supabase/functions/_shared/brand/social_mobile_history_access_reader_test.ts \
  supabase/functions/_shared/brand/social_mobile_phase14_static_test.ts \
  supabase/functions/_shared/brand/social_mobile_phase15_static_test.ts \
  supabase/functions/_shared/brand/token_loader_test.ts \
  supabase/functions/_shared/brand/vault_account_brand_post_entitlement_test.ts \
  supabase/functions/_shared/brand/vault_account_brand_post_test.ts \
  supabase/functions/_shared/postona_approvals/api_test.ts \
  supabase/functions/_shared/postona_reservations/api_test.ts \
  supabase/functions/_shared/postona_reservations/credential_generation_derivation_test.ts \
  supabase/functions/_shared/postona_reservations/live_adapters_test.ts \
  supabase/functions/_shared/postona_reservations/postgres_bound_delivery_store_test.ts \
  supabase/functions/_shared/postona_reservations/postgres_delivery_store_test.ts \
  supabase/functions/_shared/postona_reservations/single_post_contract_test.ts \
  supabase/functions/_shared/postona_reservations/single_post_db_test.ts \
  supabase/functions/_shared/postona_reservations/single_post_receipt_contract_test.ts \
  supabase/functions/_shared/postona_reservations/single_post_test.ts \
  supabase/functions/_shared/postona_reservations/single_post_ui_contract_test.ts \
  supabase/functions/_shared/postona_reservations/threads_api_test.ts \
  supabase/functions/_shared/postona_reservations/threads_dispatch_prepublish_test.ts \
  supabase/functions/_shared/postona_reservations/threads_dispatch_test.ts \
  supabase/functions/_shared/postona_reservations/threads_postgres_db_test.ts \
  supabase/functions/_shared/postona_reservations/threads_worker_http_test.ts \
  supabase/functions/_shared/postona_reservations/threads_worker_store_test.ts \
  supabase/functions/_shared/postona_reservations/worker_test.ts \
  supabase/functions/_shared/postona_reservations/x_bound_delivery_test.ts \
  supabase/functions/_shared/postona_reservations/x_credential_contract_test.ts \
  supabase/functions/_shared/postona_reservations/x_credential_generation_test.ts \
  supabase/functions/_shared/postona_reservations/x_publisher_test.ts \
  supabase/functions/_shared/social/provider_domain_parity_test.ts \
  supabase/functions/_shared/social/provider_domain_test.ts \
  supabase/functions/_shared/social/threads_connect_contract_test.ts \
  supabase/functions/_shared/social_ai_model_policy_test.ts \
  supabase/functions/_shared/x_oauth2_post_test.ts \
  supabase/functions/_shared/x_v2_account_refresh_test.ts \
  supabase/functions/_shared/x_v2_claim_credentials_test.ts \
  supabase/functions/_shared/x_v2_multistep_test.ts \
  supabase/functions/_shared/x_v2_one_request_provider_test.ts \
  supabase/functions/_shared/x_v2_outcome_ledger_test.ts \
  supabase/functions/account-delete/apple_outcome_test.ts \
  supabase/functions/account-delete/http_apple_test.ts \
  supabase/functions/account-delete/http_test.ts \
  supabase/functions/account-delete/lifecycle_logic_test.ts \
  supabase/functions/account-delete/wiring_test.ts \
  supabase/functions/postona-threads-reservations/http_test.ts \
  supabase/functions/postona-x-approvals/http_test.ts \
  supabase/functions/postona-x-reservation-worker/http_test.ts \
  supabase/functions/postona-x-reservations/http_test.ts \
  supabase/functions/postona-x-single-post/http_test.ts \
  supabase/functions/send-push-notifications/push_queue_claim_contract_test.ts \
  supabase/functions/send-push-notifications/push_send_logic_test.ts \
  supabase/functions/social-mobile-account-delete/apple_revoke_test.ts \
  supabase/functions/social-mobile-account-delete/delete_logic_test.ts \
  supabase/functions/social-mobile-account-delete/http_test.ts \
  supabase/functions/social-mobile-account-delete/x_service_end_contract_test.ts \
  supabase/functions/social-mobile-brand-dry-run/logic_test.ts \
  supabase/functions/social-mobile-consult/logic_test.ts \
  supabase/functions/social-mobile-history-learning/live_dependencies_test.ts \
  supabase/functions/social-mobile-history-learning/logic_test.ts \
  supabase/functions/social-mobile-publish-setting/http_test.ts \
  supabase/functions/social-mobile-publish-setting/logic_test.ts \
  supabase/functions/social-mobile-publish-setting/migration_test.ts \
  supabase/functions/x-oauth-connect-user/mobile_oauth_onboarding_test.ts \
  supabase/functions/x-oauth-connect-user/mobile_oauth_reconnect_test.ts \
  supabase/functions/x-oauth-connect-user/oauth_logic_test.ts \
  supabase/functions/x-test-post/account_bound_queue_migration_test.ts \
  supabase/functions/x-test-post/account_refresh_core_migration_test.ts \
  supabase/functions/x-test-post/account_refresh_migration_test.ts \
  supabase/functions/x-test-post/account_refresh_rollout_migration_test.ts \
  supabase/functions/x-test-post/admin_auth_logic_test.ts \
  supabase/functions/x-test-post/atomic_completion_migration_test.ts \
  supabase/functions/x-test-post/claim_bound_credential_reader_migration_test.ts \
  supabase/functions/x-test-post/claim_domain_partition_migration_test.ts \
  supabase/functions/x-test-post/close_report_data_logic_test.ts \
  supabase/functions/x-test-post/close_report_logic_test.ts \
  supabase/functions/x-test-post/dispatch_resume_migration_test.ts \
  supabase/functions/x-test-post/fixed_hashtags_logic_test.ts \
  supabase/functions/x-test-post/interaction_quality_logic_test.ts \
  supabase/functions/x-test-post/morning_candidate_logic_test.ts \
  supabase/functions/x-test-post/morning_greeting_dispatch_test.ts \
  supabase/functions/x-test-post/morning_greeting_image_logic_test.ts \
  supabase/functions/x-test-post/morning_greeting_logic_test.ts \
  supabase/functions/x-test-post/morning_greeting_payload_logic_test.ts \
  supabase/functions/x-test-post/morning_greeting_publish_logic_test.ts \
  supabase/functions/x-test-post/morning_greeting_scene_logic_test.ts \
  supabase/functions/x-test-post/morning_greeting_schedule_test.ts \
  supabase/functions/x-test-post/morning_lane_response_logic_test.ts \
  supabase/functions/x-test-post/morning_report_logic_test.ts \
  supabase/functions/x-test-post/morning_report_retry_logic_test.ts \
  supabase/functions/x-test-post/morning_report_voice_rewrite_wiring_test.ts \
  supabase/functions/x-test-post/multibrand_uniqueness_migration_test.ts \
  supabase/functions/x-test-post/multistep_completion_migration_test.ts \
  supabase/functions/x-test-post/publish_claim_logic_test.ts \
  supabase/functions/x-test-post/report_material_logic_test.ts \
  supabase/functions/x-test-post/report_voice_rewrite_logic_test.ts \
  supabase/functions/x-test-post/shared_market_report_consumer_test.ts \
  supabase/functions/x-test-post/tip_voice_logic_test.ts \
  supabase/functions/x-test-post/us_premarket_logic_test.ts \
  supabase/functions/x-test-post/us_session_date_logic_test.ts \
  supabase/functions/x-test-post/useful_tip_generation_logic_test.ts \
  supabase/functions/x-test-post/useful_tip_output_test.ts \
  supabase/functions/x-test-post/v2_dispatch_ledger_rpc_test.ts \
  supabase/functions/x-test-post/v2_dispatcher_test.ts \
  supabase/functions/x-test-post/vault_account_auth_test.ts \
  supabase/functions/x-test-post/vault_account_brand_post_routing_test.ts \
  supabase/functions/x-test-post/voice_evaluation_instructions_test.ts \
  supabase/functions/x-test-post/voice_evaluation_logic_test.ts \
  supabase/functions/x-test-post/voice_retry_logic_test.ts \
  supabase/functions/x-test-post/yume_reference_logic_test.ts
```

</details>

## 失敗した試験（最終実行）

### Node

- なし

### Deno

- `supabase/functions/_shared/brand/ai_lab_event_dedupe_test.ts` — (22) cross-brand fingerprint block still stops before X and releases the claim
  - assertion: Missing expected rejection（全HEAD共通）。

## 途中の実行条件と再実行

初回cached-onlyでは未取得依存があり、対象を分割して実行。公式配布元からDeno cacheを行い全ファイルを再実行した。次の一括試験では作業ディレクトリ・個別import map・ループバック権限が必要なテストがあったため、条件を補って最終測定。
途中の一括runnerは 1373 PASS / 3 FAIL。以下は条件調整前の失敗名（最終集計に重複加算しない）。

- (22) cross-brand fingerprint block still stops before X and releases the claim => ./_shared/brand/ai_lab_event_dedupe_test.ts:409:1
- first-user RPC uses an explicit membership primary-key conflict target => ./x-oauth-connect-user/mobile_oauth_onboarding_test.ts:102:6
- ./x-oauth-connect-user/mobile_oauth_reconnect_test.ts (uncaught error)

## NOT_RUN

- DB/PG17、実OAuth/SNS、有料API、実機／E2E local_stack、migration適用は対象外または禁止。
- Deno型検査はruntime試験のため未実施。
- 製品コード変更0。終了時のgit status --porcelainで変更なし（ignoredのnpm生成物を除く）。

生のrunnerログ・JUnit `/private/tmp/postona-h4-baseline-20261221`（ローカル証跡）。
