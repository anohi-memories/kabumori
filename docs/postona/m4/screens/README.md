# M4a Simulator 撮影

iPhone 18 Pro・iOS 27.0、専用 Expo Go QA で全4画面を撮影。合成データのみ。最終 XCTest は 1件 PASS。10キャプチャのうち「失敗」と「確認中」は同じ画像（SHA256一致）のため、9枚を保存した。すべて未加工の PNG。右上の青い歯車は Expo Go 標準の操作ボタンで、見本表示の右側に避けている。

| 画面 | 画像 |
|---|---|
| ホーム（運転中・未設定） | [01 ホーム](01-home-running.png) |
| 設定（テーマ・口調・回数） | [02 設定](02-settings.png) |
| 投稿時刻・同意・停止方法 | [03 同意](03-settings-consent.png) |
| 予定・送信中・投稿済み | [04 予定・履歴](04-history-scheduled.png) |
| 失敗・確認中・生成されなかった・取消済み | [05 投稿結果](05-history-failed-checking.png) |
| 全体停止・個別停止／再開 | [07 停止](07-stop-paused.png) |
| OFF（再同意が必要） | [07b オフ](07b-stop-off.png) |
| 要再接続 | [08 再接続](08-home-reconnect.png) |
| 未確認・X投稿枠不明 | [09 未確認](09-home-unconfirmed.png) |

画面の採用・言葉や配置の判断は友也さんに返す。各試験と画像の SHA256 は [RESULT.json](../RESULT.json) に記録する。
