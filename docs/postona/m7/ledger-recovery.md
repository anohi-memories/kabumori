# M7 共通AI台帳の回復と費用上限の調査

task_id: postona-h2-ledger-recovery-survey-20261224-15
設計55 §4、2026-12-24 JST。調査のみ。production NO_GO。

## 結論

**推薦はPOSTONAの既存maintenance入口に、自動生成専用の台帳回復を1段追加する案。** 共通台帳の行ロック・確定/解放処理を再利用する。ただし、現行の全アプリ対象RPCをPOSTONAから実行することは許可しない。DB側で所有アプリ・自動生成種別を固定し、専用NOLOGINロールで実行する。費用上限も自動生成専用の識別子と必須ポリシーを持たせることを推薦する。既存の手動生成は現在同じfeature/roleのため、専用化にはG6の契約承認が必要。

## 1. 予約が残る道と次回への影響

対象：`14_m5_ai_ledger.sql`、`generation_ledger_db.ts`、`generator.ts`、`generation_lane.ts`、共通 `ai_provider/execute.ts` と台帳migration。

- 受付は `generation_claim_v2` が本人/brand/slotの一意なclaimを10分leaseで作る。G5の `generation_ai_authorize_v2` はL1、claim FOR UPDATE、状態、残り60秒、本人・利用権・同意・設定を再確認する。
- `generation_ai_ledger_internal_v2` はclaim UUIDから `postona-auto:` + SHA256、attempt 1/2を固定。本人はDBから取得し、brand_id=NULL。 reserve/markは本人の消去ロックの共有側も取る。
- 台帳の `ai_ledger_reserve` はマッチする全enabled policyに対してcalls+1、held_usd+予約上限額。hold既定900秒。同じrequest/attempt/同じ属性でreserveを再試行しても増えない。mark_sentは一度だけmay_send=true。attempt2はattempt1が実送信許可済み、429/failed/measured/0 USDの場合のみ。

| 失敗点 | 永続状態 | 次回・費用への影響 |
|---|---|---|
| claim確定応答の消失、生成準備中断、材料/設定/費用設定の拒否 | claimedのみ、又はfailed。台帳行0 | sweepでfailed。claimの同一slotは再取得不可。費用なし |
| reserve前/DB transaction rollback | 台帳行なし | 次の別slotに影響なし |
| reserve確定応答消失、直後の強制終了/キャンセル、再試行の失敗 | reserved | 同一引数再試行は重ねない。返答不能でローカルhandle未確立ならreleaseもできない |
| mark_sent拒否/通信前停止 | reservedならreleaseを試行、release失敗なら残留 | 未送信と確定できるものだけ期限後回復 |
| mark_sent確定応答消失、commit後キャンセル、provider開始前クラッシュ | sentの可能性 | 送信を再開しない。実際未通信でも証拠不足のためunknown上限額 |
| provider実行中のクラッシュ・通信断、レスポンス読取中断、settle前クラッシュ | sent | 期限後unknown上限額。明示的429/0確定以外、再生成なし |
| settle失敗、応答消失 | sentまたはsettled/unknown | 確定済みなら再計上不要。未確定は回復対象。ledgerConfirmed=falseで本文保存も停止 |
| settle成功後の本文検査失敗・保存失敗/応答消失 | settled/unknownと終端claim又はclaimed | 使用済み費用は残す。同じ生成を再実行しない。保存だけ既存規則で同じ内容を処理 |
| 退会・削除 | claimは消える場合があるが台帳のreserved/sentは残りうる | settle/releaseはclaimの存続に依存しない。共通erase_userはin-flightがあるとLEDGER_IN_FLIGHTで拒否 |

`generation_fail_v2` と `generation_sweep_v2` はclaimだけ終了させる。15分の台帳上限とは独立。claimの10分経過で台帳のheld/callsは戻らない。failed/saved/claimedを含む非skipped claimが本人の日次生成quotaに数えられる。別slotは自分のquotaと台帳上限に余裕があれば進行可能。予約残留だけで他slotの生成受付を無条件に止める仕組みはない。台帳では日次JSTの予約時刻でbucketを確定し、日付をまたいだ解放/確定でも元bucketを処理する。翌日枠へ請求を移さない。unknownは永久に上限計上、未送信reservedなら解放でcallsとheldを減らす。送信済みはcall countを維持する。

設計55では最大4生成/日だが、`plans_v2.daily_generation_quota` 自体は0以上で4の上限constraintがなく、`slot_times_v2` はperDay 1..5。生成枠はslotの日付、台帳はreserve日のJST。深夜付近の30分先取りなどで一時的に両者が異なる。したがって日次8 attemptsは安全上限として適用され、常に4生成ができる保証ではない。運用プラン・時刻境界を別途確定する必要がある。

## 2. 既存回復と14の整合性

