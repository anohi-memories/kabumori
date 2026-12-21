# 共有コードの呼び出し元

比較基点 6ddb725c47fda021e2648b265d787a9dcd24eeae、統合A 58a3cc7f63ed9837a3d9ad2658163e60a819fc6d、統合B dc7e66e5d9c979347205ef0783d0a78ac5e7a1d0（H1 #733 REPORT 7900894471）。各固定コミットの追跡ファイルを git grep と git diff で調査。直接import、既定引数に渡す関数、入口の呼び出しを辿った。本番での有効化状況は未照合。

## 既存製品の経路

| 製品・入口 | import/呼び出し元 | 呼び出される関数・契約 | 影響 |
|---|---|---|---|
| かぶモリ 市場レポート | supabase/functions/market-report-analysis/handler.ts（L43、L353〜402） | _shared/ai_provider/market_report_primary.ts の prepareMarketReportPrimary、MARKET_REPORT_AI_MODE_ENV、PRIMARY_RUN_BUDGET_MS、MarketReportPrimaryRecord | 本体は同一。primary_close / primary_both が実行される場合に下記の共有変更が届く |
| 同上 | _shared/ai_provider/market_report_primary.ts（L19〜25、L140、L148〜155、L220付近） | executeAiRequest、SupabaseLedgerBudgetGuard、findModelSpec、DEFAULT_RETRY_TIMING、AiRequest/AiCostBasis、resolveProviderApiKey | maxAttempts=1、retryOnTimeout=false。500時の概算・ledger settlementが変わる。ヘッダー・redirectも変更 |
| 同上 | _shared/ai_provider/execute.ts → adapter.ts → anthropic_adapter.ts / openai_adapter.ts | callAnthropic、callOpenAi、classifyHttpError / classifyTransportError、isValidTransportPolicy / nextRetryDelayMs、BudgetGuard.reserve/markSent/release/settle | 直接依存。従来OpenAIのlegacy requesterはmarket-report-analysis/transport_retry.ts側に残り、そのコード差分は0 |
| かぶモリ X / 会社員AIラボ / 他のブランドの投稿 | x-test-post/index.ts L81、L3993〜4013 | vault_account_auth.ts の VaultAccountXAuth.load、createVaultAccountCredentialRpc → #refresh → 新規 _shared/x_refresh_db_profile_fence.ts の isPersonalXWorkspaceId、createXRefreshPrecheck | u_ + 24桁16進の個人workspaceだけ追加RPC。kabumori、ai_salaryman_lab等の固定ブランドは既存のbegin/commit/release経路 |
| 会社員AIラボ | x-test-post/index.ts L91・99 → _shared/brand/ai_lab_scheduled_brand_post.ts L52・61・133、ai_lab_engagement.ts L83〜 | dispatchAiLabScheduledBrandPost、createAiLabScheduledPostGenerator → generateBrandPost（既定scheduled） | Bで共有生成器にプレビュー限定の変更。予定投稿の入力・出力は同一fixtureで比較し一致 |
| ブランド共通／X予定投稿 | x-test-post/index.ts L107 → _shared/brand/vault_account_brand_post.ts L92・103・164 | dispatchVaultAccountScheduledBrandPost → generateBrandPost（既定scheduled、contentSettings） | Bのプレビュー限定変更はこの経路で発動しない |
| かぶモリ通常のX文生成、朝レポート等 | x-test-post/index.ts → _shared/social_ai_model_policy.ts と既存直接OpenAI処理、morning_greeting_logic.ts、report_voice_rewrite_logic.ts、useful_tip_generation_logic.ts | socialTextModel、socialTextModelCostUsd | 当該ポリシー・通常生成入口のblobは同一。共有ai_providerや新model_policyへ移行していない |
| MIC | market-intelligence-ingest/mic_fed_statement_ai_logic.ts、market-intelligence-scenario-evaluator/mic_scenario_ai_logic.ts、market-intelligence-state-evaluator/mic_state_ai_logic.ts | 各自身のOpenAI Responses URL・モデル/予算処理 | ai_provider、ai_gateway、ai_consumer_bridgeへの実行時importは検索で0。既存fixture試験で確認 |
| かぶモリニュース/個人レポート | important-news-monitor、important-news-shadow、news-discovery-observer、personalized-reports、personalized-analysis-worker、market-report-data-packet/broadcast-worker | 各既存の独立した処理 | 共有provider変更への実行時importを検出せず。対象Deno試験を実行 |
| 共通アカウント削除（かぶモリ含む） | account-delete/http.ts L14–15、L47、L86 → account-delete/lifecycle_logic.ts L29、L205、L347、L413〜431 | social-mobile-account-delete/delete_logic.ts の CONFIRMATION、lastAuthenticatedAt、RECENT_AUTH_SECONDS（同一）および Edge HTTPのpreview/実行saga | Xサービス併用者の全アカウント削除は新しいx_precheck/stop_x RPCに依存。かぶモリ単独・X未登録者は既存のXスキップ分岐。実DB整合は未確認。xOutcomeOf（http.ts L54〜64）は新しいunknown件数/snapshotを保持せずdoneへ変換 |
| 既存X管理者接続 | supabase/functions/x-oauth-connect/index.ts | 管理者向けX OAuth | x-oauth-connect-userとは別入口、対象変更なし。接続先実設定は未確認 |
| POSTONA本人X接続（境界確認） | apps/social-mobile/src/features/x-connect/use-x-connect.ts L128・166 → x-oauth-connect-user/index.ts | startConnection、completeConnection、resolveConnectingUser、assertPersonalDatabaseProfile、rpcAsUser | POSTONA_X_AUTH_PROFILE=personal前提の新しいゲート・固定redirect・応答分類。非POSTONAの直接呼出元を追跡ファイルから検出せず。共有環境での既存呼出元は別途確認 |

