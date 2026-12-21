# AutoReview 7667018468 の M1 修正資料

基点 1144bf5b70586e220a032e98a5e25870e1762a03。候補SQLとWorkerは変更していない。
必要な信頼アンカーは既存書庫 postona-x-issuance-recovery-e7f7c10-p2-NON_APPLY.tar.gz。
SHA-256 6df7964cf43ec4fc95b01fbfdf2aad8deefb960f4cdd39e30fe6121ab2e4f31f。
同書庫の raw-sources を連鎖原本の検査入力にする。書庫は独立入力として別途指定する。

候補の差分bundleは基点1144bf5と組み合わせて復元する。候補ツリー上で下記を再実行できる。

    python3 -B sql/x-issuance-recovery/verify.py --trusted-sql-archive "$trusted_e7f7c10_archive" --verified-sources "$raw_sources"
    python3 -B sql/x-issuance-recovery/verify_inputs_test.py "$raw_sources" --trusted-sql-archive "$trusted_e7f7c10_archive"

HOLD / NON_APPLY。stage09 と定刻の原本、正式owner経路、実効ACL・静止証跡、物理PG17は未確認。
既存書庫・レビュー登録は変更していない。SQL適用、GRANT、外部送信は NOT_RUN。
