# X stage 13 の未COMMIT scope照合

**HOLD / NON_APPLY**。基点 `2b1766ac4514a1908f21d4145a6a1b6dd9d95208`。stage 13の返却型・既存関数本体・G5→G3ロック順を維持。新規結果の後、同じ貸出接続で別の1文を実行するオフライン候補を追加した。COMMITの送信口は持たない。

- G3の `private.postona_x_pending_claim_g3_scope_v1(uuid,uuid,xid8)` は、raw 08の新規証拠・raw 10の元runを、保存schedule/run/XID/PID/LOGINで照合。証拠JSONと元runの本人・workspace・Xアカウント・接続世代・同意・定刻を比較し、G3が受け取って保存した共有受領を返す。
- G5の `private.postona_x_pending_claim_g5_scope_v1(uuid,xid8)` は、raw c433のprovider linkと容量受領から元run、今回の発行XID、対応するscopeを返す。G5リンク自体に定刻バインド列の根拠はないため、定刻IDはG3の保存証拠で照合する。共有受領の発行は別XIDの確定・可視の行。Xの新規linkとG3 rowは、今回の未COMMIT・現トップXIDの行。
- 両入口は自ownerの表だけをSELECTし、既存のCOMMIT専用readerや追加の行ロックを使わない。新設関数のPUBLIC既定EXECUTEだけを閉じ、既存ロール・GRANTを変更しない。ファイル先頭の拒否と関数内の未採択LOGINで閉鎖を維持。
- stage 13の直後のSQL文でPID・物理接続・トップXIDを再照合し、2つのscope、元run/定刻と共有受領・scope各項目が揃った場合だけ合成scopeを受領する。既存runにscope読取は発生しない。元run・定刻・XIDやscopeの欠落／不一致はunknown。正常な合成受領でもROLLBACKと破棄を行い、WorkerにCOMMIT確定や独立reader起動を返さない。

原典の固定ピンは基点に含まれる `sql/x-issuance-recovery/SOURCE-PINS.NON_APPLY.json`。raw stage 08/10、c433 link、capacity DDL、stage 13を照合した。stage 09のX binderについてはレビュー投影のため未採択。正式接続には、raw X binderが現トップXIDの同じlinkを確定すること、G3のFORCE RLS下の可視性、正式owner/claim LOGINと2入口への限定EXECUTE、同一物理接続を保持するネイティブポートの観測証跡が必要。

```sh
d=supabase/candidates/postona_ai_personal_save
deno test --no-config --no-remote --cached-only \
  "$d/personal-daily-a09-stage13-claim-capture_test.ts" \
  "$d/personal-daily-a09-issuance-recovery_test.ts"
```

新規2件と既存7件。ecpg 17.11は候補SQL2本の外側文だけを検査。PL/pgSQL実行、DB接続、SQL適用、実効ACL・GRANT、本番・外部送信はNOT_RUN。
