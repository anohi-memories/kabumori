# POSTONA M7 本番導入前インベントリ（設計42 §4）

調査日 2026-12-23 JST。**PRODUCTION_NO_GO。ソースの読み取り調査のみ。**
本番・共有DBへの接続、SQLの実行、migration適用、secretの値、実OAuth・SNS・AI/API、Cron設定変更、push/merge/deployは行っていない。

## 1. 照合範囲と判定

| 対象 | 固定した参照 |
| --- | --- |
| 正本指示 | [Issue #331 / TASK 11](https://github.com/anohi-memories/kabumori/issues/331#issuecomment-7986680569) |
| GitHub main（API read-back とローカル Git object一致） | `6ddb725c47fda021e2648b265d787a9dcd24eeae` |
| H4 URL先行候補 | `86138c578eba8517380a8fbfaf84352ebdc5e7c4` |
| H2 M5 maintenance受入候補（Git object参照のみ） | `24a20928e64f639c5426e293ed5d0beb8e0a3157`、[REPORT](https://github.com/anohi-memories/kabumori/issues/329#issuecomment-7986407424) |
| H2 M6 | [新TASK](https://github.com/anohi-memories/kabumori/issues/329#issuecomment-7986676018) の設計段階。15・Threads延長の完成を仮定しない |
| テスト世界 | `supabase/candidates/postona_ai_v2/world/W-G4R.tsv` の全72ファイル。pinのGit blob／inlineのH4 blobについてSHA256全件一致 |

mainの `supabase/migrations/` 117ファイルとW-G4R72段を照合した。**16段は同一内容のmain migration。7段はmainにもH4のファイル一覧にもないG5のpinされたmigration。36段は候補SQL。13段はfixture/テスト整形。** H4 HEADにファイルが存在する64段はすべてpinと同一、残り8段（G5 7本、テストfixture1本）はpinのオブジェクトだけで参照可能。

分類は以下のとおり。

- **M** = 現在のmainのmigrationに定義あり（本番適用済みという意味ではない）。
- **C** = PR側/固定pin/候補ソースに定義あり。現mainのmigrationではない。
- **T** = 試験用fixture・代用・テスト前処理。実際の前提を別の正規DDL・管理機能で満たす必要がある。
- **GAP** = 対象のmainとH4側の製品migration/候補の静的探索に、作成する正規DDLを発見できない。既存実DBで未存在という判断ではない。
- **管理** = Supabase管理機能。テストではスタブ、本番実体・所有者・権限は未確認。

### 本番準備の主なブロッカー（確認済みはソース事実）

1. **基礎DDLが不足する。** 設計が指摘するPOSTONA基礎4表に加え共通遺産の2表と共有投稿4表のbrand_idを、現行mainから再生できる作成/追加DDLとして特定できない。migration履歴の新規環境への一括適用は保証できない。
2. **G5の連鎖と個人向けAuth profileがmain未統合。** `private.account_lifecycle_brand_owner`、`private.account_lifecycle_cleanup_authorized`、`private.postona_personal_worker_verdict`、`private.postona_personal_session` は01/08/10/12の必須前提で、pin/候補にしかない。WのAuth・Vault・拡張・権限調整は本番DDLとして使えない。
3. **共通AI call storeと消去がmain未統合。** `20261010050613` はmainにあるが `20261017120000`、`20261017150000` はH4側のSQLのみ。14は `ai_ledger` と `ai_calls` の同一ownerを要求するため、mainだけの土台を前提にすると止まる。共通AI担当の選定済み前方SQLと整合させる。
4. **製品ランタイム・削除経路に未配線がある。** H2候補の生成・送信・X延長・掃除入口のstatic flagはfalse、実connector/transport未注入。10の `public.postona_ai_service_end_erase` はservice_role用だが、現mainのEdge本体やH4の製品ランタイムに呼出元は見つからない。G5の退会・共通削除への統合とread-backが必須。15は未完成。
5. **管理ロールと既存DDLの一致は未確認。** 07/08は前提本体MD5・owner・ACLを厳密に照合し、09は共有refreshの制約を変更する。管理環境でSQLを動かす権限、所有者、実DDL、拡張、既定権限を確認しなければ候補chainを本番向けと判断できない。

## 2. 土台の表・列・ロール・関数

### 2.1 正規DDL欠落と共有基礎表

以下は `supabase/tests/social_mobile_account_deletion_fixture.sql`（W01）に代用定義が存在する。現mainのCREATE TABLE探索に加え、H4のmigration・候補も探索した。fixtureを本番へ適用する案は採用しない。

| 基礎 | 分類 | ソース上の必要な理由 |
| --- | --- | --- |
| `public.brands` | GAP | W02/29のworkspace/owner、G5/R1/G4候補が参照する主キー・状態・profile |
| `public.brand_settings` | GAP | W01 fixtureの固定hashtags等、main `20261006160200` が必須とする |
| `public.social_accounts` | GAP | 01〜14の中核。main `20261007150000` は既存X限定表の厳密な前提でALTERする。CREATEはしない |
| `public.social_account_oauth_states` | GAP | W02/03のOAuth state、W36以降の本人・接続世代照合 |
| `public.daily_content_plans` | GAP（追加の関連遺産） | main `20260928160000` のworkspace削除はbrandのcascadeを前提とする |
| `public.published_content_fingerprints` | GAP（追加の関連遺産） | main `20260928160000` がguard triggerを作り削除、`20261006160000` が原子的投稿完了で書く |
| `public.scheduled_posts.brand_id` | GAP（列） | 表のmain作成は20260828203000。元のDDLに列なし、20260923102327・20260924023133は既存列として読む |
| `public.posting_windows.brand_id` | GAP（列） | 表同上。20260923102327はNOT NULL + brand scoped UNIQUEを要求 |
| `public.publish_claims.brand_id` | GAP（列） | 表のmain作成は20260903120000。20260923102327はbrand scoped UNIQUEを要求 |
| `public.post_execution_logs.brand_id` | GAP（列） | 表のmain作成は20260828203000、W01が列を持つ。20260928160000・20261006160000の削除/完了が参照 |
| `posting_windows_brand_post_type_slot_key`、`scheduled_posts_brand_schedule_slot_key`、`publish_claims_brand_post_type_date_key` | GAP（正規作成元要照合） | 20260923102327は有効なbrand-scoped indexを前提にglobal UNIQUEを落とす。W05はfixture上だけ補助UNIQUEを作る |

注：4表を中心に、W01から判明した関連2表・4つのbrand_id列まで拡張して確認した。主キー型や本番データの既存値、現実の制約状態・migration履歴は一切未確認。承認された本番catalogの定義を回収して正規のbaseline/前方DDLを用意し、欠落の有無、既存rowsのbrand帰属、重複、NULL、index、FK/RLSを確認する。デフォルトbrandでの一括補填や重複削除を前提にしない。

その他の必要な提供元：

| 関係 | 分類・ソース |
| --- | --- |
| `profiles`, `admin_users`, `brand_memberships` | M: 20260901061217, 20260901064201, 20260918120000。W08にはcreated_at等の代用追加もある。W33のL1 ACLを正式化する必要（下記GAP） |
| `common_accounts`, `service_entitlements`, `private.account_lifecycle_*` | M: 20261001150000・06230000・09120000の連鎖、C: W14–16/26/30–32。service ownership・ブランドの状態・enrollment fence・削除認可も必要 |
| `scheduled_posts`, `posting_windows`, `post_execution_logs`, `publish_claims` | M: 表定義は上記。brand_id関連のGAP、global UNIQUE→brand scoped移行を別確認 |
| `post_queue_account_turns_v2`, `post_queue_attempts_v2`, `post_provider_step_plans_v2`, `post_provider_steps_v2`, `post_v2_content_snapshots` | M: W20–25の旧account-bound dispatch。既存共通Xの連携を壊さないこと |
| `public.x_account_refresh_state_v2`, `x_account_refresh_rollout` | M: W06–07、09が前者へ `lease_operation_id` と `postona` lease_kindを追加 |
| `public.x_account_publish_authority`, `check_x_account_publish_authority`, `set_x_account_publish_authority` | M: 20261006160200。W72は**表だけの代用**。実物は 20261006160000/60100・brand_settings・X refresh rolloutを必要とする |
| `postona_g4_x_oauth.connections`, state_bindings, `postona_threads_binding.bindings`, custody・manual publish permissions/attempts/nonces/attempt generations | C: W35–50・64–71。正規G4/G5のprofile、epoch、provider credential verdictを先に統合 |
| `postona_x_resv`, `postona_threads_resv` | C: W51–71。batches/reservations/audit/single_post_bindings、manual lease、G4 verdict、API/worker。mainにschemas/役割の作成なし |
| `ai_ledger.budget_policies`, budget_buckets, reservations, usage_events, billing_observations | M: 20261010050613。共通台帳（G6）。予算の行は作らない |
| `ai_calls.consumer_calls` と `ai_ledger_erase_user`・回復候補 | C: 20261017120000 / 20261017150000（mainなし、H4候補SQLあり）。14 requires ai_calls schema same owner. 実費用帰属/回復/消去をG5・G6と確認 |
| `auth.users`, `auth.identities`, `auth.sessions`, `auth.uid()`, storage.buckets/objects | 管理: W01/08–10/34の代用ではなく、実GoTrueとStorage. sessions/not_after/user_id、アカウントのunique index/型、関数owner・volatilityを確認 |
| `vault.secrets`, `vault.decrypted_secrets`, `vault.create_secret`, `vault.update_secret` | 管理: W01/28は偽物。managed Vaultのschema、owner・signature・有効privilegeを確認し、secret値は読まない |
| `extensions.pgcrypto` の `extensions.digest/hmac`、`pg_catalog.sha256/gen_random_uuid/hashtextextended` | 管理: W27は拡張を専用schemaに作るfixture。拡張名、配置、利用権限を確認 |

### 2.2 01〜14の層と前提・影響

全14本は現mainにない。01〜14は各ファイルのBEGIN/COMMITとlock_timeoutを持つローカル候補で、既存前提を寛容に補修する構造ではない。

| SQL | 作成・変更と主要前提 | 確認する境界 |
| --- | --- | --- |
| 01_schema_roles.sql | WORLD_OWNER = 既存X予約表owner、NOLOGIN owner4、daily role、postona_ai schema/G5 wrapper | common_accounts/private lifecycle/brand/service、social_accounts/entitlements |
| 02_stop.sql | controls_v2（all/x/threads STOP） | L1、auth.uid、ブランドowner、G5/STOP owner |
| 03_g5.sql | settings_v2、consents_v2、plans_v2、generation_receipts_v2、runs_v2 | lifecycle、サービス個体、provider ready・credential generation、G3 quota/save |
| 04_g3.sql | X/Threads reservationsのai_run_id、claim_due置換、daily_starts_v2/x_daily_quota_v2 | G3両予約表と手動claimの既存挙動（AI行の分離） |
| 05_g4.sql | credential begin/finish境界、provider send wrapper | G3 claim、G4認証とアカウントlock。初期sourceは拒否 |
| 06_grants.sql | 認証済み利用者、日次・worker、owner間の最小EXECUTE/列grant | W52/54 roles、auth.uid、G5/G3/G4既存権限 |
| 07_m2e_manual_quota.sql | X pre_publish_check/post_now_begin置換、手動/AI共通quota | predecessor MD5、X予約・single_post_bindings・audit・G5 fence |
| 08_m2f_credential_source.sql | 既存G4 source差替、WORLD_OWNER経由の実Vault credential read | 9本の既存関数MD5、pin_claim_credential trigger、Vault名・期限列 |
| 09_m2g_x_refresh.sql | 共有refresh表へlease_operation_id/postona lease、ops/requests、X runner | 旧lease形、G4 precheck、X refresh authority、Vault update |
| 10_m3a_service_end.sql | unconfirmed_posts_v2、既存予約のDELETE/共通サービス・アカウントguard、消去RPC | 共通退会、証跡purge、L1〜L9・in-flight。削除入口側の実統合必須 |
| 11_m3b_runtime.sql | generation_claims_v2、slot計算、claim/save/fail/sweep、due/sendチェック | 10、G5/G3 lock・同意・credential、日次/worker |
| 12_m4b_readers.sql | 本人セッション、overview/history、connection表示 | 11、G5 personal profile、サービス個体、資格読取、予約表owner |
| 13_m5_generation_context.sql | 受付有効期限内の本人本文履歴リーダー | 12 m4b_active_instance、claim/receipt/run/consent、G5 owner |
| 14_m5_ai_ledger.sql | claim-bound reserve/mark/settle/release外側4関数、内部WORLD_OWNER | ai_ledger/ai_calls同一owner、既存4 RPC、READ COMMITTED、消去共有lock |

### 2.3 実行ロールの在庫

| ロール・設定名 | 提供元と確認 |
| --- | --- |
| `anon`, `authenticated`, `service_role`, `authenticator`, `postgres` | 管理環境。実owner・membership・role属性は未確認 |
| WORLD_OWNER | Wでは `kb_postona_rb41_owner` をテストだけに作る。実DBでこの文字列を作らず、既存テーブル/関数の同一非superuser ownerを特定 |
| `postona_resv_api`, `postona_resv_worker` | C: W52/W54でNOLOGIN/NOINHERIT。W57はfixture grant。本番は専用loginのSET membershipを別承認し、表権限・owner権限を与えない |
| `postona_ai_g5_owner`, `postona_ai_g3_owner`, `postona_ai_g4_owner`, `postona_ai_stop_owner` | 01。NOLOGIN/NOINHERIT/NOBYPASSRLS。WORLD_OWNERのDDL用SET/INHERITを各transactionで戻し、ADMIN-onlyのrole graphを比較 |
| `postona_ai_daily_runner` | 01/06/11/13/14。NOLOGIN。日次の生成・履歴・台帳wrapperのみ。台帳schema・表、G5 owner/private関数の直接権限は付けない |
| `postona_x_refresh_runner` | 09 NOLOGIN。X refresh専用。worker/dailyと別の最小実行権 |
| `postona_threads_refresh_runner` | 設計42の将来15。まだH4の対象01〜14にはない。H2/H3完了後に確認 |

正確な最終ACL基準は `docs/postona/m5/ledger/expected-acl-m5-ledger.json`。PG17のテストハーネスは本番DBでは実行しない。実際のmetadataを安全な問い合わせで取得して別途比較する。

## 3. W-G4R本番化の前に消すべきfixtureの仮定

- W01/08/09/10/28/34: Auth、Vault、Storage、実JWT、本人/ブランド表を合成再現。GoTrue/VaultのDDLやダミーの秘密行、provider操作logを本番に作らない。
- W05: 合成refresh表をDROPしpublish_claimsにbrand scope UNIQUEを付けるテスト整形。**実refresh表はDROPしない。** 既存実constraint/index/NULL/重複・plannerをcatalogで照合。
- W17/18: provider変更前のsocial_accounts定義を合成で整える。20261007150000の厳格なdefault、CHECK、FK、unique、RLS、index preflightが合うか本番catalogで確認する。fixtureに合せるために実default/RLSを無条件変更しない。
- W27: extensions schemaへのpgcrypto配置。managed extensionの場所を確認、共通利用者がいるので移設を勝手に行わない。
- W33: membershipsのテストrevoke。本番はG5個人profileが要求するL1実契約の正式SQL/承認を使う。 mainのmigration／H4候補の製品SQLには `brand_memberships` の当該REVOKE（TRIGGERをanon/authenticated/service_roleから、TRUNCATE/REFERENCESをanon/authenticatedから）の正規適用元を発見できなかった。G3のL-1が実SQLとして提供済みか確認する。
- W57: テストownerにreservation rolesをSET可能にする。実runtime loginの役割付与は最小権限・別ゲート。
- W72: main `20261006160200` の表/ACL抜粋の代用。実環境では本物のStage3B publish authorityと前提（20261006160000/60100、20260922045046/20261003120000などのsettings）を確認し、既存のX運用権限を保つ。
- W35 `MVP_INSTALL.sql` はG5の個人MVP profileの代替候補。full profileと排他。他のG5新しい候補と両方を重複適用しない。
- W manifest外にもmainの `20260923102327_x_autopost_phase0_brand_scoped_uniqueness.sql`、`20260924160000_x_autopost_phase1d_claim_domain_partition.sql`、`20261003090000_social_mobile_publish_permission_boundary.sql` 等がある。fixtureの近似で置き換えず、実際に存在するものを含む再現環境で衝突と前後定義を照合してから、正式な前方SQLを組む。

## 4. W-G4R 全72段の分類

ピンの先頭8桁は見分け用。完全なcommitとSHA256はW-G4R.tsv（及びevidence/RESULT.json）の値を使用する。ここにある順番は合成世界の再現順であり、本番適用順ではない。

| # | 分類 | Wの元ファイル | pin / 注 |
| --- | --- | --- | --- |
| 01 | T・試験 | `supabase/tests/social_mobile_account_deletion_fixture.sql` | 21a5cad4 |
| 02 | M・同一 | `supabase/migrations/20260919120000_social_mobile_x_oauth_onboarding.sql` | 21a5cad4 |
| 03 | M・同一 | `supabase/migrations/20260922003101_social_mobile_x_oauth_reconnect_preserve_verified.sql` | 21a5cad4 |
| 04 | M・同一 | `supabase/migrations/20260928160000_social_mobile_account_deletion_candidate.sql` | 21a5cad4 |
| 05 | T・試験 | `supabase/candidates/postona_ai_v2/world/g4r-remove-standins.sql` | inline |
| 06 | M・同一 | `supabase/migrations/20260925140000_x_account_credential_refresh_core.sql` | b109be0d |
| 07 | M・同一 | `supabase/migrations/20260926032054_x_account_refresh_rollout_authority.sql` | b109be0d |
| 08 | T・試験 | `supabase/tests/common_account_lifecycle_fixture.sql` | 21a5cad4 |
| 09 | T・試験 | `supabase/tests/common_account_phase9_auth_fixture.sql` | 21a5cad4 / H4ファイルなし |
| 10 | T・試験 | `supabase/candidates/postona_ai_v2/world/auth-sessions.sql` | 8ce89d3a |
| 11 | M・同一 | `supabase/migrations/20261001150000_common_account_lifecycle_foundation.sql` | 21a5cad4 |
| 12 | M・同一 | `supabase/migrations/20261006230000_common_account_service_start_intent.sql` | 21a5cad4 |
| 13 | M・同一 | `supabase/migrations/20261009120000_common_account_deletion_completion.sql` | 21a5cad4 |
| 14 | C・main欠落 | `supabase/migrations/20261010051938_common_account_service_write_guard.sql` | 21a5cad4 / H4ファイルなし |
| 15 | C・main欠落 | `supabase/migrations/20261012130000_common_account_core_service_fence.sql` | 21a5cad4 / H4ファイルなし |
| 16 | C・main欠落 | `supabase/migrations/20261012230000_common_account_service_brand_state.sql` | 21a5cad4 / H4ファイルなし |
| 17 | T・試験 | `supabase/tests/postona_social_accounts_multi_provider_fixture.sql` | b6efb994 |
| 18 | T・試験 | `supabase/candidates/postona_ai_v2/world/g4r-account-defaults.sql` | inline |
| 19 | M・同一 | `supabase/migrations/20261007150000_postona_social_accounts_multi_provider.sql` | b6efb994 |
| 20 | M・同一 | `supabase/migrations/20260924023133_x_autopost_phase1b_account_bound_queue.sql` | b109be0d |
| 21 | M・同一 | `supabase/migrations/20260924170000_x_autopost_phase1e_claim_bound_credential_reader.sql` | b109be0d |
| 22 | M・同一 | `supabase/migrations/20260924180000_x_autopost_phase1f_atomic_completion.sql` | b109be0d |
| 23 | M・同一 | `supabase/migrations/20260925090000_x_autopost_phase1g_multistep_completion.sql` | b109be0d |
| 24 | M・同一 | `supabase/migrations/20260925120000_x_autopost_phase1h_dispatch_resume.sql` | b109be0d |
| 25 | M・同一 | `supabase/migrations/20260925150000_x_autopost_phase1i_account_refresh.sql` | b109be0d |
| 26 | C・main欠落 | `supabase/migrations/20261013120000_common_account_service_deletion_ownership.sql` | 21a5cad4 / H4ファイルなし |
| 27 | T・試験 | `supabase/candidates/postona_ai_v2/world/g4-extension-fixture.sql` | inline / super fixture |
| 28 | T・試験 | `supabase/tests/postona_threads_oauth_test_fixture.sql` | b6efb994 |
| 29 | M・同一 | `supabase/migrations/20260918120000_social_mobile_brand_memberships.sql` | 21a5cad4 |
| 30 | C・main欠落 | `supabase/migrations/20261013140000_common_account_service_reconciliation_facts.sql` | 21a5cad4 / H4ファイルなし |
| 31 | C・main欠落 | `supabase/migrations/20261015090000_common_account_enrollment_session_fence.sql` | 21a5cad4 / H4ファイルなし |
| 32 | C・main欠落 | `supabase/migrations/20261015120000_common_account_x_unconfirmed_snapshot_record.sql` | 21a5cad4 / H4ファイルなし |
| 33 | T・試験 | `supabase/candidates/postona_ai_v2/world/memberships-revoke.sql` | 8ce89d3a |
| 34 | T・試験 | `supabase/candidates/postona_ai_v2/world/auth-uid.sql` | 8ce89d3a |
| 35 | C・候補 | `supabase/candidates/postona_personal_mvp_auth/MVP_INSTALL.sql` | 4c97140a |
| 36 | C・候補 | `supabase/candidates/postona_threads_oauth_workspace_candidate.sql` | b6efb994 |
| 37 | C・候補 | `supabase/candidates/postona_threads_publish/threads_credential_custody_candidate.sql` | b6efb994 |
| 38 | C・候補 | `supabase/candidates/postona_g4_threads_personal_mvp/001_threads_binding_g5pv.sql` | b6efb994 |
| 39 | C・候補 | `supabase/candidates/postona_threads_binding_epoch/002_custody_connect_proof.sql` | b6efb994 |
| 40 | C・候補 | `supabase/candidates/postona_threads_auth_runtime/claim_candidate.sql` | b6efb994 |
| 41 | C・候補 | `supabase/candidates/postona_threads_publish/threads_manual_publish_candidate.sql` | b6efb994 |
| 42 | C・候補 | `supabase/candidates/postona_threads_publish/threads_publish_release_candidate.sql` | b6efb994 |
| 43 | C・候補 | `supabase/candidates/postona_threads_cleanup/threads_provider_cleanup_candidate.sql` | b6efb994 |
| 44 | C・候補 | `supabase/candidates/postona_threads_disconnect/threads_disconnect_candidate.sql` | b6efb994 |
| 45 | C・候補 | `supabase/candidates/postona_g4_x_oauth_personal_mvp/001_x_oauth_g5pv.sql` | b6efb994 |
| 46 | C・候補 | `supabase/candidates/postona_g4_x_oauth_personal_epoch/002_x_oauth_product_wiring.sql` | b6efb994 |
| 47 | C・候補 | `supabase/candidates/postona_g4_x_oauth_personal_epoch/003_x_disconnect_user_rpc.sql` | b6efb994 |
| 48 | C・候補 | `supabase/candidates/postona_g4_x_oauth_personal_epoch/004_x_consume_preexchange_recheck.sql` | b6efb994 |
| 49 | C・候補 | `supabase/candidates/postona_g4_x_oauth_personal_mvp/005_x_connect_lifecycle_t13_g5pv.sql` | b6efb994 |
| 50 | C・候補 | `supabase/candidates/postona_g4_x_oauth_personal_mvp/006_x_connect_profile_fence.sql` | b6efb994 |
| 51 | C・候補 | `supabase/candidates/postona_x_reservations/001_postona_x_reservations.sql` | b6efb994 |
| 52 | C・候補 | `supabase/candidates/postona_x_reservations/002_postona_x_resv_api_role.sql` | b6efb994 |
| 53 | C・候補 | `supabase/candidates/postona_x_reservations/003_postona_x_resv_g5_binding.sql` | b6efb994 |
| 54 | C・候補 | `supabase/candidates/postona_x_reservations/004_postona_x_resv_dispatch.sql` | b6efb994 |
| 55 | C・候補 | `supabase/candidates/postona_x_reservations/005_postona_x_single_post.sql` | b6efb994 |
| 56 | C・候補 | `supabase/candidates/postona_x_reservations/006_postona_x_single_post_live_fence.sql` | b6efb994 |
| 57 | T・試験 | `supabase/candidates/postona_ai_v2/world/grant-reservation-roles.sql` | 8ce89d3a / super fixture |
| 58 | C・候補 | `supabase/candidates/postona_x_reservations/008_postona_x_resv_personal_mvp.sql` | b6efb994 |
| 59 | C・候補 | `supabase/candidates/postona_threads_reservations/007_postona_threads_reservations.sql` | b6efb994 |
| 60 | C・候補 | `supabase/candidates/postona_threads_reservations/009_postona_threads_resv_personal_mvp.sql` | b6efb994 |
| 61 | C・候補 | `supabase/candidates/postona_x_reservations/010_postona_x_resv_owner_cancel.sql` | b6efb994 |
| 62 | C・候補 | `supabase/candidates/postona_threads_reservations/011_postona_threads_resv_uncertain_audit.sql` | b6efb994 |
| 63 | C・候補 | `supabase/candidates/postona_x_reservations/012_postona_x_resv_owner_read.sql` | b6efb994 |
| 64 | C・候補 | `supabase/candidates/postona_g4_credential_verdict/001_threads_publish_credential_verdict.sql` | b6efb994 |
| 65 | C・候補 | `supabase/candidates/postona_g4_credential_verdict/002_x_publish_credential_verdict.sql` | b6efb994 |
| 66 | C・候補 | `supabase/candidates/postona_g4_x_oauth_personal_mvp/007_x_refresh_precheck.sql` | b6efb994 |
| 67 | C・候補 | `supabase/candidates/postona_threads_reservations/013_postona_threads_resv_g4_verdict.sql` | b6efb994 |
| 68 | C・候補 | `supabase/candidates/postona_x_reservations/014_postona_x_resv_g4_verdict.sql` | b6efb994 |
| 69 | C・候補 | `supabase/candidates/postona_g4_credential_verdict/003_x_send_credential_read.sql` | b6efb994 |
| 70 | C・候補 | `supabase/candidates/postona_g4_threads_manual_publish_verdict/001_manual_publish_requires_credential_verdict.sql` | b6efb994 |
| 71 | C・候補 | `supabase/candidates/postona_g4_threads_manual_publish_verdict/002_manual_publish_attempt_credential_generation.sql` | b6efb994 |
| 72 | T・試験 | `supabase/candidates/postona_ai_v2/world/g4-publish-authority-fixture.sql` | inline |

## 5. 01〜14が直接参照する外部名の台帳

スキーマ修飾された参照を静的抽出し定義を照合した（53名、うち01〜14で自作する公開関数1名）。内部の postona_ai 関数は同じchainの依存で、§2.2に層別に示した。各行の定義元はWで使う前提とmain migrationの有無。定義が複数あるものは後段変更も含む。

| 名前 | 使用段 | 分類 | 主な作成・置換元 |
| --- | --- | --- | --- |
| `ai_ledger.reservations` | 14 | M | `20261010050613_ai_provider_budget_ledger.sql` |
| `ai_ledger.usage_events` | 14 | M | `20261010050613_ai_provider_budget_ledger.sql` |
| `auth.uid` | 02, 03, 06, 12 | 管理 / T | `social_mobile_account_deletion_fixture.sql`, `auth-uid.sql` |
| `postona_g4_credential.threads_publish_credential_verdict` | 08, 12 | C | `001_threads_publish_credential_verdict.sql` |
| `postona_g4_credential.x_publish_credential_verdict` | 08, 12 | C | `002_x_publish_credential_verdict.sql` |
| `postona_g4_x_oauth.connections` | 09 | C | `001_x_oauth_g5pv.sql` |
| `postona_threads_resv.claim_due` | 04 | C | `007_postona_threads_reservations.sql` |
| `postona_threads_resv.g4_threads_account_verified` | 03, 05, 06, 08, 11, 12 | C | `007_postona_threads_reservations.sql`, `013_postona_threads_resv_g4_verdict.sql` |
| `postona_threads_resv.g5_bound_state` | 04 | C | `007_postona_threads_reservations.sql`, `009_postona_threads_resv_personal_mvp.sql` |
| `postona_threads_resv.reservations` | 04, 06, 10, 11, 12 | C | `007_postona_threads_reservations.sql` |
| `postona_threads_resv.threads_credential_generation` | 03, 04, 05, 06, 08, 11, 12 | C | `007_postona_threads_reservations.sql`, `013_postona_threads_resv_g4_verdict.sql` |
| `postona_x_resv.audit` | 04, 07 | C | `001_postona_x_reservations.sql` |
| `postona_x_resv.batches` | 04, 06, 07 | C | `001_postona_x_reservations.sql` |
| `postona_x_resv.caller` | 07, 09 | C | `001_postona_x_reservations.sql` |
| `postona_x_resv.claim_due` | 04 | C | `001_postona_x_reservations.sql`, `004_postona_x_resv_dispatch.sql` |
| `postona_x_resv.g4_x_account_verified` | 03, 05, 06, 08, 11 | C | `001_postona_x_reservations.sql`, `014_postona_x_resv_g4_verdict.sql` |
| `postona_x_resv.g5_bound_state` | 04 | C | `001_postona_x_reservations.sql`, `008_postona_x_resv_personal_mvp.sql` |
| `postona_x_resv.g5_r1_bound` | 07 | C | `001_postona_x_reservations.sql`, `008_postona_x_resv_personal_mvp.sql` |
| `postona_x_resv.g5_x_autopost_allowed` | 04, 07 | C | `001_postona_x_reservations.sql`, `003_postona_x_resv_g5_binding.sql` |
| `postona_x_resv.pin_claim_credential` | 08 | C | `014_postona_x_resv_g4_verdict.sql` |
| `postona_x_resv.post_now_begin` | 07 | C | `005_postona_x_single_post.sql`, `006_postona_x_single_post_live_fence.sql` |
| `postona_x_resv.pre_publish_check` | 07 | C | `001_postona_x_reservations.sql`, `004_postona_x_resv_dispatch.sql` |
| `postona_x_resv.release_claim` | 07 | C | `004_postona_x_resv_dispatch.sql` |
| `postona_x_resv.reservations` | 01, 02, 03, 04, 05, 06, 07, 08, 09, 10, 11, 12, 13, 14 | C | `001_postona_x_reservations.sql` |
| `postona_x_resv.row_publishable` | 04, 07, 08 | C | `001_postona_x_reservations.sql`, `014_postona_x_resv_g4_verdict.sql` |
| `postona_x_resv.sha256_hex` | 07 | C | `001_postona_x_reservations.sql` |
| `postona_x_resv.single_post_bindings` | 07 | C | `006_postona_x_single_post_live_fence.sql` |
| `postona_x_resv.single_post_fence` | 07, 09 | C | `005_postona_x_single_post.sql`, `006_postona_x_single_post_live_fence.sql` |
| `postona_x_resv.x_credential_generation` | 03, 05, 06, 07, 08, 11, 12 | C | `006_postona_x_single_post_live_fence.sql`, `014_postona_x_resv_g4_verdict.sql` |
| `postona_x_resv.x_weighted_length` | 07 | C | `001_postona_x_reservations.sql` |
| `private.account_lifecycle_brand_owner` | 01, 08, 09 | C | `20261012230000_common_account_service_brand_state.sql` |
| `private.account_lifecycle_cleanup_authorized` | 10 | C | `20261013120000_common_account_service_deletion_ownership.sql` |
| `private.account_lifecycle_lock` | 01, 10 | M | `20261001150000_common_account_lifecycle_foundation.sql` |
| `private.postona_personal_session` | 12 | C | `MVP_INSTALL.sql` |
| `private.postona_personal_worker_verdict` | 01 | C | `MVP_INSTALL.sql` |
| `public.ai_ledger_mark_sent` | 14 | M | `20261010050613_ai_provider_budget_ledger.sql` |
| `public.ai_ledger_release` | 14 | M | `20261010050613_ai_provider_budget_ledger.sql` |
| `public.ai_ledger_reserve` | 14 | M | `20261010050613_ai_provider_budget_ledger.sql` |
| `public.ai_ledger_settle` | 14 | M | `20261010050613_ai_provider_budget_ledger.sql` |
| `public.common_accounts` | 01, 02, 03, 10, 11, 12, 14 | M | `20261001150000_common_account_lifecycle_foundation.sql` |
| `public.postona_ai_service_end_erase` | 10 | C・10で作成 | `10_m3a_service_end.sql` |
| `public.postona_x_refresh_precheck_v1` | 08, 09, 12 | C | `007_x_refresh_precheck.sql` |
| `public.service_entitlements` | 01, 10 | M | `20261001150000_common_account_lifecycle_foundation.sql` |
| `public.social_accounts` | 01, 03, 08, 09, 10, 11, 12 | GAP / T | `social_mobile_account_deletion_fixture.sql` |
| `public.social_mobile_account_deletion_subject` | 10 | M | `20260928160000_social_mobile_account_deletion_candidate.sql` |
| `public.social_mobile_account_deletion_workspace` | 10 | M | `20260928160000_social_mobile_account_deletion_candidate.sql` |
| `public.threads_account_credential_expires_at` | 08 | C | `threads_credential_custody_candidate.sql` |
| `public.x_account_publish_authority` | 08 | M / W72代用 | `20261006160200_x_account_publish_authority.sql`, `g4-publish-authority-fixture.sql` |
| `public.x_account_refresh_authority` | 09 | M | `20260926032054_x_account_refresh_rollout_authority.sql` |
| `public.x_account_refresh_state_v2` | 07, 08, 09, 10 | M | `20260925140000_x_account_credential_refresh_core.sql` |
| `vault.decrypted_secrets` | 08, 09 | 管理 / T | `social_mobile_account_deletion_fixture.sql`, `postona_threads_oauth_test_fixture.sql` |
| `vault.secrets` | 08, 09 | 管理 / T | `social_mobile_account_deletion_fixture.sql` |
| `vault.update_secret` | 09 | 管理 / T | `social_mobile_account_deletion_fixture.sql` |

この表に加え、14の `ai_calls` schema（20261017120000、C）と `ai_ledger` schema（20261010050613、M）、G6消去・回復（20261017150000、C）、system catalogs、pgcryptoとmanaged auth/Vaultを前提とする。外部関数のオーバーロード・引数・権限はSQL内のto_regprocedure preflight／既存ACL基準に合わせ、単に同名があるだけでは合格にしない。


## 6. 導入順の案と中断・戻せない境界

**準備調査の結果としての案。まだ本番適用できるmigration bundleはない。** 過去のmain収録を本番適用済みとみなさず、実catalogとの照合を済ませてから、ちゃの対象単位の承認を得て正式な前方SQLと作業窓を決める。既存mainのmigrationにも「SOURCE CANDIDATE ONLY」のものがあり、履歴だけで自動適用判断できない。fixtureのreplay、全migrationの一括push、既存表や秘密の作り直しを本番手順にしない。

| 段 | 依存・順序案 | 中断の条件・残せる状態 |
| --- | --- | --- |
| R0 read-only照合 | main、承認候補、管理環境version/owner/ACL/extension、GAP表・列・index・既存trigger/RPCの照合。G5/G6/G3/G4の持ち分と既存製品の稼働経路確認。必要DDLの正本を回収し本番に近い独立非本番で全chain・共通影響を検証する | 読み取りのみ。差異・出所不明があればここで止める |
| R1 基礎・G5 | 基礎DDLとbrand列の正式化、mainの必要な前提migrationと欠落7本のG5連鎖を、実存するものはcatalog一致で再利用。G5の承認済みpersonal profileとL1 ACL、共通サービス/削除の統合（W01–35の**適用可能部分のみ**） | 部分適用の共有機能が既存かぶモリを壊さないこと。ユーザーのbrand帰属・既存rowを失うDDLは不可。適用済みの共通機能は一括downしない |
| R2 G4/G3 | 既存X OAuth／Stage3A/B、mainのmulti-provider制約、Threads workspace/custody/binding・X epoch/T13/profile、G3予約schemas/role/API/worker、credential verdict・pin trigger（W36–71）をこの依存で正式化。W72は実Stage3Bを確認する | 各providerの接続/送信入口は無効のまま。役割・grant・pinの不一致で止める。既存X更新後の古いトークンや作成済み接続はrollbackで再現できない |
| R3 共通AI | 20261010050613を確認→20261017120000→20261017150000をG6の承認済み契約で整合。必要であれば別の前方修正をG6/G5が選定。共通予算/回復/アカウント消去契約は別に確認 | ai_ledger/ai_calls両方の同一ownerと権限、消去・回復の保護。既存の株モリ台帳をdrop/downしない |
| R4 01–06 | schema/owners・制御・G5保存・G3予約・G4 credential・grantの順。AI入口未接続、日次LOGIN未付与 | 04で旧claim_dueの動作が変わるため、既存予約workerの回帰とin-flight無し確認まで中断中の該当書込を再開しない。空の候補データで、依存/実績が無ければ承認のあるdown順は06→01 |
| R5 07–09 | 07の手動quota→08 credential fence→09 X refresh共有列/制約。各preflight、hash、ACL、旧手動/X/共有送信回帰 | 手動/旧X経路も変更される。静的M5フラグだけではこの影響は止まらない。旧挙動と新leaseに整合できなければここで停止。09_downはpostona leaseが残ると拒否する。資格の回転後は旧値に戻さない |
| R6 10–14 | 10の退会hook・証跡→11生成/送信lane→12読取→13材料→14台帳。G5の正式な消去callerと証跡保管を10の利用前に接続。14を入れる前にR3が成立 | 10はEdgeが静的falseでも共通アカウントDELETE/サービスendedに効くため、退会の結合回帰とG5の承認必須。14まで入りACL・dataなしの全down証拠があること。pending/不明結果の回収を保証するまで入口はOFF |
| R7 M6・製品接続 | H2の15とThreads延長が実装・独立試験合格後、公開の資格/非公開の再接続条件、M4b read項目、M7全chainの統合。M5の4入口とM6入口の専用接続、secret、モデル方針、予算行、回復、Cronの別承認 | アプリ/API入口・worker・real-sendは個別に無効を維持。品質/有料/実OAuth/実SNSの明示許可を別途取得、最小の対象でread-back後に順次開く。今回R7の完成を主張しない |

### 戻せない段・downの扱い

- 01〜14のdownは合成DBで定義・ロール差分0を確認済み（H4前回REPORTの証跡）。既存実DBでの利用後まで可逆という証明ではない。各上りtransactionが失敗すればそのtransactionはロールバックするが、過去の成功transactionは自動で戻らない。特にR4–R6にはDDL以外の既存経路変更があり、静的flagだけで安全と言えない。
- 20260923102327の旧global UNIQUEを戻す際、新しいbrand別重複があると復元は失敗する。旧制約に合わせた実データ削除をしない。multi-provider変更を戻す際もThreads行・認証・資格の履歴が既にあれば自動でX限定へ戻さない。
- 04_downはai_run_id列をDROP、07などは旧本文の定義へ戻す。予約やquotaを利用した後は元の使い方でデータの同一性が保たれる保証なし。09_downはpostona leaseの存在を拒否し、ops/requests表とlease_operation_idを落とす。refreshが新資格に確定した場合の旧資格への復元は行わない。
- 10_downは消去guard/証跡表等、11_downは生成受付、01〜06_downは設定・同意・履歴・quotaを含む新規オブジェクトを落とす。消去や証跡purge、共有account退会で消えたデータは再構築できない。実処理後は新規処理の停止、in-flight解消、必要な記録保持、正規の復旧/前方修正を検討する。
- 14_downは新しいwrapperだけを落とす。共通台帳の過去請求・計測/上限額の記録は保持する。実AI提供先への送信・課金、実SNS投稿、OAuth/reconnect/失効、本人削除・台帳匿名化はSQLのdownで取り消せない。確定・回復と不明時の保留が必要。
- 既に共有製品が使っている主鎖、Vaultのowner/secret、既存Cron、AI台帳は、このPOSTONAのrollback対象から分離。production mutationは各段の承認と直前read-back後に開き、read-backと安全検証後に閉じる。

## 7. 管理環境での読取り確認案（全部未実行）

以下は**後で許可を得た担当者がcatalogを読むための例**。全ブロックを一括実行せず、対象が存在すること・権限・versionを最初に確認する。本番で実行した結果は一切ない。値を含むsecret、Vaultの行、JWT、本文、SNSアカウントID、cron command、関数本文は取得しない。SELECT/カタログ照合だけで、DDL、GRANT、RPCの実行、書込・送信・回復は含めない。不存在のschema等があればその後の該当問合せを止める。PG15以下などで候補のSQL構文をサポートしない場合も止める。

### 7.1 version、owner、role graph、既定権限

管理された `postgres` は一般のスーパーユーザーと同一だと仮定できない。候補はnon-superuser ownerを要求する一方でCREATE ROLEと他ownerへの一時SET/GRANT/REVOKEを行う。実際の適用者、schema/table/RPC owner、権限とPostgreSQL majorを読み出して照合する。

~~~sql
SELECT current_setting('server_version_num') AS server_version_num,
       current_user AS effective_role, session_user AS login_role,
       r.rolsuper, r.rolcreaterole, r.rolcreatedb, r.rolbypassrls, r.rolinherit
FROM pg_roles r WHERE r.rolname = current_user;

SELECT rolname, rolcanlogin, rolsuper, rolcreaterole, rolcreatedb,
       rolbypassrls, rolinherit
FROM pg_roles
WHERE rolname IN ('postgres','supabase_admin','authenticator','anon','authenticated','service_role',
 'postona_resv_api','postona_resv_worker','postona_ai_g5_owner','postona_ai_g3_owner',
 'postona_ai_g4_owner','postona_ai_stop_owner','postona_ai_daily_runner',
 'postona_x_refresh_runner','postona_threads_refresh_runner')
ORDER BY rolname;

-- PG16+であることを先に確認。役割名とmembership属性だけ。
SELECT roleid::regrole::text AS granted_role, member::regrole::text AS member_role,
       grantor::regrole::text AS grantor_role, admin_option, inherit_option, set_option
FROM pg_auth_members
WHERE roleid::regrole::text LIKE 'postona_%'
   OR member::regrole::text LIKE 'postona_%'
   OR roleid::regrole::text IN ('service_role','authenticated','anon')
ORDER BY 1,2;

-- G5 personal profileのP3（W33はfixtureだけ）とownerへの間接到達性。
SELECT rolname,
 has_table_privilege(oid,to_regclass('public.brand_memberships'),'TRIGGER') AS membership_trigger,
 has_table_privilege(oid,to_regclass('public.brand_memberships'),'TRUNCATE') AS membership_truncate,
 has_table_privilege(oid,to_regclass('public.brand_memberships'),'REFERENCES') AS membership_references
FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role');

SELECT r.rolname AS client_role,o.rolname AS owner_role,
 pg_has_role(r.oid,o.oid,'MEMBER') AS transitive_member,
 pg_has_role(r.oid,o.oid,'SET') AS effective_set
FROM pg_roles r CROSS JOIN pg_roles o
WHERE r.rolname IN ('anon','authenticated','service_role','postona_ai_daily_runner','postona_resv_worker','postona_x_refresh_runner','postona_threads_refresh_runner')
AND o.rolname IN ('postona_ai_g5_owner','postona_ai_g3_owner','postona_ai_g4_owner','postona_ai_stop_owner')
ORDER BY 1,2;

SELECT n.nspname, n.nspowner::regrole::text AS owner,
       has_schema_privilege(current_user,n.oid,'USAGE') AS actor_usage,
       has_schema_privilege(current_user,n.oid,'CREATE') AS actor_create
FROM pg_namespace n
WHERE n.nspname IN ('public','private','auth','vault','extensions','ai_ledger','ai_calls',
 'postona_ai','postona_x_resv','postona_threads_resv','postona_g4_credential','postona_g4_x_oauth','postona_threads_binding')
ORDER BY 1;

SELECT d.defaclrole::regrole::text AS owner, coalesce(n.nspname,'(global)') AS ns,
       d.defaclobjtype, CASE WHEN x.grantee=0 THEN 'PUBLIC' ELSE x.grantee::regrole::text END AS grantee,
       x.privilege_type, x.is_grantable
FROM pg_default_acl d LEFT JOIN pg_namespace n ON n.oid=d.defaclnamespace
CROSS JOIN LATERAL aclexplode(d.defaclacl) x
WHERE d.defaclnamespace=0 OR n.nspname IN ('public','private','postona_ai','postona_x_resv','postona_threads_resv','ai_ledger','ai_calls')
ORDER BY 1,2,3,4,5;
~~~

管理の制限によってCREATE ROLE・ownership取得・GRANTの権限を満たせない場合は候補を通す目的でsuperuser化/BYPASSRLS付与や管理Auth/Vaultのowner変更をしない。正規の管理環境向けDDL手順を別レビューする。role graphでは特にowner→runtimeへの継承、service_role→ownerへのSET経路、daily→台帳への継承、既定grantによるPUBLIC/client EXECUTEを確認する。

### 7.2 migration履歴と表/列/constraint

~~~sql
SELECT to_regclass('supabase_migrations.schema_migrations') IS NOT NULL AS migration_history_present;
-- 存在を確認してから履歴versionのみ。versionが無いことは実DDLの不存在を意味しない。
SELECT version FROM supabase_migrations.schema_migrations
WHERE version IN ('20260918120000','20260919120000','20260922003101','20260928160000',
 '20260925140000','20260926032054','20261001150000','20261006230000','20261009120000',
 '20261010051938','20261012130000','20261012230000','20261007150000','20260924023133',
 '20260924170000','20260924180000','20260925090000','20260925120000','20260925150000',
 '20261013120000','20261013140000','20261015090000','20261015120000',
 '20261006160000','20261006160100','20261006160200',
 '20261010050613','20261017120000','20261017150000')
ORDER BY version;

WITH required(relname) AS (VALUES
 ('auth.users'),('auth.identities'),('auth.sessions'),('storage.objects'),('storage.buckets'),
 ('public.brands'),('public.brand_settings'),('public.daily_content_plans'),('public.brand_memberships'),
 ('public.social_accounts'),('public.social_account_oauth_states'),('public.published_content_fingerprints'),
 ('public.scheduled_posts'),('public.posting_windows'),('public.publish_claims'),('public.post_execution_logs'),
 ('public.common_accounts'),('public.service_entitlements'),('public.x_account_publish_authority'),
 ('public.x_account_refresh_state_v2'),('public.x_account_refresh_rollout'),
 ('public.threads_account_credential_custody'),('public.threads_manual_publish_attempts'),
 ('postona_g4_x_oauth.connections'),('postona_threads_binding.bindings'),
 ('postona_x_resv.batches'),('postona_x_resv.reservations'),('postona_x_resv.audit'),
 ('postona_x_resv.single_post_bindings'),('postona_threads_resv.reservations'),
 ('ai_ledger.budget_policies'),('ai_ledger.budget_buckets'),('ai_ledger.reservations'),('ai_ledger.usage_events'),
 ('ai_calls.consumer_calls'),('vault.secrets'),('vault.decrypted_secrets')
)
SELECT relname, c.oid IS NOT NULL AS present, c.relowner::regrole::text AS owner,
       c.relkind, c.relrowsecurity, c.relforcerowsecurity
FROM required LEFT JOIN pg_class c ON c.oid=to_regclass(required.relname)
ORDER BY relname;

WITH wanted(relname,col) AS (VALUES
 ('public.scheduled_posts','brand_id'),('public.posting_windows','brand_id'),
 ('public.publish_claims','brand_id'),('public.post_execution_logs','brand_id'),
 ('public.social_accounts','brand_id'),('public.social_accounts','platform'),
 ('public.social_accounts','connection_status'),('public.social_accounts','platform_user_id'),
 ('public.social_accounts','vault_access_token_secret_id'),('public.social_accounts','vault_refresh_token_secret_id'),
 ('public.social_accounts','verified_at'),('public.social_accounts','publish_enabled'),
 ('public.social_accounts','oauth_client_ref'),('public.social_accounts','handle'),
 ('public.service_entitlements','activated_at'),('public.x_account_refresh_state_v2','lease_kind'),
 ('public.x_account_refresh_state_v2','lease_operation_id'),('public.x_account_refresh_state_v2','access_expires_at'),
 ('postona_x_resv.reservations','ai_run_id'),('postona_threads_resv.reservations','ai_run_id'),
 ('auth.sessions','user_id'),('auth.sessions','not_after'),('vault.secrets','name'))
SELECT relname,col,a.attnum IS NOT NULL AS present,
       format_type(a.atttypid,a.atttypmod) AS type,a.attnotnull,a.atthasdef
FROM wanted LEFT JOIN pg_attribute a ON a.attrelid=to_regclass(wanted.relname)
 AND a.attname=wanted.col AND a.attnum>0 AND NOT a.attisdropped
ORDER BY relname,col;
~~~

09前はlease_operation_idが不存在であるべき段、04前はai_run_idが不存在であるべき段。既適用なら再実行せずその段の完全なcatalog一致を別に確かめる。次の制約・indexの読取りでは実際の関数本文やrowを取得しない。

~~~sql
SELECT c.conrelid::regclass::text AS relation,c.conname,c.contype,c.convalidated,
       c.condeferrable,c.condeferred,pg_get_constraintdef(c.oid) AS definition
FROM pg_constraint c
WHERE c.conrelid IN (to_regclass('public.social_accounts'),
 to_regclass('public.scheduled_posts'),to_regclass('public.posting_windows'),
 to_regclass('public.publish_claims'),to_regclass('public.x_account_refresh_state_v2'),
 to_regclass('postona_x_resv.reservations'),to_regclass('postona_threads_resv.reservations'))
ORDER BY 1,2;

SELECT i.indrelid::regclass::text AS relation,i.indexrelid::regclass::text AS index_name,
       i.indisunique,i.indisvalid,i.indisready,i.indislive,
       pg_get_indexdef(i.indexrelid) AS definition
FROM pg_index i
WHERE i.indrelid IN (to_regclass('public.social_accounts'),
 to_regclass('public.scheduled_posts'),to_regclass('public.posting_windows'),
 to_regclass('public.publish_claims'),to_regclass('postona_x_resv.reservations'),
 to_regclass('postona_threads_resv.reservations'))
ORDER BY 1,2;

SELECT schemaname,tablename,policyname,roles,cmd,permissive,
       md5(coalesce(qual,'')||'|'||coalesce(with_check,'')) AS policy_body_hash
FROM pg_policies WHERE schemaname IN ('public','postona_ai','postona_x_resv','postona_threads_resv','ai_ledger','ai_calls')
AND (schemaname<>'public' OR tablename IN ('social_accounts','brands','brand_memberships','scheduled_posts','common_accounts','service_entitlements'))
ORDER BY 1,2,3;
~~~

social_accountsの20261007150000はdefault、X限定CHECK、(brand_id,platform) unique、(platform,platform_user_id) の部分unique、RLS/policy、ACL、すべてのconstraint/indexを厳密比較する。既にmulti-providerなら適用前状態を無理に作らず適用後を検査する。Phase0のglobal uniqueness削除前にはbrand_id非NULLと各brandの有効unique indexが必要。

### 7.3 関数本文ハッシュ・owner・grant / Vault / 拡張

07・08の前提MD5を正確に読み取る（SQL本文そのものやプロバイダの値は出さない）。以下は**07適用前、08適用前 respective**の期待値。後から置換した関数に07前のMD5を要求してはいけない。

~~~sql
WITH expected(signature,hash) AS (VALUES
 ('postona_x_resv.pre_publish_check(uuid,uuid)','db4f69a903f3e0fb82d770b2ae1c6bec'),
 ('postona_x_resv.post_now_begin(text,uuid,text,text)','c55d3df54373e67c4330af9240f78f4c'),
 ('postona_g4_credential.threads_publish_credential_verdict(uuid,text)','fb93a0ad84c44c6781521eec4618fff4'),
 ('postona_g4_credential.x_publish_credential_verdict(uuid,text)','46643d50a4a6c6a82867061328de05bf'),
 ('public.postona_x_refresh_precheck_v1(text)','d1dc5883450182ad32e2746d4516e951'),
 ('postona_x_resv.g4_x_account_verified(uuid,text)','6b0483845232219802aad0b0325869ae'),
 ('postona_x_resv.x_credential_generation(text)','f4afeda6fbb4277c4ec5d3800387fc17'),
 ('postona_threads_resv.g4_threads_account_verified(uuid,text)','83cecbf2c922281da0a2cea2f3a5e9d5'),
 ('postona_threads_resv.threads_credential_generation(text)','2bf92368f597328ca8a7da52f6949d0c'),
 ('public.threads_account_credential_expires_at(text)','0d63f9e609f4bc4380c8afa1b86d0916'),
 ('postona_x_resv.row_publishable(postona_x_resv.reservations)','8ae093568fdaf130f94ebdeca2ac00bf'),
 ('postona_x_resv.pin_claim_credential()','02ac60e1cc70b93576b12a4f16550351'),
 ('postona_ai.g4_send_credential_source_v2(uuid,text,text)','168ccc076e2184a6d9991b1e7132f99c'))
SELECT e.signature,p.oid IS NOT NULL AS present,p.proowner::regrole::text AS owner,
       p.prosecdef,p.provolatile, p.proconfig @> ARRAY['search_path=""'] AS empty_path,
       md5(p.prosrc)=e.hash AS hash_matches
FROM expected e LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.signature)
ORDER BY signature;

SELECT t.tgname,t.tgenabled,t.tgrelid::regclass::text AS relation,t.tgfoid::regprocedure::text AS routine
FROM pg_trigger t
WHERE NOT t.tgisinternal AND t.tgrelid IN (to_regclass('public.social_accounts'),
 to_regclass('public.service_entitlements'),to_regclass('public.common_accounts'),
 to_regclass('public.x_account_refresh_state_v2'),to_regclass('postona_x_resv.reservations'),
 to_regclass('postona_threads_resv.reservations'))
ORDER BY 3,1;

SELECT n.nspname,p.proname,pg_get_function_identity_arguments(p.oid) AS args,
       p.proowner::regrole::text AS owner,p.prosecdef,p.provolatile,
       p.proconfig @> ARRAY['search_path=""'] AS empty_path,
       p.proconfig @> ARRAY['lock_timeout=3s'] AS three_sec_lock,
       md5(p.prosrc) AS body_hash
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname IN ('postona_ai','postona_g4_credential','postona_x_resv','postona_threads_resv','ai_ledger','ai_calls')
 OR (n.nspname='private' AND p.proname IN ('account_lifecycle_lock','account_lifecycle_brand_owner',
  'account_lifecycle_cleanup_authorized','postona_personal_session','postona_personal_worker_verdict'))
 OR (n.nspname='public' AND p.proname IN ('ai_ledger_reserve','ai_ledger_mark_sent','ai_ledger_settle','ai_ledger_release',
  'ai_ledger_erase_user','ai_ledger_recover_stale','ai_calls_recovery_candidates','ai_calls_forget_user',
  'x_account_refresh_authority','postona_x_refresh_precheck_v1','postona_ai_service_end_erase'))
ORDER BY 1,2,3;
~~~

12の関数owner・STABLE/IMMUTABLE・空search_pathの期待は12冒頭のVALUESと照合。14で `ai_ledger`・`ai_calls` schema、reservations/usage_eventsと4 RPCのownerがWORLD_OWNERと一致することを再確認。08の `pin_claim_credential()` は名前が合うだけでなく、実トリガー `reservations_claim_credential_pin` のenabled=Oと対応表も確認する。

~~~sql
-- Vaultの行は絶対にSELECTしない。メタデータと有効権限だけ。
SELECT n.nspname,c.relname,c.relowner::regrole::text AS owner,
       has_table_privilege(current_user,c.oid,'SELECT') AS actor_can_select
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='vault' AND c.relname IN ('secrets','decrypted_secrets');

SELECT p.oid::regprocedure::text AS signature,p.proowner::regrole::text AS owner,p.prosecdef,
       has_function_privilege(current_user,p.oid,'EXECUTE') AS actor_execute
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='vault' AND p.proname IN ('create_secret','update_secret')
ORDER BY signature;

SELECT e.extname,e.extversion,n.nspname AS extension_schema,e.extowner::regrole::text AS owner
FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace
WHERE e.extname IN ('pgcrypto','supabase_vault','vault','pg_cron','pg_net','uuid-ossp')
ORDER BY e.extname;

SELECT to_regprocedure('extensions.hmac(bytea,bytea,text)') IS NOT NULL AS hmac_present,
       to_regprocedure('extensions.digest(bytea,text)') IS NOT NULL AS digest_present,
       to_regprocedure('pg_catalog.sha256(bytea)') IS NOT NULL AS sha256_present,
       to_regprocedure('pg_catalog.gen_random_uuid()') IS NOT NULL AS uuid_present,
       to_regprocedure('auth.uid()') IS NOT NULL AS auth_uid_present;

SELECT n.nspname,p.proname,pg_get_function_identity_arguments(p.oid) AS args,r.rolname,
       has_function_privilege(r.oid,p.oid,'EXECUTE') AS executable
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
CROSS JOIN pg_roles r
WHERE (n.nspname IN ('postona_ai','postona_x_resv','postona_threads_resv','postona_g4_credential','ai_ledger','ai_calls','vault')
 OR (n.nspname='public' AND p.proname IN ('ai_ledger_reserve','ai_ledger_mark_sent','ai_ledger_settle','ai_ledger_release','ai_ledger_erase_user','ai_ledger_recover_stale')))
AND r.rolname IN ('anon','authenticated','service_role','postona_ai_daily_runner','postona_resv_api','postona_resv_worker','postona_x_refresh_runner','postona_threads_refresh_runner')
ORDER BY 1,2,3,4;

SELECT n.nspname,c.relname,r.rolname,
       has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS any_table_grant,
       has_any_column_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,REFERENCES') AS any_column_grant
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN pg_roles r
WHERE c.relkind IN ('r','p','v','m','f')
AND n.nspname IN ('postona_ai','postona_x_resv','postona_threads_resv','ai_ledger','ai_calls','vault')
AND r.rolname IN ('anon','authenticated','service_role','postona_ai_daily_runner','postona_resv_api','postona_resv_worker','postona_x_refresh_runner','postona_threads_refresh_runner')
ORDER BY 1,2,3;
~~~

PG17ではACLのMAINTAIN権限も別に確認する。Vaultの実ownerが管理roleでWORLD_OWNERと違う場合、08/09のSECURITY DEFINERから必要な正規操作だけができるか要レビュー。public/各runtimeにVaultを直接開ける補修は不可。拡張の位置が違えば候補の固定search_path/関数signatureを前方SQLとして見直す。managed Authの実関数・sessionの経路でg5pv profileと02/03/12/13が動くかは合成GoTrueで保証できない。

### 7.4 既存データ・稼働中の境界（集計のみ、対象表/列が存在する場合）

~~~sql
-- 個別行、brand_idそのものは出さず、旧global keyとbrand scopeの重複を件数だけ確認。
SELECT count(*) AS duplicate_brand_slots FROM (
 SELECT brand_id, schedule_date, post_type, slot_no FROM public.scheduled_posts
 GROUP BY brand_id,schedule_date,post_type,slot_no HAVING count(*)>1
) s;
SELECT count(*) AS duplicate_old_global_slots FROM (
 SELECT schedule_date,post_type,slot_no FROM public.scheduled_posts
 GROUP BY schedule_date,post_type,slot_no HAVING count(*)>1
) s;
SELECT count(*) AS missing_brand FROM public.scheduled_posts WHERE brand_id IS NULL;
SELECT status,count(*) FROM postona_x_resv.reservations GROUP BY status;
SELECT status,count(*) FROM postona_threads_resv.reservations GROUP BY status;
SELECT lease_kind,status,count(*) FROM public.x_account_refresh_state_v2 GROUP BY lease_kind,status;
-- 11/14が入っている場合だけ、未確定の件数。受付番号等は出さない。
SELECT state,count(*) FROM postona_ai.generation_claims_v2 GROUP BY state;
SELECT status,count(*) FROM ai_ledger.reservations
WHERE application='postona' AND feature='post_generation' GROUP BY status;
~~~

他の共有表のbrand_id、posting_windows/publish_claimsのglobal keyとbrand scopeにも同様の件数照合を行う。in-flightや不明結果が残る場合は実処理の勝手な再送や行削除をしない。

## 8. 必要な設定名（値は対象外）

### 8.1 Secret・接続・policyの名前

現行M5の4入口はH2固定HEAD 24a20928… の `worker_http.ts` / 各 `index.ts` を参照して確認。製品配線を持たないため、以下の「案」は設定の現存を表さない。

| 目的 | 名前（値なし） | 確認状態 |
| --- | --- | --- |
| 4つのM5 worker認証 | `POSTONA_AUTOPILOT_WORKER_SECRET`、HTTP header `x-postona-autopilot-worker-secret` | H2候補に実定義。Cronからの安全な注入・保存は未定 |
| 生成・日次DB | 日次専用DB接続名（案 `POSTONA_AUTOPILOT_DAILY_DATABASE_URL`） | 新規接続の正式環境名未定。SET ROLE postona_ai_daily_runner。API/owner接続の流用なし |
| 送信・掃除DB | worker専用DB接続名（案 `POSTONA_AUTOPILOT_SEND_DATABASE_URL`） | postona_resv_worker。既存予約worker の `POSTONA_RESV_WORKER_DATABASE_URL` は別入口の既存名。掃除は日次とworker両方の接続を要する |
| X資格延長DB | X延長専用DB接続名（案 `POSTONA_AUTOPILOT_X_REFRESH_DATABASE_URL`） | postona_x_refresh_runner。正式名未定 |
| Threads期限延長DB | Threads延長専用DB接続名（案 `POSTONA_AUTOPILOT_THREADS_REFRESH_DATABASE_URL`） | 設計42の将来postona_threads_refresh_runner。正式名未定 |
| M5生成のprovider | `OPENAI_API_KEY` | 既存ai_providerの名前。鍵の読取関数は本番入口に未注入 |
| M5生成のfeature policy | 自動投稿専用方針名（案 `POSTONA_AUTOPILOT_GENERATION_FEATURE`） | configの型はFeatureConfig。手動AIの既存 `POSTONA_POST_ASSIST_FEATURE` を黙って流用しない |
| X OAuth/refresh | `X_CLIENT_ID`, `X_CLIENT_SECRET`, `X_OAUTH_CLIENT_<REF>_ID`, `X_OAUTH_CLIENT_<REF>_SECRET`, `POSTONA_X_AUTH_PROFILE` | 既存resolverと接続入口の名前。REFは許可済みclient参照のみ |
| Threads OAuth/refresh | `POSTONA_THREADS_APP_ID`, `POSTONA_THREADS_APP_SECRET`, `POSTONA_THREADS_CALLBACK`、既存alias `THREADS_APP_ID`, `THREADS_APP_SECRET`, `THREADS_REDIRECT_URI`、`THREADS_CONNECT_ENABLED`, `POSTONA_THREADS_G4_AUTH_PROFILE` | 既存接続準備の名前。M6延長への注入は未実装 |
| Threads既存の接続境界 | `POSTONA_THREADS_PROJECT_URL`, `POSTONA_THREADS_PROJECT_REF`, `POSTONA_THREADS_PUBLISHABLE_KEY`, `POSTONA_THREADS_DB_HOST`, `POSTONA_THREADS_DB_PORT`, `POSTONA_THREADS_DB_NAME`, `POSTONA_THREADS_DB_OWNER`, `POSTONA_THREADS_DB_PASSWORD`, `POSTONA_THREADS_DB_CA_PEM`, `POSTONA_THREADS_ATTESTATION_KEY` | 既存G4/H5接続準備の名前（docs/postona/threads-oauth-integration-ios-return.md）。延長/workerがowner接続を流用することは想定しない |
| Vault上の名前 | `postona_threads_connect_attestation_v1`, `postona_threads_publish_attestation_v1`, `<social_account_id>_access_token`, `<social_account_id>_refresh_token` | 既存のattestation/資格名契約。手動Threadsに `THREADS_PUBLISH_ATTESTATION_KEY`。実値・Vault行は未読 |
| 既存予約/API | `POSTONA_RESV_DATABASE_URL`, `POSTONA_RESV_WORKER_DATABASE_URL`, `POSTONA_RESV_WORKER_SECRET`, `SUPABASE_URL`, `SUPABASE_ANON_KEY` | 既存予約・手動入口の名前。自動投稿独自の必要権限と分ける |
| 共通AI管理 | `AI_GATEWAY_SERVICE_KEY` 等の既存G6鍵名 | 既存手動AIの台帳/call store用。14の自動投稿日次にservice_role/広い鍵を渡さない |

静的フラグの名前は `POSTONA_AUTOPILOT_ENABLED`、`POSTONA_AUTOPILOT_REAL_SEND_ENABLED`、`POSTONA_AUTOPILOT_GENERATION_ENABLED`、`POSTONA_AUTOPILOT_MAINTENANCE_ENABLED`（確認済みfalse）。Threads refresh専用flag名は15のH2契約で確認後に登録。envだけ追加しても配線/静的停止は開かない。

### 8.2 定時実行・予算・回復（名前と担当のみ）

| 定時実行対象 / 名前案 | 必須依存 |
| --- | --- |
| `postona-autopilot-generate` | 日次接続、生成の依存、14台帳と予算、worker secret |
| `postona-autopilot-send` | worker接続、X/Threads送信部品、real-sendの承認、worker secret |
| `postona-autopilot-x-refresh` | X refresh runner、OAuth client resolver、worker secret |
| `postona-autopilot-maintenance` | daily＋worker接続、独立maintenance flag、worker secret、evidence purge・generation/ send sweep。共通台帳を回復させない |
| `postona-autopilot-threads-refresh` | 将来15/Threads refresh runner、資格延長と再接続契約、専用flagとworker認証。M6に入るまで未配線 |
| 共通AIの回復（G6担当、ジョブ名未確認） | `ai_ledger_recover_stale` → `ai_calls_recovery_candidates`/abandon。既存共通jobを確認し、POSTONA専用maintenanceには混ぜない |

H2の4 Edgeディレクトリ名は候補上で確認済み。job名は案で本番存在・間隔・request先は未確認。mainのmigrationに当該Cron定義は発見できなかった。既存他製品のCronを流用/停止しない。

予算は `postona_ai.plans_v2`（個人のx_allowed/threads_allowed/daily_generation_quota）と `ai_ledger.budget_policies`（policy_key/scope_provider/scope_application/scope_feature/scope_logical_role/scope_subject_kind/per_user/period/max_calls/max_estimated_usd/max_usd_per_call/enabled）。14の固定scopeはOpenAI/POSTONA/post_generation/postona.post.generate/userで、user_idはDB、brand_idはNULL。per-brand専用policyだけではこの経路をカバーしない。ユーザーごと＋製品全体の上限をG6と決め、既存の全体policyも適用されることを確認。金額、利用者、識別キーの実際の行は未設定/未確認。

回復のソースはmain 20261010050613のRPC、H4ローカルの `_shared/ai_gateway/recovery.ts` の `reconcileUnknownCalls` と20261017150000候補。mainで定時回復を呼ぶEdge/cronの定義を発見できなかった。既存運用で設定済みかはcatalog未確認（過去の `docs/ai-provider/PHASE1C_PRODUCTION_READINESS.md` も別ゲート扱い）。reserved期限切れは解放、sent未確定は上限額で確定し、再送しない。

~~~sql
-- cron schemaが存在することを先に確認。commandやHTTP headerを取得しない。
SELECT to_regclass('cron.job') IS NOT NULL AS cron_catalog_present;
SELECT jobid,jobname,active FROM cron.job
WHERE jobname ILIKE '%postona%' OR jobname ILIKE '%ledger%' OR jobname ILIKE '%recover%'
ORDER BY jobname;
-- 名前が異なる運用jobはこの条件で見つからない。存在否定には使わない。

-- 各scopeにマッチするpolicyの件数のみ。金額・個人ID・policy_keyは取得しない。
SELECT count(*) FILTER (WHERE enabled AND (scope_provider IS NULL OR scope_provider='openai')
 AND (scope_application IS NULL OR scope_application='postona')
 AND (scope_feature IS NULL OR scope_feature='post_generation')
 AND (scope_logical_role IS NULL OR scope_logical_role='postona.post.generate')
 AND (scope_subject_kind IS NULL OR scope_subject_kind='user')
 AND scope_brand_id IS NULL AND NOT per_brand) AS potentially_matching_policies,
 count(*) FILTER (WHERE enabled AND scope_application='postona' AND scope_feature='post_generation'
 AND scope_subject_kind='user' AND per_user AND scope_brand_id IS NULL AND NOT per_brand
 AND max_usd_per_call IS NOT NULL AND max_estimated_usd IS NOT NULL) AS explicit_postona_user_caps
FROM ai_ledger.budget_policies;
-- 実際のuserに適用されるpolicy（scope_user_id/modelを含む）の検証は別許可のもとで行う。
~~~

## 9. 株モリと共通部分への影響

| 共通境界 | ソースで確認したこと | 本番前に別途確認すること |
| --- | --- | --- |
| X投稿・旧dispatcher | mainのbrand-scoped uniqueness 20260923102327は共通3表の旧global UNIQUE・planner conflict targetを変更する。X account-bound phase1B–Iは旧経路と共有のscheduled_posts/refresh表を使用。H4 04/07は予約claim_dueと手動X pre_publish_check/post_now_begin、09は共有refresh leaseを変更 | 株モリの旧予約・報告・AI Lab、手動POSTONA、Threadsをそれぞれ再現し、共通dispatcherと新workerの二重取得/競合/legacy判定をテスト。旧X releaseはlease tokenで行を確認し、09のpostona lease_operation_idとの整合を実データのない環境で確認。既存refresh/送信の進行中はDDL/切替を避ける |
| 共通social_accounts・Vault | main 20261007150000はX限定の既存表を複数providerへ広げる。G4の候補が同一表の接続/credential epoch・本人/権限を参照。08/09はWORLD_OWNER経由でVault read/update、G5のlifecycle境界を利用する | 全providerのunique/FK・既存Xの接続profile/credential generation・publish_enabled・旧owner状態を保持する。株モリの内部ブランドやAI LabをPOSTONA用ポリシーに誤って含めない。実Vault権限を全体へ拡大しない |
| Xの旧Stage3B | main 20261006160200のコメント・判定にはgeneric Vault-backed brand_post向けpublish authority、AI Lab/株モリ経路の対象外が明示される。W72は表だけの合成定義 | 実本番の分岐、権限、既存のoperator authority・X refresh rolloutがそのまま保持されることは未確認。W72で置き換えない |
| 共通AI台帳 | 14はopenai/postona/post_generation/postona.post.generate/userにsubjectを固定し既存台帳へ接続する。共通reserve advisory lock・該当budget bucketを使うので全体やprovider単位のcap・競合は共有 | 実カタログ・利用状況・既存の株モリ/AI Lab等のpolicyは未確認。G6が個人/POSTONA scopeと全体capの容量、共通回復の責任を決める。既存policyや課金記録をリセットしない |
| 共通アカウント・退会 | 10はx_autopost entitlement endedとcommon_accounts DELETEにguard trigger。AIの未消去データがあれば拒否する。14の消去共有lock、共通台帳のuser匿名化は両製品に及ぶ | G5が実際のPOSTONAサービス終了→AI掃除→ended、株モリ単独解約、共通ログイン削除の全経路を検証。POSTONAだけのサービス終了を共通userの全AI費用匿名化と混同しない。実行に必要な消去callerが現main/現H4入口に未検出 |

結論：H4の今回のURL変更はPOSTONA生成候補だけ。ただし01〜14・前提chain全体は上記共通境界を変更し得る。現時点の資料/ローカル証跡は管理環境での共存を保証しない。本番を許可する前に正規DDLとソース統合、実カタログのread-only確認、既存株モリ含む独立非本番再現、各G/H担当の受入、個別本番ゲートが必要。

## 10. 未確認事項（NOT_RUN）

- 実共有/本番DBのcatalog、migration履歴、実role/owner、extension version/配置、ACL/RLS、実行中のlease/job、既存budget行、secret値。設計どおり問い合わせの形だけを記載し、すべて未実行。
- M6 15、Threads期限延長、H1統合候補のprod適用、既存対象のprod schema capture/managed rehearsal、株モリ実通信、OAuth・SNS・OpenAI試験、Cron・secret・予算設定、deploy/push/PR/merge。別タスク・別承認。
- 7 G5と2 G6のmigrationが過去に本番だけで適用されているか、いずれかのPR/候補が正式な適用元を置き換えたか。GitHub mainの存在確認のみで判断しない。
- 既存の6表の本番正規DDLと4列の生成元、移行後のowner/membership契約、G5消去callerの受入済み実接続、各入口の正式な環境変数名を確定することが次のブロッカー。

本番はNO_GO。返却先：くろちゃん（POSTONA設計責任者・Claude Code）／C4。