`20261010050613_ai_provider_budget_ledger.sql`
- `public.ai_ledger_recover_stale(jsonb)` はexpires_at<=nowのreservedを `ai_ledger.release_locked` でreleased、sent_at<=now-猶予（既定900秒）のsentを `ai_ledger.finalize_locked` でunknown/upper_bound/予約額として確定。各loop limit既定1000、上限5000。FOR UPDATE SKIP LOCKED。呼出しはservice_roleのみ、日次runner権限なし。
- reserve/mark/settle/releaseも対象行をロック。回復後の古いmarkはmay_send=false、同一claimの再reserveはATTEMPT_FINALIZEDまたはCLAIM_NOT_ELIGIBLE。重複回復は対象なし。既にsettled/unknownの扱いは変わらない。
- 先にunknown回復が確定し、遅いmeasured settlementが来た場合はAI_LEDGER_SETTLEMENT_CONFLICT（14外側ではLEDGER_UNAVAILABLE）。費用は消えない。逆にmeasured settlementが勝てば回復対象外。既存共通settleは旧利用者向けreleasedからの遅延確定余地があるが、14はsent_atがnull/未送信状態をSEND_NOT_CONFIRMEDで拒否。
- release/settleのbucket行ID保持によりポリシーを後からOFFにしても過去予約分はそれぞれのbucketで処理する。予約時に記録したbucketだけ対象。回復は本文を再生成せず、claimを再開しない。

`20261017150000_ai_ledger_user_erasure.sql` の `public.ai_calls_recovery_candidates` は `ai_calls.consumer_calls` のacquiredと、それに紐づくledger（call_key=request_id）を集計する。14の自動生成は `postona-auto:<sha256>` だけでconsumer_callsを作成せず、その表は `h5m2_<sha256>` のみ受け入れる。このため自動生成の残留は一覧に出ない。 `ai_gateway/recovery.ts::reconcileUnknownCalls` のapplyはまず全体回復を実行し、acquired行を一覧・分類・abandonする。14では後半は不要。既存RPCのapplicationフィルタもない。出力やclaimを消すために共通call storeのtombstoneを新設する必要なし。

**正本の差異**：fresh origin/main `6ddb725c47fda021e2648b265d787a9dcd24eeae` には `20261010050613...sql` があり、候補とbyte一致（SHA256 680aeb3f2e540b184476b0c1e3534d8586b4857ec29856e40793ed44eff35737）。一方、`20261017120000_ai_consumer_call_store.sql`、`20261017150000_ai_ledger_user_erasure.sql` と `ai_calls_recovery_candidates` は、このmainのtreeには存在せず、指定POSTONA候補HEADには存在する。設計55の「mainにある」とは差がある。本番状態は確認していない。将来の投入前に共通基盤の正式な反映順を確認すること。

## 3. 呼ぶ場所の比較と推薦

| 案 | 変更量 | 回復独立性 | アプリ境界 |
|---|---|---|---|
| 現maintenanceに追加 | 小 | 生成/送信OFFでも掃除の専用gateで運用できる | scoped RPCが必須 |
| 新専用入口 | 中 | 独立の時間・権限、既存掃除への遅延なし | scoped RPC＋追加運用設定 |
| かぶモリと全体共用 | 大 | 全体運用者に依存。全体の負荷・優先順位の調整が必要 | 現RPCでは他アプリも回復する |

推薦1案：`postona-autopilot-maintenance` を流用し、将来承認後に同じ掃除主体から狭い権限のDB回復を追加。既存のpurge/generationSweep/sendSweepは失敗しても別処理を続ける性質を維持。最大100件ずつ・残り時間に応じた bounded batches、回復失敗で送信を再開しない。現在の45秒全体予算で既存3処理分と新処理の時間を確保し、全件上限到達と残留最古時刻を件数ベースで観測する。5分間隔を提案、既定15分の猶予は維持し、遅れている場合に警告。現入口も静的OFFのまま。

