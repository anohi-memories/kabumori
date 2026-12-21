# POSTONA M1 統合トランク・手順A

- task_id: `postona-h1-m1-trunk-merge-20261221-01`
- Issue #733 / H1-04
- 基点: `6ddb725c47fda021e2648b265d787a9dcd24eeae` (`origin/main`)
- ブランチ: `postona/trunk`
- 状態: 手順A・B統合完了／最終受入待ち／production NO_GO。以下の手順A記録は当時の判断として保存し、手順Bの結果を各末尾に追記。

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

## 手順B・最終試験（H4と照合）

H4基準: `postona/baseline` 固定HEAD `b8e384e0cf97a884c0d4cb8019602b7757693549` の `docs/postona/baseline/SUMMARY.md` と6つのBASELINE。関連範囲の全ファイルを列挙し、6HEADの基準リストの和集合に現行の同分類追加テストを加えた。

| 項目 | 結果 |
| --- | --- |
| npm ci --offline --ignore-scripts --no-audit --fund=false | PASS |
| npx --no-install tsc --noEmit | PASS |
| npm run lint -- --no-cache | PASS |
| npm test 全1124件 | PASS 1124 / FAIL 0 / SKIP 0 |
| Deno main 170 files | PASS 1725 / FAIL 3 / SKIP 0 |
| Deno composition 1 file | PASS 6 / FAIL 0 / SKIP 0 |
| Deno loopback HTTP 1 file | PASS 10 / FAIL 0 / SKIP 0 |
| Deno合計 172 files | PASS 1741 / FAIL 3 / SKIP 0 |
| 新規D5/B9 | 2/2 PASS（main集計内） |
| 統合による追加失敗 | 0件 |

Denoの実行はルートでH4と同じ no-config/no-check/cached-only/no-lock/node-modules-dir=none、資格情報を引き継がない環境、H4 cacheの専用コピー、worktree読取、allow-run=node（既存workflow検証スクリプトの子Node用）、allow-env、deny-net。compositionだけH4と同じimport map、callbackだけloopback許可かつdeny-env/run。メタAPI・DB・実SNS操作なし。Deno型検査はBでは未実施（Aの既知9エラーは残る）。他製品への完全な回帰、PG17、実機、外部API、SQL実行はNOT_RUN。

### 同名失敗の照合

| file / test | 基準 | 判定 |
| --- | --- | --- |
| _shared/ai_provider/isolation_test.ts / Provider scope: the scan is complete: every file read, no symlink, every import followed, no specifier remapping | #703/#697、同一の未解決import | 既存FAIL |
| 同 / J1 R1b / R1c: code is read as tokens; literals and comments can neither fake nor hide an import | #703/#697、同一の未解決import | 既存FAIL |
| _shared/brand/ai_lab_event_dedupe_test.ts / (22) cross-brand fingerprint block still stops before X and releases the claim | main含む全6 HEAD、Missing expected rejection | 既存FAIL |

初回main 1721 PASS/7 FAIL（追加4件: ai_lab_engagement_test.ts:98/137/195/213、structured-output/既存prompt互換性）、Node 1122 PASS/2 FAIL（consult-memory-generation.test.mjs: unconfirmed persona、nothing saved）。CONFLICTSに記録した生成器修正後に全件再実行。追加6失敗は解消済み。既存3件の修正は範囲外。

### ログ（Mac内）
- /private/tmp/h1-m1-b-{npm-ci,tsc,lint,node,node-final}.log
- /private/tmp/h1-m1-b-{main,composition,main-verified,composition-verified,loopback-final}.log
- /private/tmp/h1-m1-b-{main-verified,composition-verified,loopback-final}.xml
- /private/tmp/h1-m1-b-{main,composition,loopback}-files.txt

参照: [CONFLICTS](CONFLICTS.md)。AからBの最終コード差分のdiff check PASS、原本資料・パッチの空白診断13パスを保護。
