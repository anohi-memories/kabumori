# A09 X claim 応答不明の再発行防止

**NON_APPLY / HOLD**。A09 Worker のオフライン候補に `runBoundA09XClaimJob` を追加。固定済みの native Worker `runIsolatedA09LibpqWorker` と送信開始入口 `runBoundA09MockJob` は従来の start ABI のまま。この候補は合成ポート以外を拒否し、生成・枠消費・送信開始を呼ぶポートを持たない。既存run、復旧run、新規claimの正常 ACK は異なる結果型で、いずれも送信許可を返さない。

## 固定原典

- 上流依存確認 `84bff64e28a989fc63b1632164947cfb8cd57ffd`。G3 stage 13 は blob `0a99e23245ed81c3bf608f75d558571ae949b5bc` / SHA-256 `5a34d4c2c7a092f27020c3ce7c6f1af85177b0a2d8615ea4556d87fac6a2382b`。40–69行の INVOKER `private.postona_ai_personal_daily_claim_v1(uuid)` が G5 定刻バインド UUID を受け、既存と新規未確定を区別する。claim LOGIN 定数は未設定。
- G5 stage 09 の候補 `private.postona_x_claim_committed_read_v1(uuid)` は blob `95b59c8662cdfb89e0b9f676021a5894a6a742b8` / SHA-256 `45637b4550d6e0fec568a935538e2ca6282d4dddc489fb410655257695019d3c`。今回の固定入力に raw 本文と正式 reader の配線は無い。stage 12 のレビュー投影では同じ claim LOGIN の READ COMMITTED / read-write から既存行を読む。これと COMMIT 応答不明時の独立読取は別の入口。
- Worker の原典は `c0e9d005f8a6c97f86539c8a22417f71685ceec5` の既存レビュー書庫（SHA-256 `c6ccad0c4ede3e24c98db71c074cdb280792f369de74327cdf415f1bb69c7ab7`）。Worker blob `c45078e4ef62fecedfe26ca00349c2536c7066da`。180–233行付近の native libpq は start SQL `private.postona_ai_pg17_x_start_v1(uuid,uuid)` とその COMMIT 専用。claim ACK への代用はしない。再利用する `matchesIndependentReceiptRead` は同一 DB、別 PID、RR READ ONLY、XID の committed/可視性を比較する。独立ベースとローカル import のフルピンは `BASE-SOURCE-PINS.tsv` に収録。

## 入口とテスト

- 通常既存の行は元キーと行を確認してその場で返し、独立読取を呼ばない。
- 当該新規 claim の途中行と元キーがあり、信頼境界の型が COMMIT 応答不明を明示した場合に限り、同じ定刻バインド UUID と当該 claim トップXIDの読取を一度だけ求める。共有生成受領の発行 XID は使わない。別LOGIN・別PID・別接続IDと、照合先行に保存された claim XID、全返却項目、確定と可視性を確認する。欠落・例外・不一致は unknown。明示的拒否や普通の例外から復旧は起動しない。
- 合成入口で各試験の claim 呼出は最大1回、独立読取は最大1回。生成・再発行・枠消費・開始・送信の試験ポート呼出は0件。外から新しいジョブを立て直す挙動はこの入口の範囲外。

```sh
dir=supabase/candidates/postona_ai_personal_save
deno test --no-config --no-remote --cached-only "$dir/personal-daily-a09-x-claim-recovery_test.ts"
deno check --no-config --no-remote --cached-only \
  "$dir/personal-daily-a09-worker.NON_APPLY.ts" "$dir/personal-daily-a09-x-claim-recovery_test.ts"
```

実行には固定 stage 09/12/13 と DB 上の元バインド・保存 claim XID、claim 接続が生成する同一物理取引の真の COMMIT 証跡、別LOGIN/物理接続・実効ACL・RR READ ONLY の reader が必要。作成・再発行を制約する既存の正式 DB 条件をこの合成候補から推定しない。G5 → Common Stop → G4 → G3 の順序を扱う SQL を変更していない。実DB、SQL 実行・適用、権限、実SNS、正式な Worker 結線は NOT_RUN。
