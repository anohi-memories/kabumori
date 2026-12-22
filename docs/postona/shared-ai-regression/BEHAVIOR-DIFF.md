# 共有パスの関数別挙動比較

main 6ddb725c → A 58a3cc7f、B dc7e66e5。判定は他製品への影響を指す。根拠は実コード差分と模擬テスト。実DB、実プロバイダー、実SNSの挙動は未検証。

## 既存変更ファイル（全件）

AのMはapps/social-mobileとPOSTONA専用docsを除く22ファイル、Bは同23ファイル（brand_post_generator.tsが追加）。ai_providerはM13ファイル・A6ファイル。分類はパス単位、関数ごとの作用は右列の通り。

| パス（supabase/functions/ 以下。docsはルート） | 判定 | 関数/差分・既存製品への作用 |
|---|---|---|
| docs/ai-provider/PROVIDER_CONTRACT.md | 変わる | §3/5、transport.retryOnTimeout trueを禁止。未知結果再送禁止・費用上限計上を仕様化。かぶモリのprimary運用と共通AI契約に関わる |
| _shared/ai_provider/anthropic_adapter.ts | 変わる | callAnthropic: webhookKey:null、固定host/key、maxRetries=0は維持。containAnthropicHeadersを新設しSDKヘッダーの許可リストと固定値を適用。Authorization等の余分なヘッダーを除く。user-agent/x-stainless-*は残る。buildAnthropicParams、anthropicUsage、parseAnthropicMessageは同一。市場レポートの実SDK経路にも適用 |
| _shared/ai_provider/anthropic_adapter_test.ts | 変わらない | テスト。5xxの使用量null/可能課金と拒否時ZERO_USAGEを期待するよう変更。製品ロジックへのimportなし |
| _shared/ai_provider/errors.ts | 変わる | anthropicError/openAiError、classifyHttpError経由。Anthropic 500やOpenAI 500はmaybeBilled=true、429/529・OpenAI 503は既知拒否と分類。Anthropic rate_limit_error/overloaded_errorはstatus優先。分類のcode/detail/retryableはstatus/type条件により変化。classifyTransportError、messageFor、retryAfterMsFromは同一。実行側で費用・再送へ波及 |
| _shared/ai_provider/errors_test.ts | 変わらない | テスト。status分類とretryポリシーの新しい期待。既存の試験名の一部が変更 |
| _shared/ai_provider/execute.ts | 変わる | executeAiRequestの直接のコード差分はコメント1箇所。isValidTransportPolicy、nextRetryDelayMs、adapterのerror.usageが変わるため呼出元に可観測な変更。上限計上、unknown settlement、送信前のtrue拒否。schema検査・成功時処理は同一 |
| _shared/ai_provider/execute_test.ts | 変わらない | テスト。従来の5xx/timeout/network再試行の期待を新契約へ変更。未検査の削除とは区別して試験名の変化を記録 |
| _shared/ai_provider/isolation_test.ts | 判断できない | テスト。import許可境界をconsumer bridge/gateway等へ拡張し構文字句解析を強化。実行時コードへの変更なし。ただし2件FAILで到達範囲検査の合格証拠を失っている。候補ディレクトリへの2経路を含めて検査を成立させるまでmainゲート保留 |
| _shared/ai_provider/ledger_guard.ts | 変わる | SupabaseLedgerBudgetGuard constructorのheld検証、#rpc redirect:manual。reserve/markSent/releaseはheldの場合のみ新RPCとowner拒否、未指定の場合は既存RPC/同一payload。settle本体は同一、#rpcのredirectは共通。LedgerOwnerNotHeldError追加。かぶモリprimaryはheld未指定だがredirectが変わる |
| _shared/ai_provider/market_report_primary_test.ts | 変わらない | テスト。500時settlementがfailed/$0からunknown/上限額へ。providerRequests=1、OpenAI fallback=0の期待は同一 |
| _shared/ai_provider/mod.ts | 変わらない | export追加（LedgerOwnerNotHeldError、model_catalogのaliases、model_policy API）。既存exportを削除していない。existing market primaryは個別モジュールをimport。共有挙動の変更は各実装行参照 |
| _shared/ai_provider/model_catalog.ts | 変わらない | resolveModelName/listModelAliasesを追加。findModelSpec/listModelSpecs/priceTierForとモデル表・価格は同一。aliasを利用する既存ライブ経路は確認せず |
| _shared/ai_provider/retry.ts | 変わる | isKnownUnsent新設、isValidTransportPolicyはretryOnTimeout=trueを拒否。nextRetryDelayMsは既知未送信・retryable・maybeBilled=falseを要求。500、NETWORK、TIMEOUTは再送停止。429/529・OpenAI 503の範囲で上限・backoffは同一 |
| _shared/ai_provider/types.ts | 変わる | AiTransportPolicy.retryOnTimeout?: boolean → false。trueの利用者は型非互換、実行時もREQUEST_INVALID。追跡された非POSTONAの実行時callerでtrueは見つからない |
| social-mobile-account-delete/delete_logic.ts | 変わる | handleAccountDeletion: x_precheck、stopXPublishing（資格情報読取前/ purge直前）・durableEvidence/durableCount、非Xアカウント409、未知投稿数/snapshotを結果へ追加。BLOCK_REASONS追加。preview、lastAuthenticatedAt、bearerToken、CONFIRMATIONは同一。共通account-deleteからX併用ユーザーに波及。新しい成功結果のunknown証跡は共通xOutcomeOfで破棄される |
| social-mobile-account-delete/delete_logic_test.ts | 変わらない | テスト。停止とsnapshot等のfake RPC追加。共通account-deleteとの実DB結線は未実測 |
| social-mobile-account-delete/http.ts | 変わる | createHandlerがRPC_NAMESにx_precheck/stop_x追加。新関数の実DB存在が必須。CORS/認証入口の変更なし |
| x-oauth-connect-user/index.ts | 変わる | POST前提、xAuthProfilePinnedでPOSTONA_X_AUTH_PROFILE=personal必須、assertPersonalDatabaseProfileをGoTrue/X前に実行。未設定/旧DBは503。別の管理者用x-oauth-connectに差分なし。既存外部利用は判断できない |
| x-oauth-connect-user/oauth_logic.ts | 変わる | xAuthProfilePinned、assertPersonalDatabaseProfile、rpcRefusalCode/Status新規、rpcAsUserのエラー名をallowlistへ、既知session/workspace/transientを401/409/503へ、startConnectionは登録済みredirectだけ。hashState、resolveConnectingUser、completeConnectionの本体は同一（RPC拒否の間接変更） |
| x-oauth-connect-user/oauth_logic_test.ts | 変わらない | テストのredirect fixture/新拒否分類対応。実OAuthは未実施 |
| x-test-post/vault_account_auth.ts | 変わる | VaultAccountXAuth.#refreshのbegin前だけisPersonalXWorkspaceIdで追加precheck。createVaultAccountCredentialRpcがprecheckPersonalRefreshを足す。個人ID（u_+24hex）に限定。非個人ブランドは同じbegin/commit/release、送信已/不明の処理同一。実配置でのID分布・RPC存在は未確認 |
| x-test-post/vault_account_auth_test.ts | 変わらない | テスト。個人/非個人のprecheck分離、lease前の拒否、commit/release通過を追加。実DBには接続していない |
| _shared/brand/brand_post_generator.ts（Bのみ） | 変わらない | generateBrandPost: isSocialMobilePreviewでsourceMaterial・追加指示・URL拒否を分離、hasExplicitPreviewLink追加。既定scheduledのプロンプト/input/出力/費用式は同じ。AI Labの同一fixtureでrequestとdraftのSHA256完全一致。POSTONA previewだけ変わる |

