# 候補SQLディレクトリの列挙

基点 f4da0cc08d3581ef4b91092a8b17ff0b4b75e782。既存候補のSQLはそのまま。
BASELINE.log は基点の実CLIにコメント1行だけの余分なSQLを置き、終了コード0を確認した記録。
CONTROLS.log は新候補の実CLIで同じファイルを拒否した結果と、既存回帰を含む対照。

展開ルートで、既存 e7f7c10 の固定書庫
postona-x-issuance-recovery-e7f7c10-p2-NON_APPLY.tar.gz
（SHA-256 6df7964cf43ec4fc95b01fbfdf2aad8deefb960f4cdd39e30fe6121ab2e4f31f）
を元のバイトのまま別入力として指定する。既存の raw-sources を参照する。
次の2コマンドは読み取りと一時前処理のみ。

    python3 -B sql/x-issuance-recovery/verify.py --trusted-sql-archive "$trusted" --verified-sources "$raw"
    python3 -B sql/x-issuance-recovery/verify_inputs_test.py "$raw" --trusted-sql-archive "$trusted"

上記書庫や他枠の資料をこの書庫に入れていない。stage09 正式原本に関する対象範囲は STAGE09-EVIDENCE.log。
実 PG17、SQL 適用、実効ACL、所有者経路、ロール、共有受付、外部送付、merge/deployは対象外。
