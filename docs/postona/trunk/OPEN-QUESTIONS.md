# POSTONA M1 統合トランク・手順A

- task_id: `postona-h1-m1-trunk-merge-20261221-01`
- Issue #733 / H1-04
- 基点: `6ddb725c47fda021e2648b265d787a9dcd24eeae` (`origin/main`)
- ブランチ: `postona/trunk`
- 状態: 手順A・B統合完了／最終受入待ち／production NO_GO。以下の手順A記録は当時の判断として保存し、手順Bの結果を各末尾に追記。

## 手順B待ち

H2 #329、H5 #332はいずれもready、C2/C5受入未確認。担当ブランチは基点を示している。両方の受入が確認できた後、それぞれの由来表と重複パスを照合し、H1がmergeする。H4 #331正式基準結果も未登録。

## M2 migration

- supabase/migrations/20261017120000_ai_consumer_call_store.sql
- supabase/migrations/20261017150000_ai_ledger_user_erasure.sql
- supabase/migrations/20261020154536_ai_calls_owner_held_rc_guard.sql

mainの最新時刻は20261014100000。差分の3件は末尾追加で重複時刻0。候補と実DBの適用順、RPC契約はM2で確認。リネーム、適用、DB接続はいずれも0。

## 残るゲート

- #703に既存のisolation 2件・Deno型エラー9件。共有AI/認証の他製品回帰は未検証。
- #709の以前のH1-03 #708は未実施・未受入のまま閉じられている。今回の統合はセキュリティ受入を意味しない。
- M2、ローカルPG17、Auth/RLS/RPC、実OAuth/投稿、実課金、production承認は別工程。
- PRのクローズは友也さんの承認後。

## 手順B完了後の残課題

- 手順B待ちは解消済み。固定H5/H2をmerge。H4基準との照合も完了し、統合起因の失敗0件。
- H2の全候補は元のHEADから追跡可能。AI自動運用の履歴・日次・offline broker/finalStartのhunkはM2のDB契約v2で判断。G4 #709の資格調査は実DBでは未実施。手動post-nowのsession付き資格source結線、本物のAuth/RLS/RPC、#704/#709の独立セキュリティ受入、DB/PG17は別工程。今回のclaim移送試験だけで各P2の修正完了とは扱わない。
- H4基準と一致した3件のruntime FAIL、Aの型9エラーを継続。既存仕様の修正は別TASK。
- H5の通常初回同意・通常設定頻度/投稿帯・AI OFF等の未採用資料は[NOT-APPLIED](../dec-ui/NOT-APPLIED.md)に保護。M4で改めて扱う。画面・実機確認未実施。
- H2のcandidate SQLは参考資料、migrationsに追加していない。M2で適用順・契約を再設計するまで実DBに適用しない。

### かぶモリ・MIC・AI Lab等の回帰ゲート

指定された共有AI・X接続/認証の差分を下記に列挙。レビュー記録はai_provider変更14件との認識だが、基点と実効差分の照合は既存13更新 + 新規6 = 19パス。新規・試験も一覧対象。Bで追加された共有brand_post_generatorも含む。mainへの取り込み・本番前には他製品固有のテストと認可・実接続契約のレビューが必要。

| パス | 差分種別 |
| --- | --- |
| `supabase/functions/_shared/ai_provider/ambiguous_retry_test.ts` | A |
| `supabase/functions/_shared/ai_provider/anthropic_adapter.ts` | M |
| `supabase/functions/_shared/ai_provider/anthropic_adapter_test.ts` | M |
| `supabase/functions/_shared/ai_provider/anthropic_env_containment_test.ts` | A |
| `supabase/functions/_shared/ai_provider/errors.ts` | M |
| `supabase/functions/_shared/ai_provider/errors_test.ts` | M |
| `supabase/functions/_shared/ai_provider/execute.ts` | M |
| `supabase/functions/_shared/ai_provider/execute_test.ts` | M |
| `supabase/functions/_shared/ai_provider/isolation_test.ts` | M |
| `supabase/functions/_shared/ai_provider/ledger_guard.ts` | M |
| `supabase/functions/_shared/ai_provider/market_report_primary_test.ts` | M |
| `supabase/functions/_shared/ai_provider/mod.ts` | M |
| `supabase/functions/_shared/ai_provider/model_catalog.ts` | M |
| `supabase/functions/_shared/ai_provider/model_policy.ts` | A |
| `supabase/functions/_shared/ai_provider/model_policy_test.ts` | A |
| `supabase/functions/_shared/ai_provider/postona_call_store_contract_test.ts` | A |
| `supabase/functions/_shared/ai_provider/postona_claude_contract_test.ts` | A |
| `supabase/functions/_shared/ai_provider/retry.ts` | M |
| `supabase/functions/_shared/ai_provider/types.ts` | M |
| `supabase/functions/_shared/brand/brand_post_generator.ts` | M |
| `supabase/functions/x-oauth-connect-user/index.ts` | M |
| `supabase/functions/x-oauth-connect-user/oauth_logic.ts` | M |
| `supabase/functions/x-oauth-connect-user/oauth_logic_test.ts` | M |
| `supabase/functions/x-oauth-connect-user/oauth_refusal_status_test.ts` | A |
| `supabase/functions/x-oauth-connect-user/oauth_t13_403_test.ts` | A |
| `supabase/functions/x-test-post/vault_account_auth.ts` | M |
| `supabase/functions/x-test-post/vault_account_auth_test.ts` | M |
