# POSTONA A09 P3(c) 照合受領のwrite_xid

**HOLD / NON_APPLY。** 基点 `2a43172b631d269409278f4bf8514741ffb9f78d`、候補 `ccf7b2b299ca64e2ee3a9b582ebba3e61fa9cf4b`。固定5969295書庫と保存済み2a43172差分から復元した8ファイルが基点と一致することを確認した。

固定DDLの `private.postona_x_daily_reconcile_v1(uuid,uuid)` はwriter未設定のまま拒否しており、正式な追記入口は未接続。元の受領表 `postona_x_resv.a09_x_late_result_journal_v1` に限定し、既存トリガー関数のINSERT分岐と `BEFORE INSERT FOR EACH ROW` トリガーを追加した。新トリガーは `ENABLE ALWAYS`。明示されたNULL・現在のDBトップレベルXIDと一致しない値は `42501` で拒否し、欠落時は既存DEFAULTを使う。既存のUPDATE・DELETE・TRUNCATE拒否、列、owner、REVOKE、元XIDの除外、独立読取の照合は差分なし。

- 固定DDLとの厳密比較とXID契約モデルの6試験がPASS。元DDLとNULL安全でない比較への差し替えを静的に拒否。
- ecpg 17.11で外形13文を確認。SQLの実行やPL/pgSQL本体の意味解析は行っていない。
- Deno 2.9.6の無通信回帰12件がPASS。独立読取が今回のwrite_xidと一致する場合に限る既存経路と、再試行なしを維持。
- 実PG17の接続、SQL適用、トリガー動作、実効ACL・writerは **NOT_RUN**。この差分は操作承認や正式writerの採用を与えない。

`DIFF.patch` は5969295の同梱replayに保存済み2a43172の差分を加えたツリーを基点とする。無加工DDLを別コピーに保持し、`python3 -B checks/a09-x-late-success/test_write_xid_contract.py --baseline "$BYTE_VERIFIED_BASELINE_DDL" --ecpg /opt/homebrew/bin/ecpg -v` で再検査可能。
