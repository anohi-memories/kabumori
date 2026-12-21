# 隔離 A の X 発行回復と読取スナップショット

**NON_APPLY / HOLD**。既存 Worker の固定基点は e7f7c10bc2b25832add115f16b5f243a61c6e769。
実際の候補入口 runBoundA09XClaimJob と、その発行回復アダプタを変更せずに試験する。

送信される SQL はテストファイルのメモリ内 transport が文字列として受け取る。
負例は、writer が発行を stage して完了要求を保持し、Worker 側の応答経路が不明になった状態から始まる。
Worker が借りた独立 reader で BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY を捕捉し、
同じ reader lease に試験ドライバが SELECT pg_current_snapshot() を追加する。
SELECT の結果と保持した snapshot が一致した時だけ writer COMMIT のゲートを解放する。
テスト観測者だけが同じ writer の肯定 COMMIT タグ、idle、PID、接続 ID、トップ XID を保持する。
Worker は reply_unknown の経路を通り、固定済みの snapshot に対する read だけを行う。

| 試験 | 期待及び確認対象 |
| --- | --- |
| snapshot 固定後に COMMIT | status=committed、visible=false。unknown |
| 別データで COMMIT 後に固定 | status=committed、visible=true。元XIDで照合し元run・occurrenceだけを回復 |
| 同じ手順で writer が ROLLBACK | status=aborted。unknown |
| COMMIT 後に別の稼働世代 | status=committed、visible=true。世代照合で拒否 |
| reader BEGIN のみ | COMMIT ゲートを解放せず、照合もしない |
| writer と同じ接続 | reader の借用を拒否。トランザクション開始も COMMIT 解放もしない |

各ケースで claimOnce、借用、SQL、discard、フォールバックへの到達を捕捉し、許される順序を完全一致で検査する。
回復 SELECT の全文 SHA-256 と元要求・XID・接続情報の bind を照合する。追加 claim・フォールバック・書込SQLは0。
枠・生成・保存・送信の実行ポートはこの Worker 境界に接続されていないため、
個別の実サービスの副作用を測定した証跡にはならない。

    deno test --no-config --no-remote --cached-only --deny-net --deny-ffi --deny-run --no-prompt supabase/candidates/postona_ai_personal_save/personal-daily-a09-rr-snapshot.NON_APPLY_test.ts

Deno の net/ffi/run は明示拒否。この試験に実接続用の設定・クライアント・入場パスはない。
隔離 B の独立閉鎖・実行許可、隔離 A 実 PG17 の snapshot 固定とタイミング、実権限、SQL 適用、投稿は NOT_RUN。
