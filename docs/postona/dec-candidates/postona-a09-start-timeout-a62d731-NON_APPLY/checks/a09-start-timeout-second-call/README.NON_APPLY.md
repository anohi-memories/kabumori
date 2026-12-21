# 開始 COMMIT 応答タイムアウト後の同一予約の2回目呼出

**HOLD / NON_APPLY**。部分検証。隔離Bの原本とowner設計には変更なし。

- 固定 b432278e7c1c7b171c11146c2e56e1fd35566845 のローカル統合資料は、同梱指紋と Git index tree 1bd20ce7e772984991bddc8558a7f7d9eb43424f に一致。reconcile(attempt,evidence,ports) は開始済み試行の結果処理。定刻の予約再取得から開始へ渡す採択済み結線は供給範囲にない。
- 試験は別候補 e7f7c10bc2b25832add115f16b5f243a61c6e769 の公開入口 runBoundA09MockJob を使用した。開始 Worker blob fc6facd7eded0d6d6e689ec0c613f5ba28af28ce と開始アダプタ blob a1ec79e489f732fa165fd9b7cc1dbe618aef0419 は保存済みのe7f7c10書庫とバイト一致。
- 同じ予約を別request・PID・XIDの合成接続で2回渡す。1回目は合成COMMITの記録直後にタイムアウトして unknown。2回目は合成ポートから固定ABIのNULLを受けて refused。2回目の開始問い合わせは1、追加COMMIT試行0、合成記録の増加0、模擬送信0。
- NULLは試験入力。実SQLが既開始と判定すること、定刻の候補選択、DB内の枠消費は未検証。b432278 の照合入口への接続や実PG17の結果には算入しない。
- 既存の期限試験では単回の ack_unknown を確認済み。この試験では同一予約に対する二度目の公開Worker入口まで呼ぶ。

    deno test --no-config --no-remote --cached-only --deny-net --deny-ffi --deny-run --no-prompt supabase/candidates/postona_ai_personal_save/personal-daily-a09-start-timeout-second-call.NON_APPLY_test.ts

実DB、SQL、権限、有料API、送信、依存取得、ビルド、push/merge/deployは未実施。