実装するなら次の場所（今回未変更）：
- 新しい候補 `supabase/candidates/postona_ai_v2/16_m7_ledger_recovery.sql` / down。world ownerの内部限定RPC `postona_ai.recover_generation_ledger_v2(integer)`。両loopのWHEREで `application='postona'`, `provider='openai'`, 自動生成feature/role, `subject_kind='user'`, `brand_id IS NULL`, `request_id ~ '^postona-auto:[0-9a-f]{64}$'`, `attempt IN (1,2)` を固定。現在の旧自動分は旧feature/role＋prefixも許可する移行期間を設計レビューで決定。本人/claim行の存在を回復条件にしない（退会による消失も回復する）。未来時刻や未期限のhold/sendに触れない。共通内部のrelease_locked/finalize_lockedを同じロック順とREAD COMMITTEDで使用。SECURITY DEFINER、空search_path、固定上限とlock timeout。専用NOLOGINにEXECUTE+schema USAGEだけ、service_role/日次/ブラウザへの表権限や全体回復権限の追加なし。
- `_shared/postona_autopilot/maintenance_lane.ts::MaintenanceDb/maintenanceLane` にrecoverGenerationLedger、counts-only結果と独立ステップ。 `db.ts::createDbSession` の専用接続/固定SQLロール、`worker_http.ts::createMaintenanceHandler` / `postona-autopilot-maintenance/index.ts` の既存静的OFF維持。
- かぶモリ行、manual gateway行、sent猶予内、別feature、別subjectの不変、二重実行、retire/settlement競合、空/上限、権限を隔離で証明。全体RPC `ai_ledger_recover_stale` の挙動・共通の呼出し元は変更しない。次回にG6とownerの同意が必要。
- 独立future workerには秘密・設定・本文・user_id・予約idを返さず、集計と固定理由のみ。元の予約は保存。回復で生成の再送やX/Threads publishは発生しない。

## 4. 上限の行と予算案（USD、承認前の試算）

現コードの価格表 `model_catalog.ts` (ai-provider-catalog/2026-10-10.1) のみから計算。外部取得なし。実際の請求額/最新料金は未確認。 `generator.ts` は有効なFeatureConfigが必須で、model、maxInputBytes、maxOutputTokens、maxCostUsdPerOperationに既定値を作らない。現時点では実運用の値は決まっていない。下記はLuna推奨案、Solは比較・別承認。

入力上限8,000 UTF-8 bytes、出力1,000 tokens、reasoning low、最大2 attempts（2回目は明示された無費用429のみ）、operation $0.004。設定を有効にする前に品質を確認。 `cost.ts::upperBoundInputTokens` は入力8,000 + 固定instructions 858 bytes + JSON schema 341 bytes + schema名23 bytes + 2,048 framing margin = **11,270 tokens**。出力1,000 tokenと式を適用。

| モデル（価格表） | USD/百万input | USD/百万output | 1 attempt上限 | 最大2 attempt/operation | 4 operations/日（8 attempts上限） |
|---|---:|---:|---:|---:|---:|
| gpt-6-luna | 0.1 | 0.5 | 0.001627 | 0.003254 | 0.013016 |
| gpt-6.1-sol（通常tier） | 2 | 10 | 0.03254 | 0.06508 | 0.26032 |

1生成で両SNSをまとめて最大2本文（最大8本文/日、8 HTTP attemptsは予約上限。4生成のそれぞれで2回目を許すのは無費用429確定時だけなので、各生成で費用が計上されるattemptは最大1回。JSTのreserve日とslot日のずれは前節のとおり）。保守的な合計8 attempt枠で設計する。Lunaの具体案：
- 本人日次: scope_provider=openai, scope_application=postona, 専用scope_feature/role, scope_subject_kind=user, per_user=true, period=day, max_calls=8, max_estimated_usd=0.016, max_usd_per_call=0.002。
- 全体日次: 同じscope、per_user=false、period=day、max_calls=8N、max_estimated_usd=0.016N、max_usd_per_call=0.002。初期の承認ユーザー数上限N=100の例なら800 attempts、$1.60/日（30日最大$48.00）。個別capは計算上限に約23%余裕。Nは人数・全体運用予算からユーザーとちゃが決定。
- 1回あたりは両policyのmax_usd_per_call=0.002（HTTP attempt単位）。設定のoperation cap=0.004を併用。per_user/dayと全体/dayはAND適用。1回目失敗時の費用も含む。未知結果は予約額保存。実測が上限見積りを超過すると共通台帳は真の費用を記録し次のreserveを停止するため、請求書の絶対上限という保証はしない。
- Sol案ならattempt $0.04、operation $0.08、本人$0.32/日、全体$0.32N/day。Solへの自動変更は行わない。推薦Lunaで品質確認。

**既存scopeの衝突**： `14_m5_ai_ledger.sql` はpostona/post_generation/postona.post.generate/user/brand NULL。手動 `ai_gateway/app_policies.ts` と `gateway.ts::ledgerSubject` も同じ。budget_policiesはrequest_id prefixを条件にできない。上記を既存scopeにそのまま設定すれば手動も同一bucket（隔離55ケースで実証）。自動生成専用予算として独立させるには `postona:autopilot_generation` / `postona.autopilot.generate` 等の新feature/roleをG6に承認してもらい、既存postona手動予算を維持する。これを推薦する。将来の変更候補は `ai_gateway/app_policies.ts::APP_FEATURE_CATALOG` の宣言追加、`generator.ts::FEATURE/createGenerator`、`generation_ledger_db.ts::validCall`、SQL16内で `generation_ai_ledger_internal_v2` の識別子と対応するhistorical settle/releaseの互換条件。旧attemptの費用・消去は維持。価格/feature変更を使った旧当日枠のすり抜けを避け、移行日・旧bucket/新bucketの計上規則も決める。

