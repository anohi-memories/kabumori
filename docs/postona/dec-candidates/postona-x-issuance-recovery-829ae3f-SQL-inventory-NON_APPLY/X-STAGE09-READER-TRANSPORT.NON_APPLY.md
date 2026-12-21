# X claim 応答不明時の stage 09 読取 transport

**HOLD / NON_APPLY**。基点 `2fcb211b5a17a613763477c799eef5fe319816c2` の `runBoundA09XClaimJob` に、`PgSession.client.queryArray` を注入するオフラインの読取分岐を追加した。既存runは従来どおり claim 内で返る。型で明示された今回の COMMIT 応答不明に限り、注入された独立 lease から固定署名を最大1回呼ぶ。明示的な注入がなければ新しい読取を実行できない。

## 固定原典と残る境界

既存の `postona-a09-34b8a28-NON_APPLY.tar.gz`（SHA-256 `6560f8859ea52f23e830f3a58830111bbf63a7d8a42ee24a1e7090ef892044aa`）内の固定パッチから、stage 09 のレビュー投影だけを復元した。投影は20,261 B、blob `d4549314a600c6b2c36924220ec41f4fcfeb31ee`、SHA-256 `4eb181a884851adacc4f0a6433e42e9864b5b3d1daf76a160b18cd40e2d06e11`。実行原本の期待 blob は `95b59c8662cdfb89e0b9f676021a5894a6a742b8`、SHA-256 は `45637b4550d6e0fec568a935538e2ca6282d4dddc489fb410655257695019d3c`。照合済みの投影と実行原本の扱いは別。

投影の181–182行は `private.postona_x_claim_committed_read_v1(uuid) RETURNS jsonb`。215行以降の独立入口は別LOGINの RR READ ONLY。249行は保存された `writer_xid` とリンクを内部で比較する。263–265行の返却は `outcome/run/occurrence/scheduledAt/consent/settingsVersion/revocationVersion/budgetSlot` の8項目。呼出側が指定した XID の確定・可視性を観測しても、返却されたrunの保存XIDとは結び付かない。このため正規の8項目が返っても `unknown / persisted_claim_xid_unavailable`。未採択の列を追加した応答も拒否する。残る正本は、同じ独立観測から元要求と保存claim XIDを返せる、正式なstage 09 readerの固定定義・返却契約。

## 無通信の検証

Worker入口で、idle lease → RR READ ONLY → 承認条件付きSELECT → ROLLBACK → discard を捕捉。SELECT は同一クラスタ/DB、別LOGIN・PID・物理接続、reader側 top XID未割当、元の claim XID の確定・可視性を条件に、定刻バインドUUIDだけを固定関数へ渡す。異常経路に追加読取、claim再呼出、生成、枠追加、送信のポートは無い。捕捉したSQLテキストと模擬応答を検証した。実PG17・SQL実行/適用・実効ACL・実運用の物理接続分離は NOT_RUN。

```sh
dir=supabase/candidates/postona_ai_personal_save
deno test --no-config --no-remote --cached-only \
  "$dir/personal-daily-a09-stage09-read_test.ts" "$dir/personal-daily-a09-x-claim-recovery_test.ts"
```
