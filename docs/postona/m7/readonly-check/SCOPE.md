# 読取申請範囲　第9候補下書き

**未承認・本番 NO_GO**　環境＿＿　実行者＿＿　日時・時間帯＿＿　対象段とファイル＿＿　非公開の保存場所と保管期限＿＿　承認者2名＿＿

申請したファイルだけを独立の読取専用トランザクションで実行します。処理上限5秒・ロック待ち1秒、最後に取消し。結果とエラーは非公開で、結果を一つずつ `check-output` に通し、人が共有範囲を照合します。内部照合に使う番号も共有しません。表・権限・型・行制限で必要な確認ができなければ停止します。

## 定義と待ち

| ファイル | 表・列と目的 | 出力 |
|---|---|---|
| stage1-catalog.sql | `supabase_migrations.schema_migrations.version` の14桁だけ。下記10表は全列の定義、既定値、制約、索引、トリガー、ポリシー、権限、連動シーケンスの設定。行と連番の現在値は読まない | 履歴番号と構造。旧形式には所有役・権限名や式の文字列を含む。URLでも停止。原本の共有不可 |
| 同上 | 追加の定義確認は存在・型・所有区分・権限・行保護・定義の照合だけ。認証、保管、定時実行もこの段では定義だけ | 有無・照合印・定義の短い印。関数、拡張、役の条件はSQLの固定リスト |
| stage1-candidate8.sql | PG17の関数42条件、保守役と関連する権限付与、受付の完了列の有無と型、予約・実行・受付の所有、列、実行権、更新権、行保護、役の属性。関数の本文はDB内でSHA256照合 | 固定条件の有無と一致の真偽のみ。関数は実行しない |
| stage1-shared-waits.sql | 同じDBの `pg_locks(database,relation,pid,granted,mode,waitstart)` と `pg_stat_activity(datid,pid,xact_start,query_start,state)`。対象は下記20表の表ロック。自分を除外。統計の閲覧権が必要 | 表数、保有・待ちの件数、最長秒数、長時間の件数。SQL本文・接続元・人・処理番号を出さない |

**publicの構造10表**　`brands`、`brand_settings`、`social_accounts`、`social_account_oauth_states`、`daily_content_plans`、`published_content_fingerprints`、`scheduled_posts`、`posting_windows`、`publish_claims`、`post_execution_logs`

**追加の定義確認**　`auth.users`、`auth.identities`、`auth.sessions`、`storage.objects`、`storage.buckets`、`vault.secrets`、`vault.decrypted_secrets`、`cron.job`、`supabase_migrations.schema_migrations`、`public.brand_memberships`、`public.profiles`、`public.common_accounts`、`public.service_entitlements`、`public.x_account_refresh_state_v2`、`public.x_account_refresh_rollout`、`public.social_mobile_account_deletions`、`private.account_lifecycle_operations`、`private.account_lifecycle_release_gates`、`postona_x_resv.reservations`、`postona_threads_resv.reservations`、`postona_ai.generation_claims_v2`、`postona_ai.threads_refresh_ops_v2`、`postona_ai.unconfirmed_posts_v2`、`postona_x_resv.single_post_bindings`、`postona_ai.x_daily_quota_v2`、`ai_ledger.billing_observations`、`ai_ledger.budget_buckets`、`ai_ledger.reservations`、`ai_ledger.budget_policies`、`ai_ledger.usage_events`、`ai_calls.consumer_calls`

**共有待ちの対象**　`public.common_accounts`、`public.service_entitlements`、`public.admin_users`、`public.profiles`、`public.brand_memberships`、`public.brands`、`public.social_accounts`、`public.social_account_oauth_states`、`public.social_account_manual_publish_permissions`、`public.social_mobile_account_deletions`、`private.account_lifecycle_operations`、`private.account_lifecycle_release_gates`、`ai_ledger.reservations`、`ai_ledger.billing_observations`、`ai_ledger.usage_events`、`ai_ledger.budget_policies`、`ai_ledger.budget_buckets`、`postona_x_resv.reservations`、`postona_threads_resv.reservations`、`postona_ai.runs_v2`

