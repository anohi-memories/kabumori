# M2-core 着手時の前提確認

- task_id: postona-h2-m2-db-v2-core-20261221-01
- 設計: `~/Developer/postona-design/06-M2-db-contract-v2-detailed-design.md` v2.1（§13優先）
- 指定base: `58a3cc7f63ed9837a3d9ad2658163e60a819fc6d`
- 受入済みハーネス: `2169e0ad62d1705d9b4d1ed775a7b9cc2e9ce43f`
- H2 worktree内のmerge: `a5eecbdf896a0154de3f2db06053f32eeaac6329`
- fresh origin/main: `6ddb725c47fda021e2648b265d787a9dcd24eeae`

TASKの「前提のSQLがPG17ハーネスにそのまま入らないときは、前提を書き換えずに止めて報告する」に従い、既存予約候補の前提を確認した時点で停止。M2a、M2b-g5、M2c-g3g4の新規SQLと機能試験は未着手。ロック順・署名・返り値・権限の完成判定は未実施。

既存予約表の原本は `supabase/candidates/postona_x_reservations/001_postona_x_reservations.sql` と `supabase/candidates/postona_threads_reservations/007_postona_threads_reservations.sql`。既存の `install_rollback_run.sh` は `supabase/tests/social_mobile_account_deletion_fixture.sql` を新規DBに適用した後、lifecycleと予約候補を順次適用する。ハーネスの前提互換性確認ではその最初のSQLを、パス参照で変更せず適用した。結果は TEST-RESULTS.md。
