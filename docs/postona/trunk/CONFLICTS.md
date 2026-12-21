# POSTONA M1 統合トランク・手順A

- task_id: `postona-h1-m1-trunk-merge-20261221-01`
- Issue #733 / H1-04
- 基点: `6ddb725c47fda021e2648b265d787a9dcd24eeae` (`origin/main`)
- ブランチ: `postona/trunk`
- 状態: 手順A完了、手順B待ち、production NO_GO。

## 取り込み元

| PR | 固定HEAD | merge commit | 変更パス数 |
| --- | --- | --- | ---: |
| #703 | `afbf183009b0a787eea0b35bb0a4eac2cdb54502` | `782ac1618323d02873e332d9a2ee8027581a114a` | 934 |
| #696 | `ce1ad60972397f768e62c82f84bb3f2b5fab0fbe` | `f3dff45ec4bdc7162667bb2d610d6413e0da023c` | 8 |
| #697 | `505334ad82d5e0d19ab19061efec6ead981aaf52` | `6eb7d08c3028201bb9b990a8a3408218388a5250` | 13 |
| #709 | `b718b9b8aa513093a6c5846cad1d90e5b66a4cef` | `bd992bcf1597cb109789880cc96b830b800202ae` | 43 |
| #704 | `f2520aa4ae75cc48f2774ec9bf11936cd3f752b3` | `63d87df428b1faabc54671c0340f672d5d7fe85e` | 27 |

## merge結果

5件すべて `git merge --no-ff` で成功。衝突0、手動の製品コード競合解決0。基点との996パス差分（新規944・変更52・削除0）。`.agent/`、`.agent_v2/`、`.agent_v3/`、`.agent_v3_gh/`、HANDOFF、PROJECT_RULESの差分0。

## 統合による試験の修正

G4のimporter列挙試験がG3 #704のローカル試験専用twinを検出した。run.shはblob-pinnedのコピーを使い、simulated portとfake Threads APIを注入する。この固定1パスだけを `threads_send_port_test.ts` の期待値へ追加して再試験。稼働コード・認可・開放フラグは変更していない。#703単体で再現したAI provider isolationの2失敗は修正せず保持。

## POSTONA専用パス以外への影響（#733補足）

共有AI、共通アカウント、X/Threads接続・投稿境界および関連試験と資料を保守的に列挙。すべて固定Draftの依存として保持した。旧アプリや旧かぶモリ・AIラボ・MIC専用Edge entryの変更0、共通実装の他製品に対する回帰は要検証。