共通して `pg_catalog` に登録された表・名前空間・役と所属・列・型・継承・既定値・権限・制約・索引・依存・トリガー・ポリシー・関数・言語・拡張・DB・サーバー版の情報を照合します。パスワード、接続文字列、定時実行の本文、保管庫の行は対象外です。

利用権の移行予定人数は基礎表から見積もります。移行処理を実行せず、計画ビューも取得しません。利用前に担当者が設計原本と現行定義の一致を別途確認します。

## 必要な集計だけを申請

`stage2-counts/` の一覧です。本人や依頼を区別する列はDB内での突き合わせ・集計だけに使います。

| ファイル | 対象表と列 |
|---|---|
| `ai_ledger-billing_observations.sql` | `ai_ledger.billing_observations` — note |
| `ai_ledger-budget_policies.sql` | `ai_ledger.budget_policies` — policy_key, scope_provider, scope_application, scope_feature, scope_logical_role, scope_subject_kind, scope_model, period, per_user, per_brand, enabled, scope_brand_id, scope_user_id, max_estimated_usd, max_calls, max_usd_per_call, note |
| `ai_ledger-reservations.sql` | `ai_ledger.reservations` — request_id, application, feature, logical_role, status |
| `ai_ledger-retention-start.sql` | `ai_ledger.reservations` — id, request_id, billing_month, finalized_at<br>`ai_ledger.usage_events` — reservation_id, created_at |
| `cron-job.sql` | `cron.job` — jobname, active |
| `postona_ai-queue-binding.sql` | `postona_x_resv.reservations` — id, user_id, ai_run_id<br>`postona_threads_resv.reservations` — id, user_id, ai_run_id<br>`postona_ai.runs_v2` — id, user_id, reservation_id, provider |
| `postona_ai-threads_refresh_ops_v2.sql` | `postona_ai.threads_refresh_ops_v2` — outcome, lease_expires_at |
| `postona_meta-receipts.sql` | `postona_meta.receipts` — action, state |
| `postona_meta-retention.sql` | `postona_meta.receipts` — action, state, recorded_at, completed_at |
| `postona_x_resv-reservations.sql` | `postona_x_resv.reservations` — status |
| `private-account_lifecycle_operations.sql` | `private.account_lifecycle_operations` — status, owner_lease_expires_at |
| `private-account_lifecycle_release_gates.sql` | `private.account_lifecycle_release_gates` — gate, state |
| `public-post_execution_logs.sql` | `public.post_execution_logs` — brand_id |
| `public-posting_windows.sql` | `public.posting_windows` — brand_id |
| `public-publish_claims.sql` | `public.publish_claims` — brand_id |
| `public-scheduled_posts.sql` | `public.scheduled_posts` — brand_id, status |
| `public-service_entitlements.sql` | `public.service_entitlements` — service_key, status, source |
| `public-social_accounts.sql` | `public.social_accounts` — platform, connection_status, platform_user_id |
| `public-social_mobile_account_deletions.sql` | `public.social_mobile_account_deletions` — lease_expires_at |
| `public-x_account_refresh_state_v2.sql` | `public.x_account_refresh_state_v2` — status |
| `public-x_backfill_estimate.sql` | `auth.users` — id<br>`public.brand_memberships` — user_id, brand_id, role<br>`public.brands` — id, code_profile_key<br>`public.common_accounts` — user_id, status<br>`public.admin_users` — user_id<br>`public.service_entitlements` — user_id, service_key |

- 移行見込は本人番号の列の承認が必要です。メール・認証状態・資格列は対象外です。予約の照合には両方の予約表とAI実行表の承認が必要です。
- 受付の処理区分と状態、利用権の状態・経路、共通台帳の月・件数・期限目安だけを集計します。説明欄・定時実行名は条件照合だけです。
- 件数だけで本人を特定できません。想定外の文字・番号・列や検査停止があれば、値を出さず段と理由だけを連絡します。権限追加・移行・データ変更・公開は申請外です。

SQL 27の完了時刻と受付時刻は、DB内で90日を過ぎたかどうかの比較だけに使います。受付内容、各行の時刻・照会番号・ハッシュを出力しません。
