# POSTONA M1 統合トランク・手順A

- task_id: `postona-h1-m1-trunk-merge-20261221-01`
- Issue #733 / H1-04
- 基点: `6ddb725c47fda021e2648b265d787a9dcd24eeae` (`origin/main`)
- ブランチ: `postona/trunk`
- 状態: 手順A完了、手順B待ち、production NO_GO。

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
