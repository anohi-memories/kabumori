# X stage 13 の元claim接続の証拠捕捉

**HOLD / NON_APPLY**。基点 `31bcd7df404d7bbcea56e74b8c43905daf08b060`。レビュー中のG5/G3 SQL・Worker本体はそのまま。別の合成claimポートを `runBoundA09XClaimJob` の既存 `claimOnce` に注入した。

- stage 13 raw は Git blob `0a99e23245ed81c3bf608f75d558571ae949b5bc`、SHA-256 `5a34d4c2c7a092f27020c3ce7c6f1af85177b0a2d8615ea4556d87fac6a2382b`。INVOKER本体のSHA-256は `5319155370ac040fd64c8410b7178c235f40f8591b8ed23b69513e907156e540`。8返却列は outcome、run、occurrence、予定時刻、同意、設定版、失効版、枠番号。呼出に使った定刻バインドUUIDは要求の控えであり、DBに保存された定刻・scopeの証明として扱わない。
- 1本のidle leaseで READ COMMITTED READ WRITEを開始。固定先と、ローカルprimary、実LOGIN、PID、backend開始、DB OID、system identifier、postmaster開始をDB側で照合してトップXIDを採取する。次のSQLは同一接続とXID、およびstage 13の固定本体を前置条件にして既存claimを1回だけ呼び、同じ文のDB観測を返す。XIDの最初の割当は元A09 start probeと同じDB操作。claim本体やG5の先行ロック順を変更しない。
- このABIには本人・workspace・対象Xアカウント・接続世代・共有受領がない。raw stage 10はG3のowner境界内にこれらを保存するが、raw stage 08の新規証拠入口はclaim LOGINからの直接EXECUTEを拒否する。同一XIDでも読み出し権限の代用にはしない。新規結果はROLLBACK要求後にleaseを破棄し、Workerではunknown。既存runは既存結果に限り返し、独立readerへ進めない。
- 固定c0e9d005のlibpqはstartの固定SQLだけを扱う。captureのSQLを発行できるネイティブclaimポート、元取引でscopeを返す正式なowner境界、導入後のstage 13指紋と実効ACLが必要。合成ポートは実接続への既定経路を開かない。別接続やpool設定の自己申告から観測値を埋めない。

```sh
d=supabase/candidates/postona_ai_personal_save
deno test --no-config --no-remote --cached-only \
  "$d/personal-daily-a09-stage13-claim-capture_test.ts" \
  "$d/personal-daily-a09-issuance-recovery_test.ts"
```

無通信で実際のqueryArray引数、1lease・1claim、接続とトップXIDの再照合、既存と新規の扱い、ロールバック異常時の閉鎖を検査。実DB接続・SQL実行/適用・GRANT/実ロール・本番・外部送信はNOT_RUN。