## 5. ポリシー欠落時の安全停止

現行の `ai_ledger_reserve` は全matching enabled policyが0ならNO_MATCHING_POLICY、14は同じcode、TS guardはNO_MATCHING_LIMITとなりmark/provider前に停止。実DBの検証で予約0・mark拒否を確認。CALL_LIMIT/COST_LIMIT/PER_CALL_LIMITも実際に拒否。

**落とし穴**：1個でも合うpolicyがあれば許可し得る。NULL scopeの全体policy等がある場合、自動専用policy欠落やOFFだけでは停止しない。既存同一reservedのreplayはpolicy照合前に返る。予算行の不存在=全policyが不一致の場合に限って現行gateは閉じる。専用2行の存在を保証する仕組みは現在未実装。

推薦：専用feature/roleと2つの固定policy_keyを導入し、SQL16で14のreserve/markの内部処理に限定したfail-closed前提を追加。両行のenabled、provider/application/feature/role/subject、per_user/全体、day、金額・call capの妥当性をサーバーDBで検査する。reserveは必要な一貫性の下で2行を固定順に検査し、その同じtransactionで共通reserveへ進む。mark_sent時には必須policyが維持されており、該当予約のbucket_idsが要求2行を含み、上限の変更・無効化があれば新送信を拒否する。実行中のpolicy更新を直列化する運用（共通reserveロックおよびpolicy行のロック順をG6と協議）を先に決める。停止時に未送信だけreleaseし、sent費用は残す。TS configのみの確認では不十分。既存広域policyや追加policyも従来どおり適用する。ユーザー設定・本番設定は本調査で変更しない。

## 6. 使い捨てPG17 proofの結果

指定ローカル候補のW-G4Rに既存common-ledger 3ファイルと01〜14を適用。実 `generation_claim_v2` で2SNS受付を作り、日次runnerで実14のRPCを実行。読み戻しは合成管理用セッションのみ。期限到達は既存台帳試験と同じ方法で、一時的なfixture時刻変更を行ってから通常のtrigger状態に戻し、本物の回復RPCを呼んだ。製品SQL・trigger定義変更なし。HTTP/provider 0。日次bucketの計数・held・settledの関係を実表で確認（JST日付境界はソース確認のみ）。

- 43分類→55分類の両runがPASS。予約残留、fresh hold保護、claim sweepと台帳の独立、未送信解放、unknown保守計上、重複回復0、遅い確定拒否、別claim再reserve、全体・本人の集計、無policy拒否、wildcardで許可、per-call/cost/call拒否。実14のsettle/release/markと既存回復が整合。
- 合成かぶモリのholdを1件混ぜたとき、既存unscoped recoverがそれもreleasedとした。POSTONA専用化が必須である実証。
- ai_calls一覧に14が出ないこと、daily runnerがglobal recoveryを実行不可、手動gatewayの合成同scope reserveが同じ本人/全体bucketに入ることを確認。
- 全runはUnix socketのみ、TCPなし、自己クラスタ停止とdata/socket破棄確認。原本（fixture scripts、ログ、RESULT.json）は ~/Developer/postona-pg17-runs/h2-m7-ledger-recovery-20261224-15/。

| RESULT.json | 結果 | SHA256 |
|---|---|---|
| run-auelxk4l/RESULT.json | PASS 43/43 | 0e3c26738688f8b66895973148c2b1929aaf2b30d3ebb8a41f0d02232083de5f |
| run-mdeh55k5/RESULT.json | PASS 55/55 | 85e8e08e54206490b92f7cf73645c3d046fb46c4e2594df3424ef7aa03e6079a |

NOT_RUN：新scoped RPC・新予算gate・新featureは設計承認待ちで未実装。両順の独立並行proof、midnight境界実行、実provider料金・文章品質・本番のschema/cron/policy設定、共通call store production適用、全体回帰は今回対象外。使い捨てDBは破棄済み。製品コード、SQL、共有AI、migration、他branchは変更0。

## 決めてほしいこと

1. 既存maintenanceへ専用scoped recoveryを追加する案、固定ロールと15分猶予・5分周期案の承認。
2. G6と自動生成専用feature/role、既存予約互換、mandatory 2 policy gateの承認。mainに未収載の共通SQLの扱い・本番反映順を確認。
3. Luna候補の8,000 bytes/1,000 tokensと4生成/日、最大8 attempts/day、本人$0.016/day・全体$0.016N/day・attempt$0.002・operation$0.004を採用するか。Nとユーザープラン、深夜枠の扱い、実料金・品質確認後に額を確定。すべて案で、本番反映権限はない。
