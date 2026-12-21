# 他製品・共通機能の試験比較

基準 main 6ddb725c、統合A 58a3cc7f、統合B dc7e66e5。Node 24.19.0 / npm 11.17.0 / Deno 2.9.6。3HEADの独立detached worktreeで実行。Denoはrunner集計とJUnitのケース数を照合、NodeはTAPのrunner集計。P/F/S は合格/失敗/スキップ。

| HEAD | Deno（全batch）P/F/S | Node P/F/S | npm ci root/admin |
|---|---:|---:|---|
| 6ddb725c | 3825/1/0 | 61/0/0 | PASS/PASS |
| 58a3cc7f | 4160/3/0 | 61/0/0 | PASS/PASS |
| dc7e66e5 | 4160/3/0 | 61/0/0 | PASS/PASS |

### 製品・機能別（Deno）

| 機能 | main | A | B |
|---|---:|---:|---:|
| MIC | 647/0/0 | 647/0/0 | 647/0/0 |
| かぶモリUI（Deno） | 551/0/0 | 551/0/0 | 551/0/0 |
| かぶモリニュース・個人レポート | 1077/0/0 | 1077/0/0 | 1077/0/0 |
| かぶモリ市場レポート | 456/0/0 | 456/0/0 | 456/0/0 |
| 会社員AIラボ・共有ブランド | 243/1/0 | 247/1/0 | 247/1/0 |
| 共有AI provider/gateway/bridge | 97/0/0 | 177/2/0 | 177/2/0 |
| 共有X/Threads・OAuth | 647/0/0 | 885/0/0 | 885/0/0 |
| 共通アカウント・Push | 107/0/0 | 120/0/0 | 120/0/0 |

ファイルパスの所属に基づく区分。共有テストは1つに分類。テストが別ファイルをimportして同名テストを登録する場合、runnerの件数をそのまま合計（例：Threads契約fixture）。全ケース数と同名試験の比較を区別。

## FAILの全名称と新旧照合

| 試験ファイル／名前 | main | A | B | 前H4基準との照合 |
|---|---|---|---|---|
| supabase/functions/_shared/ai_provider/isolation_test.ts — J1 R1b / R1c: code is read as tokens; literals and comments can neither fake nor hide an import | 未存在 | FAIL | FAIL | 第32TASK #703/#697で既出 |
| supabase/functions/_shared/ai_provider/isolation_test.ts — Provider scope: the scan is complete: every file read, no symlink, every import followed, no specifier remapping | 未存在 | FAIL | FAIL | 第32TASK #703/#697で既出 |
| supabase/functions/_shared/brand/ai_lab_event_dedupe_test.ts — (22) cross-brand fingerprint block still stops before X and releases the claim | FAIL | FAIL | FAIL | 第32TASKのmainを含む全6HEADで既出 |

58a3cc7f：mainに対しFAILの名前が2種類増加。同名既存ケースのPASS→FAILは 0。前第32TASKで未観測の失敗名0。名前比較で新規 331、mainの名前から消えた 8。

dc7e66e5：mainに対しFAILの名前が2種類増加。同名既存ケースのPASS→FAILは 0。前第32TASKで未観測の失敗名0。名前比較で新規 331、mainの名前から消えた 8。

A/Bでmainから消えた名前（期待変更・名称の置換。既存試験の一部を全て同じ条件のまま比較したとは扱わない）。

