# POSTONA A09のP3 committed応答確認

**HOLD / NON_APPLY。** 5969295の固定レビュー書庫（SHA-256 `ab25eb1b77169cb59bbb31985de4c89c959484b70452a6f360c67b11380a6de8`）を検証し、同梱replayの8ファイルから独立base `de67d20e0affd545cf4e040d01ffb33ffc7aab17` を作成。候補は `2a43172b631d269409278f4bf8514741ffb9f78d`。レビュー時のGit履歴とは独立の作業コピー。変更箇所はreconcileのcommitted分岐と、その実入口を呼ぶ合成試験のみ。

- 決定前のappend失敗を取引アダプタが捕捉し、resolutionなしのcommittedを返すと、元の書庫では `undefined` を再現。修正後は `unknown`、独立読取0、追記再試行0。
- 正式な型のCOMMIT応答不明を模擬し、独立G3読取が例外を返す場合は `unknown`、同じXIDへの読取は1回、追記再試行0。
- 取引ポートが非同期に一般例外を返す場合は `unknown`、独立読取0、追記再試行0。
- Deno 2.9.6で型検査を含む無通信試験12件がPASS。内訳は既存9件とP3新規3件。

`DIFF.patch` は同梱replayのルートから適用する。独立コピーで適用し、変更した2ファイルの候補バイトを照合済み。SQL、write_xid、実DB、実運用でのアダプタ採用は対象外。
