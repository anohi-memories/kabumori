# POSTONA M1 統合トランク・手順A

- task_id: `postona-h1-m1-trunk-merge-20261221-01`
- Issue #733 / H1-04
- 基点: `6ddb725c47fda021e2648b265d787a9dcd24eeae` (`origin/main`)
- ブランチ: `postona/trunk`
- 状態: 手順A完了、手順B待ち、production NO_GO。

## 試験結果

| 確認 | 結果 | 詳細 |
| --- | --- | --- |
| npm ci | PASS | キャッシュ、--offline --ignore-scripts --no-audit --fund=false、824 packages |
| npx --no-install tsc --noEmit | PASS | exit 0 |
| npm run lint -- --no-cache | PASS | exit 0。初回キャッシュ権限エラーを解消 |
| npm test | PASS | 1,124 passed / 0 failed / 0 skipped |
| Deno POSTONA関連87ファイル | 809 PASS / 2 FAIL | 残りは#703単体で再現、統合由来FAIL 0 |
| Threads callback ローカルHTTP 1ファイル | 10 PASS / 0 FAIL | loopbackのみ、外部通信拒否を確認、DBなし |
| Deno型検査87ファイル | FAIL | 既存never型9件。#703単体でも同じ9件 |
| PG17、DB、実OAuth/SNS、有料API | NOT_RUN | TASK制約 |

### Deno設定と分類

変更EdgeテストとPOSTONA/Threads/X OAuth/social-mobile関連87ファイル。 `deno test --no-config --no-lock --no-check --cached-only --import-map=...` に `--deny-net --allow-env --deny-run --allow-read=supabase,apps,docs,src,scripts` を付けた。import mapはG4 `supabase/candidates/postona_threads_auth_runtime/wiring/deno.json` のimportsを一時ファイルにコピー。SDKが環境を確認するためallow-envを許可しつつenv -iでPATH/DENO_DIRのみ引継ぎ。初回no-configのみではbare import 3件と既存never型9件。map適用後も型9件が残るためruntime試験はno-check。callback HTTPのみ `--allow-net=127.0.0.1 --deny-env --deny-run`。OSのbind権限を解消し、10件PASS。

| 試験 | 分類 |
| --- | --- |
| supabase/functions/_shared/ai_provider/isolation_test.ts:1041 (Provider scope scan complete) | 既存FAIL、functions外のcandidatesを参照するthreads_connect_entry.tsの2 importが未解決 |
| 同:1390 (J1 R1b/R1c) | 既存FAIL、同じ2 import |
| supabase/functions/_shared/social/threads_send_port_test.ts:269 | 統合由来FAIL。初回808 pass/3 fail、G3のローカル試験固定パスを期待値に追加後にPASS |
| supabase/functions/social-mobile-history-learning/logic_test.ts | 既存型FAIL 9件。実行結果と区別 |

独立した一時ディレクトリへ必要なpinのソースをgit archive（.env除外）し関連試験を実行した。#703 37 pass/2 fail、#709 28 pass/0 fail。H4正式基準結果は現在未登録。

### 検証ログ（このMac内）

- /private/tmp/h1-m1-{npm-ci,tsc,lint-retry,node-test}.log
- /private/tmp/h1-m1-deno-{clean,final,loopback-final,final-types,old-types}.log
- /private/tmp/h1-m1-base-{afbf1830,b718b9b8}.log
- /private/tmp/h1-m1-deno-files.txt（87ファイル）

### 差分検査

元Draft全体のdiff checkは5ファイルの既存空白診断あり（資料・QA証跡・パッチ）。原本を保全。H1追加差分のdiff checkを別途実施する。追加行から既知の秘密らしい形式を検査して該当0パス、.env・鍵ファイルの追加0。全種類の秘密がないことの証明まではしていない。