除外したMはapps/social-mobileの専用UI、docs/postona/threads-connection-phase2b.md（POSTONA専用文書）。Bの追加MはPOSTONA予約専用のcredential_generation_derivation.ts / _test.ts、x_bound_delivery.ts / _test.ts、x_credential_generation.ts、POSTONA統合証跡docs。Bには上表のbrand_post_generator以外の共有既存パス差分がない。

## 明示対象の追加ファイル（A、B同一）

| ファイル | 判定 | 作用 |
|---|---|---|
| _shared/ai_provider/ambiguous_retry_test.ts | 変わらない | 模擬で曖昧失敗の再送0と課金上限を検査 |
| _shared/ai_provider/anthropic_env_containment_test.ts | 変わらない | テスト。fake key/SDKヘッダー抑制を確認 |
| _shared/ai_provider/model_policy.ts | 変わらない | defineAnthropicModelPolicies / resolveModelChoice / modelPolicyRequest / executeWithModelPolicy等は新規。既存市場primaryはenv-driven modelのまま、非POSTONAライブ呼出元なし |
| _shared/ai_provider/model_policy_test.ts | 変わらない | 新APIの単体試験 |
| _shared/ai_provider/postona_call_store_contract_test.ts | 変わらない | 新しいPOSTONA呼出ストア境界のソース試験 |
| _shared/ai_provider/postona_claude_contract_test.ts | 変わらない | 新しいPOSTONA Claude契約のソース試験 |
| x-oauth-connect-user/oauth_refusal_status_test.ts | 変わらない | HTTP拒否の模擬テスト |
| x-oauth-connect-user/oauth_t13_403_test.ts | 変わらない | G5 T13拒否をHTTPへ分類する試験 |
| _shared/x_refresh_db_profile_fence.ts | 変わる | isPersonalXWorkspaceId / createXRefreshPrecheck / withXRefreshPrecheck の新規。前者2つがlegacy dispatcherに届き、個人だけ旧DBでrefresh停止。withXRefreshPrecheckは既存のv2実行callerなし |

