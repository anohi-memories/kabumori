# H2 取り込み結果の検証

task_id: `postona-h2-m1-dec-backend-import-20261221-01`

## 既存Denoテスト

8/8ファイル、63 tests passed。Deno 2.9.6。実行時は `deno test --no-config --cached-only --no-prompt --deny-net --deny-write --deny-run --deny-env --deny-read --deny-ffi --deny-sys <file>`。Python検証スクリプトは未実行。

| ファイル | 結果 |
| --- | --- |
| supabase/candidates/postona_ai_personal_save/personal-daily-a09-issuance-recovery_test.ts | ok \| 21 passed \| 0 failed (4ms) |
| supabase/candidates/postona_ai_personal_save/personal-daily-a09-rr-snapshot.NON_APPLY_test.ts | ok \| 6 passed \| 0 failed (5ms) |
| supabase/candidates/postona_ai_personal_save/personal-daily-a09-stage09-claim-xid_test.ts | ok \| 5 passed \| 0 failed (2ms) |
| supabase/candidates/postona_ai_personal_save/personal-daily-a09-stage09-read_test.ts | ok \| 3 passed \| 0 failed (2ms) |
| supabase/candidates/postona_ai_personal_save/personal-daily-a09-stage13-claim-capture_test.ts | ok \| 5 passed \| 0 failed (2ms) |
| supabase/candidates/postona_ai_personal_save/personal-daily-a09-start-timeout-second-call.NON_APPLY_test.ts | ok \| 1 passed \| 0 failed (1ms) |
| supabase/candidates/postona_ai_personal_save/personal-daily-a09-x-claim-recovery_test.ts | ok \| 6 passed \| 0 failed (2ms) |
| docs/postona/dec-candidates/postona-a09-p3-b432278-integrated-NON_APPLY/checks/a09-x-late-success/reconciliation_test.ts | ok \| 16 passed \| 0 failed (11ms) |

## 原本とGitオブジェクト

- developer archive: 26/26 SHA-256一致（前後）。
- 保全フォルダ70/70、保全ファイル174/174 SHA-256一致（前後）。
- 取り込んだ419ファイルを原本SHA-256とworktree/HEADで照合。
- `git diff --check 6ddb725c47fda021e2648b265d787a9dcd24eeae HEAD`: exit 2、103件（13ファイル）。原本のバイトを保持するため整形しない。
  - `docs/postona/dec-candidates/postona-a09-p3-b432278-integrated-NON_APPLY/evidence/RECONCILIATION.log`
  - `docs/postona/dec-candidates/postona-a09-p3-b432278-integrated-NON_APPLY/inputs/DIFF.patch`
  - `docs/postona/dec-candidates/postona-a09-p3-resolution-2a43172-NON_APPLY/RED.log`
  - `docs/postona/dec-candidates/postona-a09-p3-uuid-epoch-b432278-NON_APPLY/RED.log`
  - `docs/postona/dec-candidates/postona-a09-start-timeout-a62d731-NON_APPLY/RUN.log`
  - `docs/postona/dec-candidates/postona-x-a-rr-snapshot-8b39ab7-NON_APPLY/TESTS.log`
  - `docs/postona/dec-candidates/postona-x-b-issuance-integrated-a960225-NON_APPLY/007e07f.patch`
  - `docs/postona/dec-candidates/postona-x-issuance-recovery-1144bf5-followup-NON_APPLY/DIFF.patch`
  - `docs/postona/dec-candidates/postona-x-issuance-recovery-1144bf5-followup-NON_APPLY/evidence/WORKER.log`
  - `docs/postona/dec-candidates/postona-x-issuance-recovery-829ae3f-SQL-inventory-NON_APPLY/DIFF.patch`
  - `docs/postona/dec-candidates/postona-x-issuance-recovery-e7f7c10-p2-NON_APPLY/DIFF.patch`
  - `docs/postona/dec-candidates/postona-x-issuance-recovery-e7f7c10-p2-NON_APPLY/evidence/WORKER.log`
  - `docs/postona/dec-candidates/postona-x-issuance-recovery-f4da0cc-sql-anchor-NON_APPLY/DIFF.patch`
- 本番DB、PG17、OAuth、SNS、有料API未実行。ローカルコミットのみ。
- H1での統合・設計判断、DB契約の実証は別工程。
