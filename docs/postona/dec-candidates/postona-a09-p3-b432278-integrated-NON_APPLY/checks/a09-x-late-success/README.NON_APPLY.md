# POSTONA A09 X 日次の後着成功

隔離Aの合成・非退会アカウント専用候補。既存の起動、送信締切、通常予約、完了、旧X監査、Threadsは編集していない。既存終端と開始は保持し、後着成功の独立証拠をG3の別台帳に追記する。

| 境界 | 固定根拠と候補 |
|---|---|
| Common Stop owner | `3f2c34f784674dc1665b533379cce51f01055a38` の `daily-a09-common-ledger-forward.NON_APPLY.sql:39–94,321–369`。元試行・permit・開始XIDを持つ確定行と既存finishの共通行ロックを根拠にする。候補 `postona_common_stop.daily_ai_reconciliation_context_v1(uuid,uuid)` は歴史的な元行を同じロックで取得する。後着と通常完了の競合判定・追記は同じ取引で必要。 |
| G4 owner | `c0e9d005f8a6c97f86539c8a22417f71685ceec5` の `personal-daily-a09-start-reader.NON_APPLY.ts:55–69,139–171`。既存は開始の独立読取。ここから借りるのは別物理接続・RR READ ONLY・自身のスナップショットと可視性の契約。候補 `private.postona_x_daily_result_evidence_read_v1(uuid)` は元試行のみ受ける。投稿ID・本文を引数から採らない。実G4の歴史的capture発行元とLOGINは未採択。 |
| G3 owner | `9efd91bfc64fd5eb3c4b666f56d58617c5eff61c` の `60-g3-history-forward.NON_APPLY.sql:203–213,299–350,357–385`。一覧と詳細が同じ投影を利用する。候補 `private.postona_x_daily_reconcile_v1(uuid,uuid)` は元試行・証拠IDをセレクタとして扱う。G3の追記台帳に、受理される証拠は元試行ごとに最大1件、競合は別に保存。投稿IDは未送信状態や他の投稿IDに優先しない。 |

固定 `90661ccf9e4797ea0fdd24ec478d17e3531eb603` と親 `d6b2a7e5a42eac789c6c518c54514542e27f7ab7` の開始ACK・元終端の契約に従う。元終端が結果不明のままで、独立して確認したprovider 201のcapture・投稿ID・capture XID・元の本文/intentハッシュ・本人/workspace/アカウント/同意/接続世代・元の時刻が一致したときだけ遅延成功を投影する。証拠の読取は停止後も可能。記録されている応答時刻には既存の `startedAt <= responseReceived < closesBefore` を適用し、証拠の読取時刻を元の応答時刻に使わない。

合成一覧・詳細は同じ関数で元予約IDに `synthetic_published` を投影する。既存の通常履歴は正式なG3読取正本を採択後に結線する。再送、発行、枠消費、枠返却の入口は含まない。

## レビュー 7579335170 の対象2点

- 独立G3読取は、今回の追記をステージした物理接続・LOGIN・トップレベルXIDと、型付き `commit_unknown` が一致した場合に1回だけ実施する。確定拒否、通常例外、結果または取引証拠の不一致は `unknown` を返し、読取は行わない。重複など追記なしの操作で応答を失った場合も `unknown` とし、過去の受領を今回の新規確定扱いにしない。既存の受領と履歴は保持する。
- G3の行は元の照合対象20項目、応答のマイクロ秒時刻、HTTP状態、captureと証拠の識別子・ハッシュ、今回のwriter XIDを正規化した列で保持する。G3から返る列をTSの `readJournalReceipt` で復元し、元の証拠・確実性と一致する場合のみ今回の決着とする。SQLの `xid8` / `bigint` は丸めない文字列として受け取る契約。readbackと履歴投影でG4を再度呼ばない。

## 採用前の条件

- G4 ownerが元試行に結び付けた独立capture正本と、G3 writerが同一取引で参照できる不変の引継ぎ証拠。G4読取はG3の接続から呼ばない。
- Common Stop ownerの正規の元終端読み合わせと、既存完了も同じ開始行の下で遅延証拠を判定する契約。現候補の並行試験は合成アダプタで順序を検証したもの。既存SQLの完了入口は編集していない。
- G3 ownerの追記と、本人一覧・詳細が一致する同一スナップショットの正式投影、独立readbackの役割・接続・実効ACL。実行用の各LOGIN・証拠源は未確定。
- `sql/` は所有者別のNON_APPLY入口・追記形と実行閉鎖。G3での遅延判定・追記と履歴接続は本候補の合成コードにあり、未採択のSQL内部のproducerは未接続。実DB/RPC・PL/pgSQL実行・実効ACL・実送信は **NOT_RUN**。実行は **HOLD**。

```sh
DENO_DIR=../deno deno test --cached-only --no-remote --no-npm --no-lock --deny-env --deny-read --deny-write --deny-net --deny-import --deny-ffi --deny-run --no-config checks/a09-x-late-success/reconciliation_test.ts
```

再演時に必要な変更外の共有ファイルは `checks/a09-x-single-terminal/transition.ts`（`PINS.NON_APPLY.json` の `single_terminal_model`）のみ。TSとテストは外部依存を取得しない。レビューの他の観点は今回の差分対象外。
