# Stage 09 の今回の claim XID に限定した復旧読取

**HOLD / NON_APPLY**。基点は `ee616110a6fe8d5c42d34a7eaad9a9775ac426d1`。既存の `runBoundA09XClaimJob` に、COMMIT 応答不明の時だけ使う新版のオフライン契約を追加した。

## 正本と新契約の範囲

復元済みstage 09レビュー投影の SHA-256 は `4eb181a884851adacc4f0a6433e42e9864b5b3d1daf76a160b18cd40e2d06e11`。投影の238–265行は定刻バインドをXのprovider linkとG3の限定照合結果へ結び、G3の `writer_xid` をprovider linkの `issued_xid` と比較する。v1の8項目の返却には保存XIDが含まれない。実行原本の期待blob `95b59c8662cdfb89e0b9f676021a5894a6a742b8` と既存v1はこの差分の変更対象外。

DB側の署名案は `private.postona_x_claim_committed_read_v2(uuid,xid8)`。元定刻バインドUUIDと今回の期待トップレベルXIDを、同じスナップショットでG5側の確定済みXリンクとG3側の元試行証拠に照合する。両方の対象・XID・確定と可視性が一致する一意行から `runId` と `claimXid`（xid8の正規text）の2項目だけを返し、行なしや不一致はNULL。読取接続のLOGIN・PID・接続ID・トランザクション観測はペイロード外の信頼済み接続情報。入力や返却JSONで認可を決めない。

今回の実装はその契約のオフライン側。Workerは元のpending run IDと今回のXIDを再照合し、独立LOGIN/物理接続の観測、REPEATABLE READ READ ONLY、未割当のreader側トップXID、元claimの確定・可視性が一致したときだけ `recovered_existing` を返す。新版は明示的な合成ポートのみ。接続なし・不一致・異常は `unknown` で終了し、v1へのフォールバックやclaim再呼出を行わない。復旧結果から枠・生成・送信開始の権利は作らない。

DB側に残る決定は、確定済みXリンクとG3元試行から保存された今回のトップXIDを独立LOGINの同一読取で返せる正式なowner限定v2定義・実効ACLの採択。固定原本と実owner/LOGINが未確定のためDDLは作成していない。

## 無通信検証

```sh
dir=supabase/candidates/postona_ai_personal_save
deno test --no-config --no-remote --cached-only \
  "$dir/personal-daily-a09-stage09-claim-xid_test.ts" \
  "$dir/personal-daily-a09-stage09-read_test.ts" \
  "$dir/personal-daily-a09-x-claim-recovery_test.ts"
```

新規5件・既存9件。合成台帳からの正例で読取1回、旧XID・別定刻・欠落・複数行・独立性違反の拒否、再claim・追加枠・生成・送信0を入口で確認。実DB、SQL実行・適用、実効ACLは NOT_RUN。
