# H2 第29件｜Threads 手動予約のローカル検証

原本は ~/Developer/h2-threads-reservation-delivery-20261228-29/runs/。各行のパスはその配下。全件で停止・データ領域・ソケット破棄を確認。PASS はその時点の範囲のみ。先頭2件は準備、途中の失敗を含めて記録。

| 原本 | 結果 | 範囲・原因 |
|---|---|---|
| run-zy7ei5rq/RESULT.json | PASS | 準備・導入のみ |
| run-9_7oxcy7/RESULT.json | PASS | 準備・導入のみ |
| run-uhrez2qv/RESULT.json | PASS | 初期の時刻到来経路 |
| run-bspeja0n/RESULT.json | FAIL | 合成データ作成時にプロバイダ直接変更を拒否。更新中の合成行を使用 |
| run-wm4ehhnx/RESULT.json | FAIL | AI行の直接作成が保護対象。既存AI予約作成経路に変更 |
| run-j7vby0o0/RESULT.json | FAIL | 公開直前の残存1分を期限切れとみなした期待違い。既に失効したケースに訂正 |
| run-awmpw3wh/RESULT.json | PASS | 二段・障害 |
| run-00eqonin/RESULT.json | PASS | 世代・AI側の初期確認 |
| run-0a5v6f32/RESULT.json | PASS | 条件除去試験の追加 |
| run-pxuatu51/RESULT.json | PASS | 拒否ケース追加 |
| run-2o6nkdg1/RESULT.json | FAIL | AI開始の前提が停止中。隔離したトランザクションで有効な前提を準備 |
| run-tugqlrw7/RESULT.json | PASS | AI側が手動予約を拒否 |
| run-bemxckp9/RESULT.json | FAIL | 利用終了用の試験データが残存し既存の終了ガードが拒否 |
| run-61chxs9k/RESULT.json | FAIL | 不正なアカウント組合せを外部キーが先に拒否 |
| run-0l79fnp9/RESULT.json | FAIL | 変異試験のロールに権限なし。当該変異は除外し正規経路で確認 |
| run-_7ui9s9_/RESULT.json | FAIL | 終了条件の残存データ |
| run-k9s8d14q/RESULT.json | FAIL | 別の合成利用者にも終了条件の残存データ |
| run-6e22rq7b/RESULT.json | FAIL | 終了用の引数位置違いで対象行なし |
| run-msq5f6it/RESULT.json | FAIL | 終了用の合成プラン1件が残存 |
| run-z38cbm62/RESULT.json | PASS | 独立した終了用利用者と既存の終了処理を使用。C1〜C6最終確認 |

最終回は Unix socket 限定の使い捨てPG17と偽のThreadsを使用。現行007 SHA256 bcbfe29027537dcc718de008e99c5b2dfe881ea255143d94714548f482d290ca。共用の順番表は変更なし。SQL22まで→23→down→23。直前とdown後、初回と再導入後のschema・roles・databasesはそれぞれバイト一致。workerのみ発行可（対象ロールのACL照合）。

|条件|確認結果|
|---|---|
|C1|同時2処理の合計で取得1・作成1・公開1。次の取得0。同一リースの並行資格要求も成功1。|
|C2|予定前、取消、所有者違い、再接続、利用終了、期限切れ、更新中に公開0。作成後の接続や資格変更でも公開しない。|
|C3|作成後の中断は公開前失敗。公開応答消失は結果不明、記録失敗はリース失効後に結果不明。再送0。|
|C4|手動処理はAI予約を取得せず、有効なAI文脈から手動予約の開始も拒否。X枠とAI開始の増加0。|
|C5|SQL往復差分0。Deno回帰は下記。|
|C6|使い捨てDBの各トランザクション内で1条件ずつ外し、原版0行・変異版1行の差を検知しrollback。lifecycle, worker, scheduled, lease, single, generation の6/6。|

### Deno（オフライン・指定キャッシュ限定）

reg-ai.log 167/167、reg-auto.log 224/224、server596.log 596/596、reg-notices.log 9/9。入口と合成試験の型検査合格。時間制限のあるAI/SNS無応答テストは初回223/224のうち1失敗、単独1/1（39秒）と全体再実行で合格。負荷の影響と整合し、原因の確定はできない。

途中の検査では試験コードの構文と型、環境読取許可、import許可リストに不一致。試験の修正、合成環境、許可先2か所の明記で指定群は合格。指定外の拡大実行では既存の履歴学習テストでTS2339、別のHTTP試験3件は通信遮断で未完。指定外の全Edge合格は未確認。

公開・実SNS・本番DB・実OAuth・課金API・自動起動は対象外。利用終了は残存プラン整理後の終了済み合成利用者に旧予約相当の行を置いて検証。実サービスの終了手続き全体は未実施。
