# POSTONA A09 P3(b) UUID表記とstart_epochの照合

**HOLD / NON_APPLY。** 基点 `7661f04d2d625515cdb6ee5adb896dece6cf5cf5`。5969295と保存済み2a43172、ccf7b2b、7661f04の書庫・差分を別コピーで読み戻し、固定ツリーと一致。候補 `b432278e7c1c7b171c11146c2e56e1fd35566845` はTypeScriptのコントローラと試験のみを変更する。

- 固定G3の03 DDLでUUIDと確認した列は `attempt_id`、`permit_id`、`reservation_id`、`owner_id`、`run_id`、`occurrence_id`、`consent_id`、`stop_instance_id`、`evidence_id`、`capture_id`。ハイフン位置・ASCII 16進・36文字が正しい場合にだけ小文字の正規形へそろえる。入力セレクタ、G4証拠、同一元試行、既存受領、独立G3読戻しを境界で照合する。workspaceやaccountなど文字列の比較は従前どおり。
- 固定G3の `start_epoch` はbigint、固定Common Stop `3f2c34f7` の `stop_epoch` は非負bigint。0〜9223372036854775807の正規十進文字列だけを受け付け、範囲確認にBigIntを用いる。値は文字列のまま等値照合する。符号・先頭ゼロ・指数・空白・数値型は拒否。
- 元のコードで追記1件・独立読取1件のあと `unknown` を再現。修正後、同一UUIDと今回の追記XIDなら `accepted`、同じ証拠の再照合は `already_recorded` で追加追記0件。不正なUUID表記・別値・epoch不一致は追記0件、試験が監視した送信呼出0件。
- Denoの無通信試験16件（既存13件、新規3件）、P3(c)の静的・契約試験6件がPASS。元結果の再送や別XIDの誤照合を防ぐ回帰を維持。SQL・owner・ACL・実行ゲートは基点どおり。実PG17・SQL適用・実効ACL・実送信は **NOT_RUN**。

`DIFF.patch` は固定 `7661f04` のreplayツリーに適用する。変更したTypeScript 2本を独立コピーで復元し、候補バイトと比較した。
