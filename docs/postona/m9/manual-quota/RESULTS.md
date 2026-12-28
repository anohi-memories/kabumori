# SQL 21　手動Xの1日枠の返却

- task_id: postona-h1-manual-quota-release-20261227-26
- 推薦モデル Codex Sol（極高）。返却先はくろちゃん（POSTONA設計責任者・Claude Code）。完了コード C1。
- 設計89 v1.0 §2。合成試験用のローカル候補。production_permission は NO_GO。
- 関数の全文は [21_m9_manual_quota_release.sql の 40 行目](../../../../supabase/candidates/postona_ai_v2/21_m9_manual_quota_release.sql#L40)、トリガーは [同 64〜72 行目](../../../../supabase/candidates/postona_ai_v2/21_m9_manual_quota_release.sql#L64)。撤去は [down](../../../../supabase/candidates/postona_ai_v2/down/21_m9_manual_quota_release_down.sql)。
- SQL 21のSHA256は `22a1abf02a979cafad0da38d2edb4cb35d7ff82247a65474a29071f961d5bb99`、downは `724ff37fe4943bed4d7a6d6428aa15f85262076c218a6c537093079e26733bed`。

## 最終判定

合成PG17.11、Unixソケット、TCPリスナーなし。サービスの送信と外部通信は0。X送信数はテスト内の関数呼出しを計測。
最終 stable01 では129工程が成功。旧試験の成否はregressionsとfunctionalで別に記録。初期失敗も下の一覧に含めた。

| 項目 | 判定 | 結果 |
|---|---|---|
| B1 | PASS | 01〜21全42本。全権限表を前後に監査。追加はG3所有の関数1個、Xのstatus更新後トリガー1個。4関数の本文ピンを別々に変えると導入拒否。V2とG3の復元差分はどちらも0バイト。 |
| B2 | PASS | 即時・予約各11通りの終了記録に加え、両方で期限切れ、枠確保後のplanned復帰を確認。2コードの送信前失敗は時刻・同じ理由を記録し、再計画は未返却の1行を除去して監査を保持。 |
| B3 | PASS | 認証付きSQL 12でxToday.usedが5→4→5。取り直した1件を確定。6件目は上限拒否。AIを含む残り1枠の競合でも5を超過しなかった。 |
| B4 | PASS | 資格なしの即時失敗で同一リクエストの再実行は同一状態・コード。予約失敗後の再巡回でも取り直し0。両行で偽送信0、資格失敗による枠の純増0。 |
| B5 | PASS | 同じ予約の新しいリースで再取得。既に5件ならPLAN_X_DAILY_LIMIT。日付境界はDB時計を変えず合成行の取得時刻とJST日だけを過去へ移して試験。別日の枠に影響0。 |
| B6 | PASS | 二重finishの後着は権利喪失。返却中の5枠目は確定まで再利用不可。独立した即時と予約の両順、利用終了との両順を検証。18の予約残件判定とその後の再試行も確認。枠のロック待ち失敗は記録も巻戻し、期限切れは結果不明で消費を保持。 |
| B7 | PASS | 合成AIの再計画と送信前失敗でも枠の行全体が同一。Threads予約を別に遷移させ、Xの枠一覧のハッシュは変化なし。Threads上の新トリガー0。 |
| B8 | PASS | 元の判定は合格。許可リスト、ai_run_idの拒否、未返却限定を各々省いた3変異で誤返却を検出。実表で作れない矛盾行は試験用一時表で再現し、対象の実表では保護制約を維持。 |
| B9 | 現行条件PASS・旧原本2件FAIL | 17・18の既存SQL、12の並行読取、20の両入口と合成X、07の現在の接続手順と12の現在の項目リストで合格。原本の差は次表。 |

## SQL 07・12・17・18・20

| 試験 | 成否 |
|---|---|
| 07の06_manual_quota.sql原本 | 20までの環境でも21適用後も、旧Threads登録でsocial_accounts_meta_publish_disabledに抵触。 |
| 07-current | 既存SQLのテスト関数と判定を使い、登録とプランの準備だけ、現行の合成利用者と計画に置換。M2E_MANUAL_QUOTA_PASSを確認。 |
| 12の元のfixture＋functional | 12までの時点でPASS。20までと21適用後の双方で、後発のreconnectSoonがあるため旧項目の完全一致判定で停止。 |
| 12-current / reader-race | 追加済みのreconnectSoonを含む項目一覧で合格。既存concurrency.pyは無改変で待ち合わせ、枠読取、設定変更を含む69判定PASS。 |
| 17・18 | service-end-probe.sql と legacy-deletion-guard-probe.sql は原本PASS。 |
| 20 | 元のprobeを実行時に専用試験先へ複写し、枠の純増だけ各+1から各0へ変更。独自の偽X試験を追加し、98チェック・観測、外部0。400/401/403/429は送信各2回・消費各2件。 |
| その他 | SQL 20に付属する旧SQL 01〜06比較も再実行。01のみPASS、02/03はACCOUNT_NOT_CONNECTED、04〜06は旧Threads準備。21直前・直後の07・12の失敗理由は一致した。 |
| Deno | 通信遮断、指定キャッシュと--cached-only。手動・予約179、AI・承認244、周辺414、計837合格。 |

実機UI、共有DB・本番、外部X・OAuth・有料API、実時計の翌日待ち、他枠担当のW-IR12再固定と独立一式はNOT_RUN。合成PGの表示RPCを確認。
旧入力の補正は試験台だけ。既存関数、原本の試験、サーバー、アプリの変更は0件。downは新しい返却を止め、既に返却した履歴は書き換えない。

## 原本一覧

保存先 `~/Developer/postona-pg17-runs/h1-manual-quota-release-20261227-26/`。一時DBと専用ソケットは全件で破棄済み。下表のPASSは各時点の試験台が完走した印。途中の試験は判定範囲が狭く、最終の機能別判定は上表を使う。

| RESULT.json（保存先からの相対位置） | 状態 | SHA256 | 補足 |
|---|---|---|---|
| `smoke01/runs/run-0twr9pe5/RESULT.json` | FAIL | `a7251970241194b4fe6ed95e0be8219b4fce031b0672d809a838c9d0c79d4782` | SQL 20の旧期待値が未送信でも枠を消費と判定。差分を再現。 |
| `reg01/runs/run-ufby632m/RESULT.json` | FAIL | `25e619945d79b42b3981c3c405a2a7d0e8516bfc36622c4e16933df888ae3555` | 旧07の接続前提で停止。各試験を独立したトランザクションで比較するようにした。 |
| `reg02/runs/run-1vzt43qt/RESULT.json` | FAIL | `edad8f5f1b5a99d827228923344cc523b67fe112f77d77fbc3dc52763a86a8f6` | 試験の実行ロールがAPI。12の閲覧は本人ロールへ修正。 |
| `reg03/runs/run-z5gk0ckn/RESULT.json` | FAIL | `eb7f92e94d9b7e1d5bce8d84ba0732f7a0afe52048e1e47761ff562617ce24fa` | 合成API通過後の試験後処理でPythonの名前解決に失敗。 |
| `paths01/runs/run-dff1s28w/RESULT.json` | FAIL | `34344ac8da5b5dee4d8e81fa382e14813ba03db81806150ee9fc1bbc39143f2f` | 残枠試験内でヘルパーとテーブル名が衝突。変数名を分離。 |
| `paths02/runs/run-110i1znu/RESULT.json` | FAIL | `c6937709fe6e8431b795bfa63ce807d93d527c8a6fe5748dd70f9cc3bc1f50aa` | 内部関数の直接呼出しを既存ACLが拒否。正式なrelease_unsentを使用。 |
| `paths03/runs/run-vwnku2o3/RESULT.json` | FAIL | `98da93097ffb0e0573d303bc3f8a2862cc2aed8593ed15f7495f4e2b59eac0b2` | 合成枠の検査後、Pythonで後処理の名前解決に失敗。実行スコープを修正。 |
| `race01/runs/run-my98119t/RESULT.json` | FAIL | `8970949d63905bc2e7d74a1641a092b55ac5f8d847dcfb29cc7ea7a19df1a591` | 同じ予約日の合成行が予約容量を超過。次の日に分散してから合成時計を進めた。 |
| `race02/runs/run-4lzkdza3/RESULT.json` | PASS | `84ea0847a26830c989f5506da8c4de9bdb2a25d557ca8f15f18791f0357cf850` | 即時・予約の終了表、競合、AI行、SQL 20経路。 |
| `end01/runs/run-61h8sl_v/RESULT.json` | FAIL | `9d9c468390989430e2daf5d5a1e47c3c435276d94d28ba735c70fd31c2c484e9` | 試験補助内のuuid4再importが先行参照を隠していた。局所importを除外。 |
| `end02/runs/run-yt2do0rz/RESULT.json` | FAIL | `914ab668c522d2b7e930e213945fc38fd479674ed90089e6b7c8b53db2dbcdee` | 未整理の手動行を18が保留。正式な残件コードを先に確認する試験へ変更。 |
| `end03/runs/run-wpigi11p/RESULT.json` | PASS | `99cd2551d585a3ed9f3802cf793c5f4516febc1869df25252e2dc45af6350e7a` | サービス終了の競合両順、3変異、AI行保持。 |
| `adapt01/runs/run-filvw_e8/RESULT.json` | PASS | `f365b9457b7caa77b1b446faf2a1178ec98ea4e364228b9068131ee1d55f1c3a` | 07・12の現行条件版で既存の判定を実行。2件ともPASS。 |
| `fence01/runs/run-0jvdbwem/RESULT.json` | FAIL | `92835e4e8e91589448b7e26ca83e2b3a1974537c56eda84a9e94de3260142c9d` | 合成日付が先行ケースの有効枠に重複。分離した日付を使用。 |
| `full02/runs/run-l1qv658s/RESULT.json` | FAIL | `12208f47cf45f401954c9c1d43bc31bb6cb5c68a4bc56b46075dd42a10fed1aa` | 合成Threadsの遷移でリースを保持し既存CHECKが拒否。終了時の値を整合。 |
| `full03/runs/run-y6dmjou6/RESULT.json` | FAIL | `b0a6e72c46b13519448af5bb67be0fa47c450eab6e63c3183e0d268ff651ed40` | 試験で作ったThreads行があり終了の再試行を拒否。両側の合成行整理をロールバック内で確認。 |
| `service02/runs/run-nzdqkptw/RESULT.json` | PASS | `e9dc02537d568c1be5e7d24fa55745bf1180d677db09e18963f50cf945f63424` | 前提4関数の不一致、Threads、SQL 18の拒否・再試行。 |
| `read01/runs/run-45f618tm/RESULT.json` | FAIL | `88db298a0001c0d781b677bad22bcecf56780af78162edc5c6da00fbfdd847fd` | 12の並行試験が同一合成セッションを先に確定。後続fixtureと競合しG3の撤去保護が合成2行で拒否。 |
| `read02/runs/run-u6_bdazf/RESULT.json` | PASS | `16b88c2179fa75c32d574bbaeedcd64b96c51747ee43a41f47d187e11cdcf0cd` | 12の試験順を分離し、この試験の合成残件のみ片付けて往復差分0。 |
| `stable01/runs/run-nl7jmmah/RESULT.json` | PASS | `36951fa5b1d4d67888d0fe5bf1a094de59a10acf71c08fb5459a658d03683b7a` | 最終。旧SQLの前後対照、全21本、枠表示・上限、両経路、競合、変異、後片付け。 |

## 第27件　手動Xの回帰試験

`postona-h1-manual-quota-regression-20261227-27`。設計93 v1.0。第26件の原本と判定は上に保存。以下の表は今回の実行だけを扱う。

### 再実行

リポジトリのルートで、次の1命令を実行する。

```sh
docs/postona/m9/manual-quota/run.sh
```

- macOS の zsh、sandbox-exec、Python 3.9 以上、既存のローカル PG17 試験台、Deno と指定のキャッシュが必要。
  `H1_LOCAL_PG` は、確認済みのローカルドライバー `pg/package.json` を含む node_modules ディレクトリに事前設定する。
  W-IR12 用に legacy.py の THREADS_REV も手元の Git に必要。元の manifest の全行を SHA256 で検証する。
- Deno の check と run はキャッシュ限定。OS で外部通信を遮断する。PG は合成行だけの Unix ソケット専用。
  毎回独立した保存先を作り、07、20、21 の順に前のクラスタの破棄を確認して進む。JST 23:50〜00:09 は開始不可。
- 冒頭の H1 evidence が実行ごとの保存名。summary.json に各 RESULT.json の相対位置と SHA256 を記録する。
  末尾の H1_ALL_PASS は各試験台、復元、停止・破棄、契約別の期待値をすべて確認した印。
- run_full は through までの up/down の対だけを実行先に複製する。後続版は main の番号列に追加し、
  その世代の候補本数・期待権限・枠の契約と必要な回帰を独立に指定する。20 と 21 の対照は残す。

### 原本と現行版

- 07 原本 `06_manual_quota.sql` は W-IR12 の 01〜07 適用時に合格。手順33の旧 Threads 007 はローカル固定版で再現。現行版は `sql/07-current.sql` で統合環境の利用者と連携済みアカウントを使う。
- 12 原本 `m4/readers/fixture.sql` ＋ `functional.sql` は W-FULL の 01〜12 適用時、13 の直前に合格。現行版は同じ fixture と `sql/12-current.sql` で、15 からの reconnectSoon も含めて項目を照合する。

SQL 21 では上の現行2本、17・18、読取競合、偽X、使用数の表示、権限、履歴、日付境界と一括復元を確認。
M8 の functional は旧入力が統合環境でどう失敗するかを比較する。01 は成功、02〜06 は失敗。
対象の前後で結果とエラー指紋の一致を要求する。旧入力の失敗件数は合格数に含めない。

### 変異の判定

一時表に実際のトリガー条件と関数を複製し、各試験をロールバックする。無改変時は失敗0。
変異時は検出ラベルの完全一致を求める。SQL 20 側でも実際に21を導入しない状態を別に流す。

| 壊した箇所 | 失敗すべき判定 |
|---|---|
| 21 のトリガーなし | permit、remove |
| 許可コードに X_REJECTED_429 だけを追加 | code |
| 更新前後の ai_run_id 検査を除去 | ai、ai-return |
| 未返却条件を除去 | once、once-return |

### 判定と証跡

| 項目 | 判定 | 内容 |
|---|---|---|
| B1 | PASS | 新規PG17.11で2回。各回07、20、21の順に 10 / 120 / 127 工程。01〜21の上げ下げ42本、V2 と G3 の差分は各0バイト。停止・データとソケットの破棄を確認。 |
| B2 | PASS | 07・12原本の同一内容を導入時点で確認。SQL 21 では現行版を実行。 |
| B3 | PASS | 必須3種と未返却条件を外した追加1種を2回とも検出。無改変の対照は合格。 |
| M8 | PASS | 20 は 89 件、21 は 99 件。即時と予約の送信前失敗による増分は20で各1、21で各0。 |
| M9 | PASS | 即時・予約22通り。5→4→5、6件目拒否。二重終了・未確定の返却・競合・再取得・利用終了の順序両方。AIとThreadsの対象外の枠は不変。外部送信0。 |

legacy01 は旧権限表との不一致。W-IR12 用の権限表に合わせて legacy02 で合格。pilot01 の21は試験側の json 未読込で停止。pilot02 は07後にローカルの空き不足を検出、20の開始前に停止。空き待ちを加え、pilot03 で一式完走。タイムアウトによる失敗は0。
最終の confirm01 と confirm02 はそれぞれ別の空の保存先で run.sh を実行した。
NOT_RUN は実SNS・実認可・共有DB・本番・有料API（合成限定）、実機・他枠の独立試験・旧単体の全機能試験（範囲外）。
本番許可は NO_GO。

ローカルの postona-pg17-runs からの相対位置。原本は全15件。途中の PASS には最終版未満の範囲も含む。

| 実行 | RESULT.json | 状態 | SHA256 |
|---|---|---|---|
| legacy01 | `h1-manual-quota-regression-20261227-27/legacy01/runs/run-x3o10c_m/RESULT.json` | FAIL | `2f2d7ae8fb4961b0880d36cf6a0fb2e0f87466995254c8eeae83ba289fac5eac` |
| legacy02 | `h1-manual-quota-regression-20261227-27/legacy02/runs/run-q0kn9tl8/RESULT.json` | PASS | `8fcc34643e2866a0ad3188009a3002dff7e46153c9ec42fab3e7e3f6be7f74cb` |
| pilot01 | `h1-manual-quota-20261228-073522-34907/sql07/runs/run-oj7mfr6x/RESULT.json` | PASS | `eb88b3dd552fc2f8918783b36857cf45bf00efc1fa18a2bedd2e452b4bf5a15c` |
| pilot01 | `h1-manual-quota-20261228-073522-34907/sql20/runs/run-mdpucf_m/RESULT.json` | PASS | `6d9f70ad7450cb3986579cd13243a3ef0b5fb124773d6b3fec8441d86b412014` |
| pilot01 | `h1-manual-quota-20261228-073522-34907/sql21/runs/run-nzoihknl/RESULT.json` | FAIL | `64de382d3eee1767ff94ef39252b84815dc68469566d5b10e491fdce487ad36f` |
| pilot02 | `h1-manual-quota-regression-20261227-27/pilot02/sql07/runs/run-5k6ycksg/RESULT.json` | PASS | `7ab810f859021bce674cdef19a0cb296ad93f225c92d1843a5379667e4eb3013` |
| pilot03 | `h1-manual-quota-regression-20261227-27/pilot03/sql07/runs/run-qfpwli_x/RESULT.json` | PASS | `17b9ac688f8aaff3aa85016934cbb36226b35e70a16365495bd491c665aa2f4b` |
| pilot03 | `h1-manual-quota-regression-20261227-27/pilot03/sql20/runs/run-dwy4mov5/RESULT.json` | PASS | `1e7aa3d156aae0f58ee6a87d23c8c07a0bb9be0d7e1cc861a9add7fcc1885cc5` |
| pilot03 | `h1-manual-quota-regression-20261227-27/pilot03/sql21/runs/run-45v1qubl/RESULT.json` | PASS | `53a8a5a166a8dc42810ac3537b11539d4b544d1faf5a4dc32f545ab868aedc73` |
| confirm01 | `h1-manual-quota-20261228-074543-62377/sql07/runs/run-d5itypdl/RESULT.json` | PASS | `37494562e37352bc3e1e953356c256bc233b3f624e3b066ea1028868f2b57ec3` |
| confirm01 | `h1-manual-quota-20261228-074543-62377/sql20/runs/run-0wx61dtn/RESULT.json` | PASS | `dbb9814952d5f2fe86753df824f76a29aeca33b49ddc34b475694ce9346089e1` |
| confirm01 | `h1-manual-quota-20261228-074543-62377/sql21/runs/run-kcdxr6yx/RESULT.json` | PASS | `ae6c256ca4e045263205e62b330ba63f91bd847039b26f298b707cd8a9726836` |
| confirm02 | `h1-manual-quota-20261228-074851-71583/sql07/runs/run-_9km5btj/RESULT.json` | PASS | `fb89f315e7204a60be68e87ad4599685a02789c764c2fdea441859fd32783e35` |
| confirm02 | `h1-manual-quota-20261228-074851-71583/sql20/runs/run-qww92482/RESULT.json` | PASS | `682ec58256b53f0e4df72263ff50627d769d10b9d6120a37aa3ac8bb31cb966f` |
| confirm02 | `h1-manual-quota-20261228-074851-71583/sql21/runs/run-9yfqvzfk/RESULT.json` | PASS | `1b7bb6dd1d2d6e7155dd376d317439a738bac83e9ae62d37ef99c080641588e5` |