## 周辺の共有新規パス

ai_consumer_bridge/（bridge.ts、types.ts、bridge_test.ts、isolation_test.ts、offline_samples_test.ts、deno.json、deno.lock、offline_run.sh）およびai_gateway/（ai_calls_store.ts、app_policies.ts、authority_port.ts、g5_rpc_transport.ts、gateway.ts、isolation_test.ts、policy_registry.ts、postona_consult_adapter.ts、postona_post_assist.ts、postona_post_assist_edge.ts、postona_post_assist_mvp.ts、recovery.ts、runtime.ts）は新規。**変わらない（既存他製品の実行時importは検出0）**。新たな入口が導入されれば別途適用・検査が必要。

追加migration3件のソース上の分類は次のとおり。

| migration | 判定 | 作用 |
|---|---|---|
| 20261017120000_ai_consumer_call_store.sql | 判断できない | ai_calls schema / claim・complete・abandon・purge等の新規RPCと権限。既存サービス用ledgerから分離される設計だがDB適用・ACL・同時実行は未実測 |
| 20261017150000_ai_ledger_user_erasure.sql | 判断できない | ai_ledger.reservation_transitionをreplace、usage_events_guard・消去の関数/制約追加。既存市場ledger・他ブランドの正常遷移と消去の影響は使い捨てPG17で検証が必要 |
| 20261020154536_ai_calls_owner_held_rc_guard.sql | 判断できない | ai_callsのowner-held・recovery・forget_user等。既存ledger連携・ACLと旧データへの影響はDB未実測 |

旧DBとの整合に関わるpostona_x_connect_profile_v1、postona_x_refresh_precheck_v1、social_mobile_account_deletion_x_precheck、social_mobile_account_deletion_stop_xの定義はいずれもtrunkのsupabase/candidates配下。今回の追加migration3件には含まれない。ソースだけ先に導入した際の実行可能性は承認できない。

## 独立模擬比較（同じ入力）

| ケース | main | 統合A/B |
|---|---|---|
| Anthropic 500、maxAttempts=3 | 3回・$0 measured | 1回・$0.051104 includes_upper_bound |
| OpenAI 500、maxAttempts=3 | 3回・$0 measured | 1回・$0.025552 includes_upper_bound |
| Anthropic 529 / OpenAI 503、maxAttempts=3 | 3回・$0 | 3回・$0 |
| 市場primaryと同じ1回制約・Anthropic 500 | 1回・$0 | 1回・$0.051104 includes_upper_bound |
| retryOnTimeout=trueの検証 | true | false |
| legacy ledger RPCのredirect | default | manual |
| 共通削除 xOutcomeOf（合成200・unknown=2/snapshotあり） | done（合成応答） | done、件数/snapshot返さない |
| AI Lab予定投稿の合成fixture | 1回・request/draft SHA256一致 | 1回・request/draft SHA256一致 |

数字は固定合成入力に対する計算値。実課金・実通信は0。providerが実際に請求する金額の観測ではない。

共通削除の契約差：social-mobile-account-delete/delete_logic.ts L300〜311はunknownが残る場合、成功bodyに件数とsnapshotを返す。一方 account-delete/http.ts L54〜64のxOutcomeOfはlogin_deleted/okのみでdoneにし、lifecycle_logic.ts L419〜431の完了経路にそれらの値を引き渡さない。追加模擬比較で全HEADの純関数がこの合成応答をdoneとすることを確認。mainでは実際のX sagaはこの追加フィールドを返す契約がないため、統合側の新しい情報が失われる点を指摘する。復旧や通知を含む共通削除の扱いをG5と決定し、実DB契約の試験で確認する必要がある。
