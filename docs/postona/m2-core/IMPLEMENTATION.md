# M2-core 着手時の前提確認

- task_id: postona-h2-m2-db-v2-core-20261221-01
- 設計: `~/Developer/postona-design/06-M2-db-contract-v2-detailed-design.md` v2.1（§13優先）
- 指定base: `58a3cc7f63ed9837a3d9ad2658163e60a819fc6d`
- 受入済みハーネス: `2169e0ad62d1705d9b4d1ed775a7b9cc2e9ce43f`
- H2 worktree内のmerge: `a5eecbdf896a0154de3f2db06053f32eeaac6329`
- fresh origin/main: `6ddb725c47fda021e2648b265d787a9dcd24eeae`

TASKの「前提のSQLがPG17ハーネスにそのまま入らないときは、前提を書き換えずに止めて報告する」に従い、既存予約候補の前提を確認した時点で停止。M2a、M2b-g5、M2c-g3g4の新規SQLと機能試験は未着手。ロック順・署名・返り値・権限の完成判定は未実施。

既存予約表の原本は `supabase/candidates/postona_x_reservations/001_postona_x_reservations.sql` と `supabase/candidates/postona_threads_reservations/007_postona_threads_reservations.sql`。既存の `install_rollback_run.sh` は `supabase/tests/social_mobile_account_deletion_fixture.sql` を新規DBに適用した後、lifecycleと予約候補を順次適用する。ハーネスの前提互換性確認ではその最初のSQLを、パス参照で変更せず適用した。結果は TEST-RESULTS.md。

## 2026-12-22 再開・部分実装 (設計 v2.2.2)

再開指示 Issue #329 comment 7903166643。設計 v2.2 SHA256照合済み。作業中に設計 v2.2.2（SHA256 `b7507a0ce0ce038d437f8a762a9d0b4871a807305ff3027dfa8987714400419f`）§13.5.9〜10が追加され、L9ロック専用入口と旧AI枠の区別を反映した。H3のW-IR12導入コミット `1b004ce788d7578c23159a32bbdb76968ad800e0` と独立試験コミット `16c8b9a3637c061c2e191eca251df30c752a6d7b` を、別worktreeのまま参照した。H3の変更はmergeしていない。

| 設計 | 候補 | 現在の確認 |
| --- | --- | --- |
| §2, §13.1/5.2 | 01, 06, down: ロール/付与 | ADMIN-only自動membership確認、独立ACL全体は未達 |
| §3.1, §5.1/5.7 | 02: 停止、controls初期化・共有/排他ロック | 部分テスト済み |
| §3.2〜4, §5.2/5.7, §13.5 | 03: 設定/同意/plan/receipt/run、設定版・同意・context | 本人RPC等の部分テスト済み |
| §5.3, §7, §13.5.5 | 03: generate_save/retry | 合成Xの保存・同slot拒否・in-progress xid拒否確認。2provider、aborted retry、拒否全件未検証 |
| §13.5.9 | 03: social_account_share_lock_v2 | WORLD_OWNER例外・ロック後別文で世代照合。競合未検証 |
| §13.5.10 | 04: ai_run_id、本文なしのX、Threads、claim_due除外 | 既存SQL回帰の一部PASS。新AI予約の除外の実証は未実施 |
| §5.4/5.5/5.8 | 04: start/complete/sweep | DDL作成のみ。実行権限はworkerに未付与、X枠関数未作成 |
| §13.2 / §5.6 | 04 / 05 | 未完成・設計確認待ち |

### ロック順の実装メモ（最終確認表ではない）

- stop: I1 → controls初期化 → all排他 → scope更新。
- settings/on-off: I1 → controls → consent → settings。
- consent: I1 → controls → consent → settings → social_account_share_lock_v2 → 世代読取り。
- save: I1 → 全providerのL2 → 全providerのL3 → L4 → L5 receipt → L6 runs → L7予約 → L9資格照合。実装は最後の資格拒否で全体rollback。片方の資格拒否をskippedにする条件について設計確認要。
- start: context L1〜L6（allは初回排他）→ L7 → L8 → quota（未実装）→ claim。
- complete/sweep: L7 → L8。not_sentの枠解放は未実装。
- G5のupdate_with_consentは例外サブトランザクションにより拒否時のupdateを巻戻す。固定順の完全証明はH3並行試験待ち。

本体候補の受入や本番適用は不可。実行未検証の部分を残すため、G3 worker用の新規EXECUTEを付与していない。既存の手動用入口のACLは保持している。