| パス | 判断と理由 | 元PR |
| --- | --- | --- |
| `docs/ai-provider/F6_CROSS_APP_GATEWAY_OFFLINE_CONTRACT.md` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `docs/ai-provider/F6_F5_ACCOUNT_DELETION_AI_CLEANUP_CONTRACT.md` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `docs/ai-provider/F6_GATEWAY_GAP_FIXES.md` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `docs/ai-provider/F6_GATEWAY_PROVIDER_LEDGER_CALLSTORE_CONFORMANCE.md` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `docs/ai-provider/F6_H5_BRIDGE_BOUNDARY.md` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `docs/ai-provider/F6_J1_R1A_A1_FIX.md` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `docs/ai-provider/F6_J1_R1B_R1C_LEXER.md` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `docs/ai-provider/F6_J1_R1_R2_FIX.md` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `docs/ai-provider/F6_M1_ANTHROPIC_MULTIMODEL.md` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `docs/ai-provider/F6_POSTONA_AI_LEDGER_QUOTA_IDEMPOTENCY_DESIGN.md` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `docs/ai-provider/F6_POSTONA_CLAUDE_INTERFACE_PREFLIGHT.md` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `docs/ai-provider/F6_POSTONA_CONSUMER_CALLS_PG_CANDIDATE.md` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `docs/ai-provider/F6_POSTONA_LEDGER_USER_ERASURE_CANDIDATE.md` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `docs/ai-provider/F6_POSTONA_OPENAI_CONSULT_OFFLINE_SEAM.md` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `docs/ai-provider/F6_PR231_RAW_SCAN_FIX.md` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `docs/ai-provider/F6_PR234_ESCAPED_KEYWORD_FIX.md` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `docs/ai-provider/G6_20_OWNER_HELD_LEDGER.md` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `docs/ai-provider/G6_20_POSTONA_POST_ASSIST.md` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `docs/ai-provider/G6_21_POST_ASSIST_G5_MVP.md` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `docs/ai-provider/G6_23_POST_ASSIST_EDGE_ENTRY.md` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `docs/ai-provider/G6_25_POST_ASSIST_G5_48_INTEGRATION.md` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `docs/ai-provider/G6_26_POST_ASSIST_LOCAL_EDGE_RUNTIME.md` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `docs/ai-provider/G6_27_POST_ASSIST_PGRST202_G5_PIN.md` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `docs/ai-provider/G6_AI_GATEWAY_RUNTIME_SOURCE.md` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `docs/ai-provider/G6_APP_POLICY_AUTHORITY_PORT.md` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `docs/ai-provider/G6_BUSY_ABA_OFFLINE.md` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `docs/ai-provider/G6_EDGE_PLACEMENT_SECURITY_PREFLIGHT.md` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `docs/ai-provider/G6_G5_VERDICT_COMPAT.md` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `docs/ai-provider/G6_LOST_RESERVE_UNKNOWN.md` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `docs/ai-provider/G6_OWNER_HELD_ISOLATION.md` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `docs/ai-provider/G6_OWNER_HELD_RC_GUARD_SQL.md` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `docs/ai-provider/G6_OWNER_HELD_RPC_CONTRACT.md` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `docs/ai-provider/G6_POSTONA_CONSULT_GATEWAY_ADAPTER.md` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `docs/ai-provider/G6_PRE_SEND_FENCE_REVIEW.md` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `docs/ai-provider/G6_R1_R2_CORRECTIVE.md` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `docs/ai-provider/G6_R1_V1_CONSUMER_CONTRACT.md` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `docs/ai-provider/G6_R1_V1_FAILCLOSED_EXTENSION.md` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `docs/ai-provider/G6_RESTART_RACE_RECOVERY.md` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `docs/ai-provider/G6_UNKNOWN_RECOVERY.md` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `docs/ai-provider/H5_M2_CONSUMER_BRIDGE.md` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `docs/ai-provider/PROVIDER_CONTRACT.md` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `docs/common-account/g5-02-05-personal-media-box-contract.md` | 意図あり（アカウント所有権・brand認可の依存または証跡） | #703 |
| `docs/common-account/g5-02-08-workspace-ownership-lock-contract.md` | 意図あり（アカウント所有権・brand認可の依存または証跡） | #703 |
| `docs/common-account/g5-02-09-push-device-contract.md` | 意図あり（アカウント所有権・brand認可の依存または証跡） | #696 |
| `docs/common-account/g5-42-postona-auth-migration-and-consumer-contract.md` | 意図あり（アカウント所有権・brand認可の依存または証跡） | #703 |
| `docs/common-account/g5-43-postona-consumer-owner-acl-alignment.md` | 意図あり（アカウント所有権・brand認可の依存または証跡） | #703 |
| `docs/common-account/g5-44-postona-consumer-auth-batch.md` | 意図あり（アカウント所有権・brand認可の依存または証跡） | #703 |
| `docs/common-account/g5-46-postona-personal-mvp-auth.md` | 意図あり（アカウント所有権・brand認可の依存または証跡） | #703 |
| `docs/common-account/g5-47-postona-mvp-r1-personal-token.md` | 意図あり（アカウント所有権・brand認可の依存または証跡） | #703 |
| `docs/common-account/g5-48-postona-mvp-r1-authenticated-execute.md` | 意図あり（アカウント所有権・brand認可の依存または証跡） | #703 |
| `docs/common-account/g5-50-postona-mvp-release-integration.md` | 意図あり（アカウント所有権・brand認可の依存または証跡） | #703 |
| `docs/common-account/g5-51-personal-workspace-provisioning.md` | 意図あり（アカウント所有権・brand認可の依存または証跡） | #703 |
| `supabase/candidates/common_ai_g6/001_ai_calls_owner_held_ledger.sql` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/functions/_shared/ai_consumer_bridge/bridge.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/functions/_shared/ai_consumer_bridge/bridge_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/functions/_shared/ai_consumer_bridge/deno.json` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/functions/_shared/ai_consumer_bridge/deno.lock` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/functions/_shared/ai_consumer_bridge/isolation_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/functions/_shared/ai_consumer_bridge/offline_run.sh` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/functions/_shared/ai_consumer_bridge/offline_samples_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/functions/_shared/ai_consumer_bridge/types.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/functions/_shared/ai_gateway/ai_calls_store.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/functions/_shared/ai_gateway/app_policies.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/functions/_shared/ai_gateway/authority_port.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/functions/_shared/ai_gateway/g5_rpc_transport.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/functions/_shared/ai_gateway/gateway.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/functions/_shared/ai_gateway/isolation_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/functions/_shared/ai_gateway/policy_registry.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/functions/_shared/ai_gateway/postona_consult_adapter.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/functions/_shared/ai_gateway/postona_post_assist.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/functions/_shared/ai_gateway/postona_post_assist_edge.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/functions/_shared/ai_gateway/postona_post_assist_mvp.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/functions/_shared/ai_gateway/recovery.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/functions/_shared/ai_gateway/runtime.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/functions/_shared/ai_provider/ambiguous_retry_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/functions/_shared/ai_provider/anthropic_adapter.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/functions/_shared/ai_provider/anthropic_adapter_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/functions/_shared/ai_provider/anthropic_env_containment_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/functions/_shared/ai_provider/errors.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/functions/_shared/ai_provider/errors_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/functions/_shared/ai_provider/execute.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/functions/_shared/ai_provider/execute_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/functions/_shared/ai_provider/isolation_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/functions/_shared/ai_provider/ledger_guard.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/functions/_shared/ai_provider/market_report_primary_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/functions/_shared/ai_provider/mod.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/functions/_shared/ai_provider/model_catalog.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/functions/_shared/ai_provider/model_policy.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/functions/_shared/ai_provider/model_policy_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/functions/_shared/ai_provider/postona_call_store_contract_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/functions/_shared/ai_provider/postona_claude_contract_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/functions/_shared/ai_provider/retry.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/functions/_shared/ai_provider/types.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/functions/_shared/brand/vault_account_brand_post_entitlement_test.ts` | 意図あり（アカウント所有権・brand認可の依存または証跡） | #703 |
| `supabase/functions/_shared/social/g5_owner_epoch_token.ts` | 意図あり（アカウント所有権・brand認可の依存または証跡） | #703 |
| `supabase/functions/_shared/social/g5_owner_epoch_token_test.ts` | 意図あり（アカウント所有権・brand認可の依存または証跡） | #703 |
| `supabase/functions/_shared/social/threads_account_binding.ts` | 意図あり（Threads接続・解除・投稿のcredentialと契約依存） | #703 |
| `supabase/functions/_shared/social/threads_account_binding_test.ts` | 意図あり（Threads接続・解除・投稿のcredentialと契約依存） | #703 |
| `supabase/functions/_shared/social/threads_connect_edge.ts` | 意図あり（Threads接続・解除・投稿のcredentialと契約依存） | #703 |
| `supabase/functions/_shared/social/threads_connect_edge_test.ts` | 意図あり（Threads接続・解除・投稿のcredentialと契約依存） | #703 |
| `supabase/functions/_shared/social/threads_connect_entry.ts` | 意図あり（Threads接続・解除・投稿のcredentialと契約依存） | #703 |
| `supabase/functions/_shared/social/threads_connect_entry_composition_test.ts` | 意図あり（Threads接続・解除・投稿のcredentialと契約依存） | #703 |
| `supabase/functions/_shared/social/threads_connect_entry_test.ts` | 意図あり（Threads接続・解除・投稿のcredentialと契約依存） | #703 |
| `supabase/functions/_shared/social/threads_connect_publish_integration.ts` | 意図あり（Threads接続・解除・投稿のcredentialと契約依存） | #703 |
| `supabase/functions/_shared/social/threads_connect_publish_integration_test.ts` | 意図あり（Threads接続・解除・投稿のcredentialと契約依存） | #703 |
| `supabase/functions/_shared/social/threads_connect_rpc_contract.ts` | 意図あり（Threads接続・解除・投稿のcredentialと契約依存） | #703 |
| `supabase/functions/_shared/social/threads_connect_rpc_contract_test.ts` | 意図あり（Threads接続・解除・投稿のcredentialと契約依存） | #703 |
| `supabase/functions/_shared/social/threads_connect_to_send.ts` | 意図あり（Threads接続・解除・投稿のcredentialと契約依存） | #703 |
| `supabase/functions/_shared/social/threads_connect_to_send_test.ts` | 意図あり（Threads接続・解除・投稿のcredentialと契約依存） | #703 |
| `supabase/functions/_shared/social/threads_disconnect.ts` | 意図あり（Threads接続・解除・投稿のcredentialと契約依存） | #703 |
| `supabase/functions/_shared/social/threads_disconnect_test.ts` | 意図あり（Threads接続・解除・投稿のcredentialと契約依存） | #703 |
| `supabase/functions/_shared/social/threads_manual_publish.ts` | 意図あり（Threads接続・解除・投稿のcredentialと契約依存） | #703, #709 |
| `supabase/functions/_shared/social/threads_manual_publish_fake.ts` | 意図あり（Threads接続・解除・投稿のcredentialと契約依存） | #703 |
| `supabase/functions/_shared/social/threads_manual_publish_test.ts` | 意図あり（Threads接続・解除・投稿のcredentialと契約依存） | #703, #709 |
| `supabase/functions/_shared/social/threads_meta_callback.ts` | 意図あり（Threads接続・解除・投稿のcredentialと契約依存） | #703, #709 |
| `supabase/functions/_shared/social/threads_meta_callback_test.ts` | 意図あり（Threads接続・解除・投稿のcredentialと契約依存） | #703, #709 |
| `supabase/functions/_shared/social/threads_provider_cleanup.ts` | 意図あり（Threads接続・解除・投稿のcredentialと契約依存） | #703 |
| `supabase/functions/_shared/social/threads_provider_cleanup_test.ts` | 意図あり（Threads接続・解除・投稿のcredentialと契約依存） | #703 |
| `supabase/functions/_shared/social/threads_publish_contract.ts` | 意図あり（Threads接続・解除・投稿のcredentialと契約依存） | #703 |
| `supabase/functions/_shared/social/threads_publish_contract_test.ts` | 意図あり（Threads接続・解除・投稿のcredentialと契約依存） | #703 |
| `supabase/functions/_shared/social/threads_send_port.ts` | 意図あり（Threads接続・解除・投稿のcredentialと契約依存） | #703 |
| `supabase/functions/_shared/social/threads_send_port_test.ts` | 意図あり（Threads接続・解除・投稿のcredentialと契約依存） | #703 + H1統合試験のみ修正 |
| `supabase/functions/_shared/social/threads_token_refresh.ts` | 意図あり（Threads接続・解除・投稿のcredentialと契約依存） | #703 |
| `supabase/functions/_shared/social/threads_token_refresh_test.ts` | 意図あり（Threads接続・解除・投稿のcredentialと契約依存） | #703 |
| `supabase/functions/_shared/x_refresh_db_profile_fence.ts` | 意図あり（個人workspaceのX認証・refresh境界。共有呼出側の回帰検証は継続） | #703 |
| `supabase/functions/_shared/x_refresh_db_profile_fence_test.ts` | 意図あり（個人workspaceのX認証・refresh境界。共有呼出側の回帰検証は継続） | #703 |
| `supabase/functions/threads-meta-callbacks/http.ts` | 意図あり（Threads接続・解除・投稿のcredentialと契約依存） | #703 |
| `supabase/functions/threads-meta-callbacks/http_test.ts` | 意図あり（Threads接続・解除・投稿のcredentialと契約依存） | #703, #709 |
| `supabase/functions/threads-meta-callbacks/index.ts` | 意図あり（Threads接続・解除・投稿のcredentialと契約依存） | #703 |
| `supabase/functions/threads-meta-callbacks/local_http_test.ts` | 意図あり（Threads接続・解除・投稿のcredentialと契約依存） | #709 |
| `supabase/functions/threads-oauth-connect-user/deno.json` | 意図あり（Threads接続・解除・投稿のcredentialと契約依存） | #703 |
| `supabase/functions/threads-oauth-connect-user/index.ts` | 意図あり（Threads接続・解除・投稿のcredentialと契約依存） | #703 |
| `supabase/functions/x-oauth-connect-user/index.ts` | 意図あり（個人workspaceのX認証・refresh境界。共有呼出側の回帰検証は継続） | #703 |
| `supabase/functions/x-oauth-connect-user/oauth_logic.ts` | 意図あり（個人workspaceのX認証・refresh境界。共有呼出側の回帰検証は継続） | #703 |
| `supabase/functions/x-oauth-connect-user/oauth_logic_test.ts` | 意図あり（個人workspaceのX認証・refresh境界。共有呼出側の回帰検証は継続） | #703 |
| `supabase/functions/x-oauth-connect-user/oauth_refusal_status_test.ts` | 意図あり（個人workspaceのX認証・refresh境界。共有呼出側の回帰検証は継続） | #703 |
| `supabase/functions/x-oauth-connect-user/oauth_t13_403_test.ts` | 意図あり（個人workspaceのX認証・refresh境界。共有呼出側の回帰検証は継続） | #703 |
| `supabase/functions/x-test-post/vault_account_auth.ts` | 意図あり（個人workspaceのX認証・refresh境界。共有呼出側の回帰検証は継続） | #703 |
| `supabase/functions/x-test-post/vault_account_auth_test.ts` | 意図あり（個人workspaceのX認証・refresh境界。共有呼出側の回帰検証は継続） | #703 |
| `supabase/migrations/20261017120000_ai_consumer_call_store.sql` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/migrations/20261017150000_ai_ledger_user_erasure.sql` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/migrations/20261020154536_ai_calls_owner_held_rc_guard.sql` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/ai_account_deletion_cleanup_contract.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/ai_account_deletion_cleanup_contract_pg_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/ai_account_deletion_cleanup_contract_run.sh` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/ai_account_deletion_cleanup_contract_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/ai_call_store_maintenance_mock.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/ai_call_store_maintenance_mock_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/ai_calls_owner_held_rc_guard_rollback.sql` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/ai_consumer_call_store_behavior.sql` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/ai_consumer_call_store_bridge_e2e_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/ai_consumer_call_store_digest.sql` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/ai_consumer_call_store_fixture.sql` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/ai_consumer_call_store_mutations.sh` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/ai_consumer_call_store_rollback.sql` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/ai_consumer_call_store_rollback_preflight.sql` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/ai_consumer_call_store_run.sh` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/ai_ledger_user_erasure_behavior.sql` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/ai_ledger_user_erasure_facts.sql` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/ai_ledger_user_erasure_fixture.sql` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/ai_ledger_user_erasure_mutations.sh` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/ai_ledger_user_erasure_policy_pii_repro.sql` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/ai_ledger_user_erasure_rollback.sql` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/ai_ledger_user_erasure_run.sh` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/common_ai_cross_app_gateway_contract_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/common_ai_cross_app_gateway_reference.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/common_ai_gateway_app_authority_e2e_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/common_ai_gateway_app_authority_pg_run.sh` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/common_ai_gateway_app_authority_pg_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/common_ai_gateway_busy_aba_offline_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/common_ai_gateway_callstore_pg_run.sh` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/common_ai_gateway_callstore_pg_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/common_ai_gateway_conformance_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/common_ai_gateway_edge_preflight.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/common_ai_gateway_fence_review_pg_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/common_ai_gateway_g5_compat_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/common_ai_gateway_legacy_fence_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/common_ai_gateway_lost_reserve_pg_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/common_ai_gateway_owner_held_contract_pg_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/common_ai_gateway_owner_held_fake.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/common_ai_gateway_owner_held_fixture.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/common_ai_gateway_owner_held_isolation_baseline_pg_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/common_ai_gateway_owner_held_isolation_fence_pg_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/common_ai_gateway_owner_held_isolation_guard_pg_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/common_ai_gateway_owner_held_ledger_pg_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/common_ai_gateway_owner_held_offline_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/common_ai_gateway_owner_held_rc_guard_migration_pg_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/common_ai_gateway_post_assist_edge_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/common_ai_gateway_post_assist_g5_48_pg_run.sh` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/common_ai_gateway_post_assist_g5_48_pg_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/common_ai_gateway_post_assist_mvp_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/common_ai_gateway_post_assist_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/common_ai_gateway_postona_consult_pg_run.sh` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/common_ai_gateway_postona_consult_pg_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/common_ai_gateway_postona_consult_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/common_ai_gateway_r1_r2_corrective_pg_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/common_ai_gateway_r1_v1_consumer_contract_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/common_ai_gateway_r1_v1_failclosed_extension_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/common_ai_gateway_recovery_pg_run.sh` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/common_ai_gateway_recovery_pg_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/common_ai_gateway_recovery_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/common_ai_gateway_restart_race_pg_run.sh` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/common_ai_gateway_restart_race_pg_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/common_ai_gateway_restart_race_support.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/common_ai_gateway_restart_race_worker.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/common_ai_gateway_runtime_pg_run.sh` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/common_ai_gateway_runtime_pg_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/common_ai_gateway_runtime_test.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/fixtures/g5_verdict_v1_rpc_samples.json` | 意図あり（アカウント所有権・brand認可の依存または証跡） | #703 |
| `supabase/tests/fixtures/g6_24_provider_isolation/provider_isolation_g6.patch` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |
| `supabase/tests/fixtures/g6_26_local_edge/postona-post-assist-localtest/index.ts` | 意図あり（共通AI基盤・台帳・gatewayの依存または証跡） | #703 |

Shared paths enumerated: 211.
