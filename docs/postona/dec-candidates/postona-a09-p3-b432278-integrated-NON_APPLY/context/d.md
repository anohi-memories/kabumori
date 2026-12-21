# POSTONA A09 P3(d) 新規quarantineのCOMMIT応答喪失

**HOLD / NON_APPLY。** 固定書庫5969295と保存済み2a43172・ccf7b2b差分の指紋を照合し、別コピーを `ccf7b2b299ca64e2ee3a9b582ebba3e61fa9cf4b` のGitツリーへ復元。候補は `7661f04d2d625515cdb6ee5adb896dece6cf5cf5`。変更は結線試験1件だけ。

未送信確定済みの元試行に矛盾する成功応答証拠を与えて、実コントローラ `reconcile` に新規quarantinedを追記させる。追記COMMIT応答喪失を模擬した結果は以下のとおり。

| 合成ケース | 結果 | 今回の追記 | 独立読取 |
| --- | --- | ---: | ---: |
| 正しい独立接続・今回の追記XID | quarantined | 1 | 1 |
| 古い書込XIDのquarantine、別COMMIT XID、行なし、別接続・別LOGIN | unknown | 各1 | 各1 |
| 正例後の同じ入力による明示的な再照合。旧quarantineはあるが新規追記なし | unknown | 0 | 0 |

全ケースで元の予約IDによる通常履歴の一覧・詳細はuncertain。両APIと履歴への追加書込みは変更しない。G4読取、共通取引、追記・独立読取の厳密なイベント列を照合し、追加追記・自動再試行0を確認。試験で監視した送信用fetch呼出も0。実送信は **NOT_RUN**。

Deno 2.9.6で差分試験1件、既存12件を含め計13件PASS。物理COMMIT、実PG17、SQL、実SNSは **NOT_RUN**。コード・SQL・実行ゲートは基点と同一。