## 新規共有APIと未結線

- ai_provider/model_policy.ts（defineAnthropicModelPolicies、resolveModelChoice、modelPolicyRequest、executeWithModelPolicy）とmodel_catalogのresolveModelName/listModelAliasesを使う既存製品のライブ呼び出し元は確認できなかった。ai_consumer_bridge/bridge.tsのoffline Haiku/Sonnetサンプルは模擬試験。
- ai_gateway/runtime.ts の createAiGateway は postona_post_assist_mvp.ts から呼ぶ。postona-post-assist/index.ts が postona_post_assist_edge.ts をimport。かぶモリ・MIC・会社員AIラボの既存入口からこのgatewayへのimportは検出せず。
- 共有ai_calls・ai_ledger追加migrationはDBの同じスキーマ・ロールに触れる。呼出元が新APIを使わなくても制約・トリガーの影響は別途M2で検証が必要（BEHAVIOR-DIFF参照）。
- 対象HEADの静的検索で確認できるリポジトリ内の呼び出し元を列挙した。実環境のCron、外部呼び出し元、Secrets、DBにアクセスしていないため、それらの利用有無は判断できない。

## 検索の再現

各checkoutルートで次を使用（テスト・文書・対象モジュール自身を除いて入口を追跡）。

```sh
git grep -n -E 'ai_provider/|market_report_primary|ai_gateway/|ai_consumer_bridge/' -- supabase/functions ':!**/*test.ts' ':!supabase/functions/_shared/ai_provider/**' ':!supabase/functions/_shared/ai_gateway/**' ':!supabase/functions/_shared/ai_consumer_bridge/**'
git grep -n -E 'generateBrandPost|vault_account_auth|x-oauth-connect-user|social-mobile-account-delete' -- supabase/functions apps src ':!**/*test.ts'
git grep -n -E 'retryOnTimeout|SupabaseLedgerBudgetGuard|createAiGateway|executeWithModelPolicy' -- supabase/functions ':!**/*test.ts'
```