- supabase/functions/_shared/ai_provider/errors_test.ts — retry decisions: attempts cap, non-retryable codes, timeout opt-in, retry-after cap, backoff
- supabase/functions/_shared/ai_provider/execute_test.ts — 11. transient 5xx are retried within the attempt limit
- supabase/functions/_shared/ai_provider/execute_test.ts — 14. timeout is retried only when the request opts in
- supabase/functions/_shared/ai_provider/execute_test.ts — 15. a network failure is retried; its attempt is charged at the upper bound
- supabase/functions/_shared/ai_provider/isolation_test.ts — Primary scope: every widening is refused (synthetic trees built on the real one)
- supabase/functions/_shared/ai_provider/isolation_test.ts — Primary scope: of all deployable sources, only the market report handler and its entry point reach the module
- supabase/functions/_shared/ai_provider/isolation_test.ts — Primary scope: only the authorized market report files name the provider module, with exactly these imports
- supabase/functions/_shared/ai_provider/isolation_test.ts — Primary scope: the Anthropic SDK and ANTHROPIC_* names stay in the module (and the handler's offline test)

## 実行範囲とコマンド

git ls-filesから、supabase/functions配下の *_test.ts / .test.tsを選択（POSTONA専用postona-*、social-mobile-*、_shared/postona_reservations、_shared/postona_approvalsを除外。ただし共通アカウント連携のsocial-mobile-account-deleteは含める）。tests/appの*_test.tsを別batchで実施。Nodeは後述の6ファイル。

各HEADのDeno明示入力ファイル数（特殊な2ファイルは別batch）。
- 6ddb725c: 通常 319（functions＋app）、特殊 0、Node 6。
- 58a3cc7f: 通常 348（functions＋app）、特殊 2、Node 6。
- dc7e66e5: 通常 348（functions＋app）、特殊 2、Node 6。

リポジトリルートをcwd、DENO_DIRを専用キャッシュ /private/tmp/postona-h4-shared-ai-regression-20261221/deno-cache に指定。資格情報を除く最低限の環境変数。依存だけを公式配布元から取得し、本試験は--cached-onlyで実行。

コマンド（<選択ファイル>は上記のgit ls-files条件。ファイルリストの実記録は証跡フォルダのHEAD.files.json）。

~~~sh
deno cache --no-config --no-check --no-lock --node-modules-dir=none <選択ファイル>
deno test --no-config --no-check --cached-only --no-lock --node-modules-dir=none --allow-read=<各worktree> --allow-run=node --allow-env --reporter=pretty --junit-path=<証跡xml> <選択ファイル>
~~~

--no-configは設定の自動読込を避け、--no-checkはruntime試験を型検査で打ち切らないため。--no-lock/--node-modules-dir=noneは製品変更を避ける。readを各worktreeに限定、run=nodeは既存workflow validator、allow-envは最小環境用。通常はネット権限なし。compositionは既存H5 wiringの --import-map=supabase/candidates/postona_threads_auth_runtime/wiring/deno.json を追加、loopbackは --allow-net=127.0.0.1 のみに限定して別実行。A/B各composition 6/6、loopback 10/10 PASS。

Nodeのroot/admin npmは npm ci --prefer-offline --no-audit --no-fund（いずれも成功）。Node（同じ6ファイルを全HEADで実行）：

~~~sh
node --experimental-strip-types --test --test-reporter=tap apps/admin/src/lib/admin-context.test.ts apps/admin/src/lib/brand-boundary.test.ts apps/admin/src/lib/brand-query-isolation.test.ts apps/admin/src/lib/selected-brand.test.ts scripts/kabumori-ai-models.test.ts tests/node/auth-provider-enrollment.test.mjs
~~~

Node FAILなし、取消・TODOなし。

## 独立模擬比較

同一の合成fixtureで各HEADのexecuteAiRequest（maxAttempts 3と1）、classifyHttpError、isValidTransportPolicy、SupabaseLedgerBudgetGuard.reserve、generateBrandPostを直接呼び、外部fetchをすべて模擬関数に渡した。3HEADすべて完走。加えてaccount-delete/http.tsのxOutcomeOfへunknown件数2・合成snapshotを含む成功応答を渡し、全HEADでdoneのみを返すことを測定。結果はBEHAVIOR-DIFF.mdに記録。実課金0。

## NOT_RUN

- Deno型検査、DB/PG17・migration適用、実OAuth、実SNS、有料API、実機、DB利用ローカル統合スクリプト。
- 試験対象以外のPOSTONA専用UI/予約、運用自動化、管理Webのbuild。新規実環境の設定・利用者分布・ACLの実確認。

生ログ・JUnit・選択ファイル一覧・独立fixture観測値は /private/tmp/postona-h4-shared-ai-regression-20261221 に保存。
