# POSTONA M1 統合トランク・手順A

- task_id: `postona-h1-m1-trunk-merge-20261221-01`
- Issue #733 / H1-04
- 基点: `6ddb725c47fda021e2648b265d787a9dcd24eeae` (`origin/main`)
- ブランチ: `postona/trunk`
- 状態: 手順A・B統合完了／最終受入待ち／production NO_GO。以下の手順A記録は当時の判断として保存し、手順Bの結果を各末尾に追記。

## 取り込み元

| PR | 固定HEAD | merge commit | 変更パス数 |
| --- | --- | --- | ---: |
| #703 | `afbf183009b0a787eea0b35bb0a4eac2cdb54502` | `782ac1618323d02873e332d9a2ee8027581a114a` | 934 |
| #696 | `ce1ad60972397f768e62c82f84bb3f2b5fab0fbe` | `f3dff45ec4bdc7162667bb2d610d6413e0da023c` | 8 |
| #697 | `505334ad82d5e0d19ab19061efec6ead981aaf52` | `6eb7d08c3028201bb9b990a8a3408218388a5250` | 13 |
| #709 | `b718b9b8aa513093a6c5846cad1d90e5b66a4cef` | `bd992bcf1597cb109789880cc96b830b800202ae` | 43 |
| #704 | `f2520aa4ae75cc48f2774ec9bf11936cd3f752b3` | `63d87df428b1faabc54671c0340f672d5d7fe85e` | 27 |

## ファイル別由来（996件）

各行は基点との最終差分に残るファイルと、取り込み順に当該ファイルを変更したmergeを対応させる。元PRのHEADは上表。H2・H5の由来表へのリンクは手順Bで追記する。

| ファイル | 取込元PR |
| --- | --- |
| `apps/social-mobile/app.json` | #703 |
| `apps/social-mobile/package-lock.json` | #703 |
| `apps/social-mobile/package.json` | #703 |
| `apps/social-mobile/plugins/with-ios27-scene.plugin.js` | #703 |
| `apps/social-mobile/src/app/(tabs)/_layout.tsx` | #703 |
| `apps/social-mobile/src/app/(tabs)/index.tsx` | #703 |
| `apps/social-mobile/src/app/(tabs)/schedule.tsx` | #703 |
| `apps/social-mobile/src/app/(tabs)/settings.tsx` | #703 |
| `apps/social-mobile/src/app/_layout.tsx` | #703 |
| `apps/social-mobile/src/app/accounts/[id].tsx` | #703 |
| `apps/social-mobile/src/app/accounts/index.tsx` | #703 |
| `apps/social-mobile/src/app/approvals/index.tsx` | #703 |
| `apps/social-mobile/src/app/login-methods.tsx` | #703 |
| `apps/social-mobile/src/app/manual-publish.tsx` | #703 |
| `apps/social-mobile/src/app/media/index.tsx` | #703 |
| `apps/social-mobile/src/app/notifications/index.tsx` | #703 |
| `apps/social-mobile/src/app/reservations/index.tsx` | #703 |
| `apps/social-mobile/src/components/auth-screen.tsx` | #703 |
| `apps/social-mobile/src/data/post-assist-client.ts` | #703 |
| `apps/social-mobile/src/data/supabase-repository.ts` | #703 |
| `apps/social-mobile/src/domain/initial-release.ts` | #703 |
| `apps/social-mobile/src/domain/onboarding.ts` | #703 |
| `apps/social-mobile/src/domain/personal-workspace.ts` | #703 |
| `apps/social-mobile/src/domain/publish-setting.ts` | #703 |
| `apps/social-mobile/src/domain/reservation-flow.ts` | #703 |
| `apps/social-mobile/src/domain/threads-connect.ts` | #703 |
| `apps/social-mobile/src/domain/threads-disconnect.ts` | #703 |
| `apps/social-mobile/src/domain/threads-manual-publish.ts` | #703 |
| `apps/social-mobile/src/features/approvals/approval-client.ts` | #703 |
| `apps/social-mobile/src/features/approvals/approval-gate.ts` | #703 |
| `apps/social-mobile/src/features/approvals/approval-view.ts` | #703 |
| `apps/social-mobile/src/features/approvals/ended-history.tsx` | #703 |
| `apps/social-mobile/src/features/approvals/notification-pages.ts` | #703 |
| `apps/social-mobile/src/features/approvals/use-approval-env.ts` | #703 |
| `apps/social-mobile/src/features/approvals/use-approval-notifications.ts` | #703 |
| `apps/social-mobile/src/features/approvals/use-approvals.ts` | #703 |
| `apps/social-mobile/src/features/approvals/use-ended-history.ts` | #703 |
| `apps/social-mobile/src/features/manual-publish/manual-post-preview.tsx` | #703 |
| `apps/social-mobile/src/features/manual-publish/manual-publish-draft-store.ts` | #703 |
| `apps/social-mobile/src/features/manual-publish/manual-publish-flow.ts` | #703 |
| `apps/social-mobile/src/features/manual-publish/manual-publish-hash.ts` | #703 |
| `apps/social-mobile/src/features/manual-publish/manual-publish-model.ts` | #703 |
| `apps/social-mobile/src/features/manual-publish/manual-publish-port.ts` | #703 |
| `apps/social-mobile/src/features/manual-publish/manual-publish-storage.ts` | #703 |
| `apps/social-mobile/src/features/manual-publish/manual-publish-store.ts` | #703 |
| `apps/social-mobile/src/features/manual-publish/single-post-contract.ts` | #703 |
| `apps/social-mobile/src/features/manual-publish/single-post-port.ts` | #703 |
| `apps/social-mobile/src/features/media-box/media-box-client.ts` | #703 |
| `apps/social-mobile/src/features/media-box/media-box-gate.ts` | #703 |
| `apps/social-mobile/src/features/media-box/media-box-view.ts` | #703 |
| `apps/social-mobile/src/features/media-box/pick-media.ts` | #703 |
| `apps/social-mobile/src/features/media-box/use-media-box.ts` | #703 |
| `apps/social-mobile/src/features/onboarding/onboarding-gate.tsx` | #703 |
| `apps/social-mobile/src/features/personal-workspace/personal-workspace-provider.tsx` | #703 |
| `apps/social-mobile/src/features/reservations/home-reservations.ts` | #703 |
| `apps/social-mobile/src/features/reservations/live-reservation-ports.ts` | #703 |
| `apps/social-mobile/src/features/reservations/reservation-ports.ts` | #703 |
| `apps/social-mobile/src/features/reservations/reservation-view.ts` | #703 |
| `apps/social-mobile/src/features/reservations/use-home-reservations.ts` | #703 |
| `apps/social-mobile/src/features/reservations/use-refocus-count.ts` | #703 |
| `apps/social-mobile/src/features/reservations/use-reservation-ports.ts` | #703 |
| `apps/social-mobile/src/features/reservations/use-x-write-guard.ts` | #703 |
| `apps/social-mobile/src/features/reservations/x-reconnect-signal.ts` | #703 |
| `apps/social-mobile/src/features/reservations/x-row-generation.ts` | #703 |
| `apps/social-mobile/src/features/reservations/x-write-view.ts` | #703 |
| `apps/social-mobile/src/features/schedule/confirmation-state.ts` | #703 |
| `apps/social-mobile/src/features/schedule/live-reservation-store.ts` | #703 |
| `apps/social-mobile/src/features/schedule/post-assist.ts` | #703 |
| `apps/social-mobile/src/features/schedule/preview-card.tsx` | #703 |
| `apps/social-mobile/src/features/schedule/remote-reservation-store.ts` | #703 |
| `apps/social-mobile/src/features/schedule/remote-threads-reservation-store.ts` | #703 |
| `apps/social-mobile/src/features/schedule/reservation-error-actions.ts` | #703 |
| `apps/social-mobile/src/features/schedule/reservation-store.ts` | #703 |
| `apps/social-mobile/src/features/schedule/schedule-composer.tsx` | #703 |
| `apps/social-mobile/src/features/schedule/schedule-labels.ts` | #703 |
| `apps/social-mobile/src/features/schedule/server-reservation-card.tsx` | #703 |
| `apps/social-mobile/src/features/schedule/server-reservations-state.ts` | #703 |
| `apps/social-mobile/src/features/schedule/sha256.ts` | #703 |
| `apps/social-mobile/src/features/schedule/time-edit.ts` | #703 |
| `apps/social-mobile/src/features/schedule/use-post-assist-env.ts` | #703 |
| `apps/social-mobile/src/features/service-enrollment/service-enrollment-gate.tsx` | #703 |
| `apps/social-mobile/src/features/service-enrollment/service-lifecycle.ts` | #703 |
| `apps/social-mobile/src/features/threads-connect/threads-connect-card.tsx` | #703 |
| `apps/social-mobile/src/features/threads-connect/threads-connect-runtime.ts` | #703 |
| `apps/social-mobile/src/features/threads-connect/threads-connect-starter.ts` | #703 |
| `apps/social-mobile/src/features/threads-connect/use-threads-connect.ts` | #703 |
| `apps/social-mobile/src/features/threads-disconnect/threads-disconnect-card.tsx` | #703 |
| `apps/social-mobile/src/features/threads-disconnect/threads-disconnect-runner.ts` | #703 |
| `apps/social-mobile/src/features/threads-disconnect/threads-disconnect-runtime.ts` | #703 |
| `apps/social-mobile/src/features/threads-disconnect/use-threads-disconnect.ts` | #703 |
| `apps/social-mobile/src/features/threads-publish/threads-entry.ts` | #703 |
| `apps/social-mobile/src/features/threads-publish/threads-publish-card.tsx` | #703 |
| `apps/social-mobile/src/features/threads-publish/threads-recovery-copy.ts` | #703 |
| `apps/social-mobile/src/features/threads-publish/use-threads-manual-publish.ts` | #703 |
| `apps/social-mobile/src/features/x-connect/use-x-connect.ts` | #703 |
| `apps/social-mobile/src/lib/x-oauth-onboarding.ts` | #703 |
| `apps/social-mobile/src/providers/active-account-provider.tsx` | #703 |
| `apps/social-mobile/src/providers/data-provider.tsx` | #703 |
| `apps/social-mobile/tests/approvals-harness.mjs` | #703 |
| `apps/social-mobile/tests/approvals.test.mjs` | #703 |
| `apps/social-mobile/tests/ended-history-harness.mjs` | #703 |
| `apps/social-mobile/tests/ended-history.test.mjs` | #703 |
| `apps/social-mobile/tests/home-reservations.test.mjs` | #703 |
| `apps/social-mobile/tests/initial-release-scope.test.mjs` | #703 |
| `apps/social-mobile/tests/ios27-scene-plugin.test.mjs` | #703 |
| `apps/social-mobile/tests/local-stack/approvals.e2e.mjs` | #703 |
| `apps/social-mobile/tests/local-stack/build-media-box.py` | #703 |
| `apps/social-mobile/tests/local-stack/build-threads-native-rig.py` | #703 |
| `apps/social-mobile/tests/local-stack/build-x-disconnected.py` | #703 |
| `apps/social-mobile/tests/local-stack/make-media-fixtures.swift` | #703 |
| `apps/social-mobile/tests/local-stack/media-box.e2e.mjs` | #703 |
| `apps/social-mobile/tests/local-stack/run-media-box.sh` | #703 |
| `apps/social-mobile/tests/local-stack/run-threads-g1-flow.sh` | #703 |
| `apps/social-mobile/tests/local-stack/run-threads-native-rig.sh` | #703 |
| `apps/social-mobile/tests/local-stack/run-x-disconnected.sh` | #703 |
| `apps/social-mobile/tests/local-stack/threads-g1-recovery.scenario.mjs` | #703 |
| `apps/social-mobile/tests/local-stack/threads-native-rig.scenario.mjs` | #703 |
| `apps/social-mobile/tests/local-stack/x-disconnected-manage.tail.mjs` | #703 |
| `apps/social-mobile/tests/local-stack/x-disconnected-tab.tail.mjs` | #703 |
| `apps/social-mobile/tests/local-stack/x-disconnected-world.mjs` | #703 |
| `apps/social-mobile/tests/manual-publish-adapter.test.mjs` | #703 |
| `apps/social-mobile/tests/manual-publish-contract.test.mjs` | #703 |
| `apps/social-mobile/tests/manual-publish-draft.test.mjs` | #703 |
| `apps/social-mobile/tests/manual-publish-flow.test.mjs` | #703 |
| `apps/social-mobile/tests/manual-publish-guard.test.mjs` | #703 |
| `apps/social-mobile/tests/manual-publish-hash.test.mjs` | #703 |
| `apps/social-mobile/tests/manual-publish-marks.test.mjs` | #703 |
| `apps/social-mobile/tests/manual-publish-model.test.mjs` | #703 |
| `apps/social-mobile/tests/manual-publish-restart.test.mjs` | #703 |
| `apps/social-mobile/tests/manual-publish-screen.test.mjs` | #703 |
| `apps/social-mobile/tests/media-box-harness.mjs` | #703 |
| `apps/social-mobile/tests/media-box.test.mjs` | #703 |
| `apps/social-mobile/tests/notification-final-page.test.mjs` | #703 |
| `apps/social-mobile/tests/notification-pages.test.mjs` | #703 |
| `apps/social-mobile/tests/oauth-local-stack.e2e.mjs` | #703 |
| `apps/social-mobile/tests/onboarding-deletion-entry.test.mjs` | #703 |
| `apps/social-mobile/tests/onboarding.test.mjs` | #703 |
| `apps/social-mobile/tests/personal-workspace-first-run.test.mjs` | #703 |
| `apps/social-mobile/tests/personal-workspace.test.mjs` | #703 |
| `apps/social-mobile/tests/post-assist-client.test.mjs` | #703 |
| `apps/social-mobile/tests/post-assist.test.mjs` | #703 |
| `apps/social-mobile/tests/release-flow-threads-x.test.mjs` | #703 |
| `apps/social-mobile/tests/remote-reservation-store.test.mjs` | #703 |
| `apps/social-mobile/tests/remote-threads-reservation-store.test.mjs` | #703 |
| `apps/social-mobile/tests/reservation-confirmation.test.mjs` | #703 |
| `apps/social-mobile/tests/reservation-error-actions.test.mjs` | #703 |
| `apps/social-mobile/tests/reservation-flow.test.mjs` | #703 |
| `apps/social-mobile/tests/reservation-screens.test.mjs` | #703 |
| `apps/social-mobile/tests/schedule-composer-assist.test.mjs` | #703 |
| `apps/social-mobile/tests/schedule-planner.test.mjs` | #703 |
| `apps/social-mobile/tests/schedule-screen-wiring.test.mjs` | #703 |
| `apps/social-mobile/tests/service-enrollment.test.mjs` | #703 |
| `apps/social-mobile/tests/threads-connect-ios-return.test.mjs` | #703 |
| `apps/social-mobile/tests/threads-connect-product-flow.e2e.mjs` | #703, #709 |
| `apps/social-mobile/tests/threads-connect.test.mjs` | #703 |
| `apps/social-mobile/tests/threads-disconnect.test.mjs` | #703 |
| `apps/social-mobile/tests/threads-manual-publish.test.mjs` | #703 |
| `apps/social-mobile/tests/threads-native-rig.test.mjs` | #703 |
| `apps/social-mobile/tests/threads-refusal-body.test.mjs` | #703 |
| `apps/social-mobile/tests/x-connect-auth-session.test.mjs` | #703 |
| `apps/social-mobile/tests/x-connect-disconnect-sdk-race.test.mjs` | #703 |
| `apps/social-mobile/tests/x-connect-disconnect.test.mjs` | #703 |
| `apps/social-mobile/tests/x-connect-failure.test.mjs` | #703 |
| `apps/social-mobile/tests/x-connect-owner-session.test.mjs` | #703 |
| `apps/social-mobile/tests/x-connect-product-flow.e2e.mjs` | #703 |
| `apps/social-mobile/tests/x-connection-surfaces.test.mjs` | #703 |
| `apps/social-mobile/tests/x-reservation-composer.test.mjs` | #703 |
| `apps/social-mobile/tests/x-row-generation.test.mjs` | #703 |
| `docs/ai-provider/F6_CROSS_APP_GATEWAY_OFFLINE_CONTRACT.md` | #703 |
| `docs/ai-provider/F6_F5_ACCOUNT_DELETION_AI_CLEANUP_CONTRACT.md` | #703 |
| `docs/ai-provider/F6_GATEWAY_GAP_FIXES.md` | #703 |
| `docs/ai-provider/F6_GATEWAY_PROVIDER_LEDGER_CALLSTORE_CONFORMANCE.md` | #703 |
| `docs/ai-provider/F6_H5_BRIDGE_BOUNDARY.md` | #703 |
| `docs/ai-provider/F6_J1_R1A_A1_FIX.md` | #703 |
| `docs/ai-provider/F6_J1_R1B_R1C_LEXER.md` | #703 |
| `docs/ai-provider/F6_J1_R1_R2_FIX.md` | #703 |
| `docs/ai-provider/F6_M1_ANTHROPIC_MULTIMODEL.md` | #703 |
| `docs/ai-provider/F6_POSTONA_AI_LEDGER_QUOTA_IDEMPOTENCY_DESIGN.md` | #703 |
| `docs/ai-provider/F6_POSTONA_CLAUDE_INTERFACE_PREFLIGHT.md` | #703 |
| `docs/ai-provider/F6_POSTONA_CONSUMER_CALLS_PG_CANDIDATE.md` | #703 |
| `docs/ai-provider/F6_POSTONA_LEDGER_USER_ERASURE_CANDIDATE.md` | #703 |
| `docs/ai-provider/F6_POSTONA_OPENAI_CONSULT_OFFLINE_SEAM.md` | #703 |
| `docs/ai-provider/F6_PR231_RAW_SCAN_FIX.md` | #703 |
| `docs/ai-provider/F6_PR234_ESCAPED_KEYWORD_FIX.md` | #703 |
| `docs/ai-provider/G6_20_OWNER_HELD_LEDGER.md` | #703 |
| `docs/ai-provider/G6_20_POSTONA_POST_ASSIST.md` | #703 |
| `docs/ai-provider/G6_21_POST_ASSIST_G5_MVP.md` | #703 |
| `docs/ai-provider/G6_23_POST_ASSIST_EDGE_ENTRY.md` | #703 |
| `docs/ai-provider/G6_25_POST_ASSIST_G5_48_INTEGRATION.md` | #703 |
| `docs/ai-provider/G6_26_POST_ASSIST_LOCAL_EDGE_RUNTIME.md` | #703 |
| `docs/ai-provider/G6_27_POST_ASSIST_PGRST202_G5_PIN.md` | #703 |
| `docs/ai-provider/G6_AI_GATEWAY_RUNTIME_SOURCE.md` | #703 |
| `docs/ai-provider/G6_APP_POLICY_AUTHORITY_PORT.md` | #703 |
| `docs/ai-provider/G6_BUSY_ABA_OFFLINE.md` | #703 |
| `docs/ai-provider/G6_EDGE_PLACEMENT_SECURITY_PREFLIGHT.md` | #703 |
| `docs/ai-provider/G6_G5_VERDICT_COMPAT.md` | #703 |
| `docs/ai-provider/G6_LOST_RESERVE_UNKNOWN.md` | #703 |
| `docs/ai-provider/G6_OWNER_HELD_ISOLATION.md` | #703 |
| `docs/ai-provider/G6_OWNER_HELD_RC_GUARD_SQL.md` | #703 |
| `docs/ai-provider/G6_OWNER_HELD_RPC_CONTRACT.md` | #703 |
| `docs/ai-provider/G6_POSTONA_CONSULT_GATEWAY_ADAPTER.md` | #703 |
| `docs/ai-provider/G6_PRE_SEND_FENCE_REVIEW.md` | #703 |
| `docs/ai-provider/G6_R1_R2_CORRECTIVE.md` | #703 |
| `docs/ai-provider/G6_R1_V1_CONSUMER_CONTRACT.md` | #703 |
| `docs/ai-provider/G6_R1_V1_FAILCLOSED_EXTENSION.md` | #703 |
| `docs/ai-provider/G6_RESTART_RACE_RECOVERY.md` | #703 |
| `docs/ai-provider/G6_UNKNOWN_RECOVERY.md` | #703 |
| `docs/ai-provider/H5_M2_CONSUMER_BRIDGE.md` | #703 |
| `docs/ai-provider/PROVIDER_CONTRACT.md` | #703 |
| `docs/common-account/g5-02-05-personal-media-box-contract.md` | #703 |
| `docs/common-account/g5-02-08-workspace-ownership-lock-contract.md` | #703 |
| `docs/common-account/g5-02-09-push-device-contract.md` | #696 |
| `docs/common-account/g5-42-postona-auth-migration-and-consumer-contract.md` | #703 |
| `docs/common-account/g5-43-postona-consumer-owner-acl-alignment.md` | #703 |
| `docs/common-account/g5-44-postona-consumer-auth-batch.md` | #703 |
| `docs/common-account/g5-46-postona-personal-mvp-auth.md` | #703 |
| `docs/common-account/g5-47-postona-mvp-r1-personal-token.md` | #703 |
| `docs/common-account/g5-48-postona-mvp-r1-authenticated-execute.md` | #703 |
| `docs/common-account/g5-50-postona-mvp-release-integration.md` | #703 |
| `docs/common-account/g5-51-personal-workspace-provisioning.md` | #703 |
| `docs/postona/g1-threads-x-ios-release-flow-20261117.md` | #703 |
| `docs/postona/g3-approval-notification-contract-20261105.md` | #703, #704 |
| `docs/postona/g3-p7-session-revocation-20261020.md` | #703 |
| `docs/postona/g3-threads-cross-owner-offline-e2e-20261020.md` | #703 |
| `docs/postona/g3-threads-dispatch-prepublish-hook-20261020.md` | #703 |
| `docs/postona/g3-threads-g4-credential-sql-e2e-20261020.md` | #703 |
| `docs/postona/g3-threads-g5-real-sql-integration-20261020.md` | #703 |
| `docs/postona/g3-threads-http-receipt-contract-20261020.md` | #703 |
| `docs/postona/g3-threads-owner-epoch-aba-20261020.md` | #703 |
| `docs/postona/g3-threads-posting-reservation-gap-20261019.md` | #703 |
| `docs/postona/g3-threads-reservation-007-pg17-20261019.md` | #703 |
| `docs/postona/g3-threads-reservation-http-worker-offline-20261019.md` | #703 |
| `docs/postona/g3-threads-reservation-ledger-worker-local-20261117.md` | #704 |
| `docs/postona/g3-threads-u8-publish-switch-failclosed-20261020.md` | #703 |
| `docs/postona/g3-x-release-readiness-gate-20261117.md` | #704 |
| `docs/postona/g4-publish-credential-verdict-for-g3-20261030.md` | #703 |
| `docs/postona/g4-x-send-credential-source-20261117.md` | #709 |
| `docs/postona/h1-oauth-f1-f2-fix-20261026.md` | #703 |
| `docs/postona/oauth-adoption-blockers-review-package-20261025.md` | #703 |
| `docs/postona/oauth-state-replay-stale-callback-old-lease-offline-qa-20261025.md` | #703 |
| `docs/postona/personal-workspace-oauth-callback-epoch-offline-qa-20261025.md` | #703 |
| `docs/postona/qa/g2-gen2-15-g1-pr689-g3-pr690/README.md` | #697 |
| `docs/postona/qa/g2-gen2-15-g1-pr689-g3-pr690/driver-result.txt` | #697 |
| `docs/postona/qa/g2-gen2-15-g1-pr689-g3-pr690/driver/g2-15-driver.mts` | #697 |
| `docs/postona/qa/g2-gen2-15-g1-pr689-g3-pr690/evidence/01-a-notes-first-page.png` | #697 |
| `docs/postona/qa/g2-gen2-15-g1-pr689-g3-pr690/evidence/02-a-more-button.png` | #697 |
| `docs/postona/qa/g2-gen2-15-g1-pr689-g3-pr690/evidence/03-a-final-page-end.png` | #697 |
| `docs/postona/qa/g2-gen2-15-g1-pr689-g3-pr690/evidence/04-a-ended-tap.png` | #697 |
| `docs/postona/qa/g2-gen2-15-g1-pr689-g3-pr690/evidence/05-a-readonly.png` | #697 |
| `docs/postona/qa/g2-gen2-15-g1-pr689-g3-pr690/evidence/06-a-session-revoked.png` | #697 |
| `docs/postona/qa/g2-gen2-15-g1-pr689-g3-pr690/g1-runner.txt` | #697 |
| `docs/postona/qa/g2-gen2-15-g1-pr689-g3-pr690/g1-t47-rerun.txt` | #697 |
| `docs/postona/qa/g2-gen2-15-g1-pr689-g3-pr690/g3-runner-summary.txt` | #697 |
| `docs/postona/qa/g2-gen2-15-g1-pr689-g3-pr690/throwaway.diff` | #697 |
| `docs/postona/rc/g1-42-local-mvp-rc/MANIFEST.md` | #703 |
| `docs/postona/rc/g1-43-media-box/MANIFEST.md` | #703 |
| `docs/postona/rc/g1-44-approval-notification/MANIFEST.md` | #703 |
| `docs/postona/reports/F3-postona-f3-m1-ui-receipt-atomic-credential-contract-offline-20261019.md` | #703 |
| `docs/postona/s1-f1-personal-workspace-oauth-contract-20261023.md` | #703 |
| `docs/postona/s1f1-callback-contract-boundary-offline-qa-20261025.md` | #703 |
| `docs/postona/threads-412-418-composition-qa-20261022.md` | #703 |
| `docs/postona/threads-auth-runtime-integration.md` | #703 |
| `docs/postona/threads-auth-x-oauth-integration-batch-20261025.md` | #703 |
| `docs/postona/threads-binding-attest-atomic-entry-20261021.md` | #703 |
| `docs/postona/threads-binding-epoch-acl-fix-20261020.md` | #703 |
| `docs/postona/threads-binding-epoch-sql-candidate-20261020.md` | #703 |
| `docs/postona/threads-cleanup-live-lease-fix-v1.md` | #703 |
| `docs/postona/threads-complete-vault-bypass-boundary-audit-20261023.md` | #703 |
| `docs/postona/threads-connect-fingerprint-f1-qa-20261023.md` | #703 |
| `docs/postona/threads-connect-g4-exit-g5pv-20261029.md` | #703 |
| `docs/postona/threads-connect-g4-owner-bridge-20261029.md` | #703 |
| `docs/postona/threads-connect-g4-personal-mvp-release-path-20261030.md` | #703 |
| `docs/postona/threads-connect-g4-product-wiring-20261029.md` | #703 |
| `docs/postona/threads-connect-manual-publish-local-e2e-20261106.md` | #709 |
| `docs/postona/threads-connect-product-flow-status-20261028.md` | #703 |
| `docs/postona/threads-connect-publish-contract-for-g1-g3-20261113.md` | #709 |
| `docs/postona/threads-connect-publish-integration-v1.md` | #703 |
| `docs/postona/threads-connect-to-send-vertical-20261019.md` | #703 |
| `docs/postona/threads-connection-phase2b.md` | #703 |
| `docs/postona/threads-credential-rotation-cas.md` | #703 |
| `docs/postona/threads-credential-send-port-20261019.md` | #703 |
| `docs/postona/threads-custody-connect-proof-20261021.md` | #703 |
| `docs/postona/threads-disconnect-and-lease-safe-cleanup-v1.md` | #703 |
| `docs/postona/threads-e2e-gap-inventory-20261019.md` | #703 |
| `docs/postona/threads-local-stack-publish-release-readiness-20261117.md` | #709 |
| `docs/postona/threads-manual-publish-expired-uncertain-recovery-p2-p3-20261111.md` | #709 |
| `docs/postona/threads-manual-publish-generation-pin-p2-p3-20261107.md` | #709 |
| `docs/postona/threads-manual-publish-recovery-identity-url-state-h1-44-20261112.md` | #709 |
| `docs/postona/threads-manual-publish-release-readiness-20261113.md` | #709 |
| `docs/postona/threads-manual-publish-send-fence-p2-p3-20261110.md` | #709 |
| `docs/postona/threads-manual-publish-send-lease-clockfree-p2-p3-20261111.md` | #709 |
| `docs/postona/threads-manual-publish-v1.md` | #703 |
| `docs/postona/threads-meta-callback-edge-candidate-20261019.md` | #703, #709 |
| `docs/postona/threads-meta-callbacks-delta-and-next-actions-20261106.md` | #709 |
| `docs/postona/threads-mobile-connect-and-cleanup-v1.md` | #703 |
| `docs/postona/threads-oauth-account-binding-20261019.md` | #703 |
| `docs/postona/threads-oauth-integration-ios-return.md` | #703 |
| `docs/postona/threads-owner-runtime-wiring-20261012.md` | #703 |
| `docs/postona/threads-rotation-cas-remediation-options-20261022.md` | #703 |
| `docs/postona/threads-rotation-cas-same-timestamp-qa-20261022.md` | #703 |
| `docs/postona/threads-rotation-lease-binding-ac-qa-20261023.md` | #703 |
| `docs/postona/threads-rotation-lease-binding-c-design-20261023.md` | #703 |
| `docs/postona/threads-rotation-lease-invalidation-candidate-20261023.md` | #703 |
| `docs/postona/threads-send-beforepublish-hook-20261020.md` | #703 |
| `docs/postona/threads-t13-writer-guards-v1.md` | #703 |
| `docs/postona/threads-token-read-toctou-qa-20261023.md` | #703 |
| `docs/postona/threads-token-refresh-design.md` | #703 |
| `docs/postona/threads-vault-direct-write-f2-design-20261023.md` | #703 |
| `docs/postona/threads-vault-f2-token-digest-qa-20261023.md` | #703 |
| `docs/postona/threads-worker-lifecycle-version-20261020.md` | #703 |
| `docs/postona/x-connect-db-profile-fence-20261101.md` | #703 |
| `docs/postona/x-connect-owner-session-failclosed-20261022.md` | #703 |
| `docs/postona/x-oauth-personal-g5pv-20261030.md` | #703 |
| `docs/postona/x-oauth-personal-workspace-epoch-candidate-20261025.md` | #703 |
| `docs/postona/x-oauth-pr511-product-wiring-integration-20261025.md` | #703 |
| `docs/postona/x-oauth-t13-owner-integration-20261028.md` | #703 |
| `docs/postona/x-refresh-writer-db-profile-fence-20261101.md` | #703 |
| `docs/postona/x-refresh-writer-personal-precheck-wired-20261101.md` | #703 |
| `docs/postona/x-reservation-persistence-offline-v1-20261011.md` | #703 |
| `docs/postona/x-single-post-m1-20261018.md` | #703 |
| `docs/postona/x-single-post-m1-f1-live-fence-20261018.md` | #703 |
| `docs/postona/x-single-post-m1-ui-receipt-credential-contract-20261019.md` | #703 |
| `docs/postona/x-threads-connect-product-flow-status-20261028.md` | #703 |
| `docs/postona/x-threads-oauth-server-entry-20261101.md` | #703 |
| `docs/postona/x-threads-oauth-user-flow-batch-20261025.md` | #703 |
| `supabase/candidates/common_ai_g6/001_ai_calls_owner_held_ledger.sql` | #703 |
| `supabase/candidates/postona_brands_tenant_isolation/001_brands_tenant_isolation.sql` | #703 |
| `supabase/candidates/postona_brands_tenant_isolation/001_brands_tenant_isolation_rollback.sql` | #703 |
| `supabase/candidates/postona_brands_tenant_isolation/README.md` | #703 |
| `supabase/candidates/postona_g4_credential_verdict/001_threads_publish_credential_verdict.sql` | #703 |
| `supabase/candidates/postona_g4_credential_verdict/001_threads_publish_credential_verdict_rollback.sql` | #703 |
| `supabase/candidates/postona_g4_credential_verdict/002_x_publish_credential_verdict.sql` | #703 |
| `supabase/candidates/postona_g4_credential_verdict/002_x_publish_credential_verdict_rollback.sql` | #703 |
| `supabase/candidates/postona_g4_credential_verdict/003_x_send_credential_read.sql` | #709 |
| `supabase/candidates/postona_g4_credential_verdict/003_x_send_credential_read_rollback.sql` | #709 |
| `supabase/candidates/postona_g4_credential_verdict/x_send_credential_source.ts` | #709 |
| `supabase/candidates/postona_g4_credential_verdict/x_send_credential_source_test.ts` | #709 |
| `supabase/candidates/postona_g4_threads_manual_publish_verdict/001_manual_publish_requires_credential_verdict.sql` | #709 |
| `supabase/candidates/postona_g4_threads_manual_publish_verdict/001_manual_publish_requires_credential_verdict_rollback.sql` | #709 |
| `supabase/candidates/postona_g4_threads_manual_publish_verdict/002_manual_publish_attempt_credential_generation.sql` | #709 |
| `supabase/candidates/postona_g4_threads_manual_publish_verdict/002_manual_publish_attempt_credential_generation_rollback.sql` | #709 |
| `supabase/candidates/postona_g4_threads_personal_auth/001_threads_entry_workspace_recheck.sql` | #703 |
| `supabase/candidates/postona_g4_threads_personal_auth/001_threads_entry_workspace_recheck_rollback.sql` | #703 |
| `supabase/candidates/postona_g4_threads_personal_auth/002_threads_entry_person_session.sql` | #703 |
| `supabase/candidates/postona_g4_threads_personal_auth/002_threads_entry_person_session_rollback.sql` | #703 |
| `supabase/candidates/postona_g4_threads_personal_auth/composition.ts` | #703, #709 |
| `supabase/candidates/postona_g4_threads_personal_auth/owner_bridge.ts` | #703, #709 |
| `supabase/candidates/postona_g4_threads_personal_auth/owner_bridge_test.ts` | #703, #709 |
| `supabase/candidates/postona_g4_threads_personal_auth/reconnect_recovery.ts` | #709 |
| `supabase/candidates/postona_g4_threads_personal_auth/reconnect_recovery_test.ts` | #709 |
| `supabase/candidates/postona_g4_threads_personal_mvp/001_threads_binding_g5pv.sql` | #703 |
| `supabase/candidates/postona_g4_threads_personal_mvp/001_threads_binding_g5pv_rollback.sql` | #703 |
| `supabase/candidates/postona_g4_x_oauth_personal_epoch/001_x_oauth_personal_epoch.sql` | #703 |
| `supabase/candidates/postona_g4_x_oauth_personal_epoch/001_x_oauth_personal_epoch_rollback.sql` | #703 |
| `supabase/candidates/postona_g4_x_oauth_personal_epoch/002_x_oauth_product_wiring.sql` | #703 |
| `supabase/candidates/postona_g4_x_oauth_personal_epoch/002_x_oauth_product_wiring_rollback.sql` | #703 |
| `supabase/candidates/postona_g4_x_oauth_personal_epoch/003_x_disconnect_user_rpc.sql` | #703 |
| `supabase/candidates/postona_g4_x_oauth_personal_epoch/003_x_disconnect_user_rpc_rollback.sql` | #703 |
| `supabase/candidates/postona_g4_x_oauth_personal_epoch/004_x_consume_preexchange_recheck.sql` | #703 |
| `supabase/candidates/postona_g4_x_oauth_personal_epoch/004_x_consume_preexchange_recheck_rollback.sql` | #703 |
| `supabase/candidates/postona_g4_x_oauth_personal_epoch/005_x_connect_lifecycle_t13.sql` | #703 |
| `supabase/candidates/postona_g4_x_oauth_personal_epoch/005_x_connect_lifecycle_t13_rollback.sql` | #703 |
| `supabase/candidates/postona_g4_x_oauth_personal_mvp/001_x_oauth_g5pv.sql` | #703 |
| `supabase/candidates/postona_g4_x_oauth_personal_mvp/005_x_connect_lifecycle_t13_g5pv.sql` | #703 |
| `supabase/candidates/postona_g4_x_oauth_personal_mvp/006_x_connect_profile_fence.sql` | #703 |
| `supabase/candidates/postona_g4_x_oauth_personal_mvp/006_x_connect_profile_fence_rollback.sql` | #703 |
| `supabase/candidates/postona_g4_x_oauth_personal_mvp/007_x_refresh_precheck.sql` | #703 |
| `supabase/candidates/postona_g4_x_oauth_personal_mvp/007_x_refresh_precheck_rollback.sql` | #703 |
| `supabase/candidates/postona_personal_auth_bundle/10_r1_authorization_verdict.sql` | #703 |
| `supabase/candidates/postona_personal_auth_bundle/20_r0_bootstrap_verdict.sql` | #703 |
| `supabase/candidates/postona_personal_auth_bundle/30_sv_session_verdict.sql` | #703 |
| `supabase/candidates/postona_personal_auth_bundle/40_d1_verdicts_anonymous_strict.sql` | #703 |
| `supabase/candidates/postona_personal_auth_bundle/50_s2_3_workspace_eligibility.sql` | #703 |
| `supabase/candidates/postona_personal_auth_bundle/60_s2_2_personal_session.sql` | #703 |
| `supabase/candidates/postona_personal_auth_bundle/70_s2_1_t13_anonymous_refusal.sql` | #703 |
| `supabase/candidates/postona_personal_auth_bundle/INSTALL_ALL.sql` | #703 |
| `supabase/candidates/postona_personal_auth_bundle/MANIFEST.tsv` | #703 |
| `supabase/candidates/postona_personal_auth_bundle/R10_r1_authorization_verdict_rollback.sql` | #703 |
| `supabase/candidates/postona_personal_auth_bundle/R20_r0_bootstrap_verdict_rollback.sql` | #703 |
| `supabase/candidates/postona_personal_auth_bundle/R30_sv_session_verdict_rollback.sql` | #703 |
| `supabase/candidates/postona_personal_auth_bundle/R40_d1_verdicts_anonymous_strict_rollback.sql` | #703 |
| `supabase/candidates/postona_personal_auth_bundle/R50_s2_3_workspace_eligibility_rollback.sql` | #703 |
| `supabase/candidates/postona_personal_auth_bundle/R60_s2_2_personal_session_rollback.sql` | #703 |
| `supabase/candidates/postona_personal_auth_bundle/R70_s2_1_t13_anonymous_refusal_rollback.sql` | #703 |
| `supabase/candidates/postona_personal_auth_bundle/README.md` | #703 |
| `supabase/candidates/postona_personal_auth_bundle/RG_base_rollback_guard.sql` | #703 |
| `supabase/candidates/postona_personal_auth_bundle/ROLLBACK_ALL.sql` | #703 |
| `supabase/candidates/postona_personal_auth_consumer_alignment/README.md` | #703 |
| `supabase/candidates/postona_personal_auth_consumer_alignment/consumer_owner_alignment_check.sql` | #703 |
| `supabase/candidates/postona_personal_auth_migration/20261028090000_postona_personal_auth_install.sql` | #703 |
| `supabase/candidates/postona_personal_auth_migration/README.md` | #703 |
| `supabase/candidates/postona_personal_auth_migration/ROLLBACK_20261028090000_postona_personal_auth.sql` | #703 |
| `supabase/candidates/postona_personal_media_box/001_media_box.sql` | #703 |
| `supabase/candidates/postona_personal_media_box/001_media_box_rollback.sql` | #703 |
| `supabase/candidates/postona_personal_media_box/001_media_box_stop.sql` | #703 |
| `supabase/candidates/postona_personal_media_box/README.md` | #703 |
| `supabase/candidates/postona_personal_media_box/client.ts` | #703 |
| `supabase/candidates/postona_personal_mvp_auth/MVP_INSTALL.sql` | #703 |
| `supabase/candidates/postona_personal_mvp_auth/MVP_R1_EXECUTE_GRANT.sql` | #703 |
| `supabase/candidates/postona_personal_mvp_auth/MVP_R1_EXECUTE_REVOKE.sql` | #703 |
| `supabase/candidates/postona_personal_mvp_auth/MVP_RELEASE_PREFLIGHT.sql` | #703 |
| `supabase/candidates/postona_personal_mvp_auth/MVP_ROLLBACK.sql` | #703 |
| `supabase/candidates/postona_personal_mvp_auth/MVP_W0_EXECUTE_GRANT.sql` | #703 |
| `supabase/candidates/postona_personal_mvp_auth/MVP_W0_EXECUTE_REVOKE.sql` | #703 |
| `supabase/candidates/postona_personal_mvp_auth/MVP_W0_INSTALL.sql` | #703 |
| `supabase/candidates/postona_personal_mvp_auth/MVP_W0_ROLLBACK.sql` | #703 |
| `supabase/candidates/postona_personal_mvp_auth/README.md` | #703 |
| `supabase/candidates/postona_personal_mvp_auth/parts/M10_personal_worker_verdict.sql` | #703 |
| `supabase/candidates/postona_personal_mvp_auth/parts/M20_personal_authorization_verdict.sql` | #703 |
| `supabase/candidates/postona_personal_mvp_auth/parts/RM10_personal_worker_verdict_rollback.sql` | #703 |
| `supabase/candidates/postona_personal_mvp_auth/parts/RM20_personal_authorization_verdict_rollback.sql` | #703 |
| `supabase/candidates/postona_push_devices/001_push_devices.sql` | #696 |
| `supabase/candidates/postona_push_devices/001_push_devices_rollback.sql` | #696 |
| `supabase/candidates/postona_push_devices/001_push_devices_stop.sql` | #696 |
| `supabase/candidates/postona_push_devices/README.md` | #696 |
| `supabase/candidates/postona_push_devices/client.ts` | #696 |
| `supabase/candidates/postona_reservations_rollout/MANIFEST.tsv` | #703, #704 |
| `supabase/candidates/postona_reservations_rollout/README.md` | #703, #704 |
| `supabase/candidates/postona_reservations_rollout/local_stack/fake_threads.ts` | #704 |
| `supabase/candidates/postona_reservations_rollout/local_stack/fake_x.ts` | #704 |
| `supabase/candidates/postona_reservations_rollout/local_stack/g1_screen_integration.test.mjs` | #703 |
| `supabase/candidates/postona_reservations_rollout/local_stack/local_test.ts` | #703, #704 |
| `supabase/candidates/postona_reservations_rollout/local_stack/local_transport.ts` | #703 |
| `supabase/candidates/postona_reservations_rollout/local_stack/postona-threads-reservation-worker-e2etest/index.ts` | #704 |
| `supabase/candidates/postona_reservations_rollout/local_stack/postona-threads-reservations-localtest/index.ts` | #703 |
| `supabase/candidates/postona_reservations_rollout/local_stack/postona-x-approvals-localtest/index.ts` | #703 |
| `supabase/candidates/postona_reservations_rollout/local_stack/postona-x-reservation-worker-e2etest/index.ts` | #703, #704 |
| `supabase/candidates/postona_reservations_rollout/local_stack/postona-x-reservation-worker-localtest/index.ts` | #703 |
| `supabase/candidates/postona_reservations_rollout/local_stack/postona-x-reservations-localtest/index.ts` | #703 |
| `supabase/candidates/postona_reservations_rollout/local_stack/postona-x-single-post-e2etest/index.ts` | #704 |
| `supabase/candidates/postona_reservations_rollout/local_stack/run.sh` | #703, #704 |
| `supabase/candidates/postona_reservations_rollout/local_stack/threads_worker_local_test.ts` | #704 |
| `supabase/candidates/postona_reservations_rollout/preflight.sql` | #703 |
| `supabase/candidates/postona_reservations_rollout/rollout.sh` | #703, #704 |
| `supabase/candidates/postona_reservations_rollout/rollout_test_run.sh` | #703, #704 |
| `supabase/candidates/postona_reservations_rollout/smoke.sql` | #703 |
| `supabase/candidates/postona_threads_auth_runtime/claim_candidate.sql` | #703 |
| `supabase/candidates/postona_threads_auth_runtime/deletion_contract.ts` | #703 |
| `supabase/candidates/postona_threads_auth_runtime/disabled_entry.ts` | #703 |
| `supabase/candidates/postona_threads_auth_runtime/owner_transport.ts` | #703 |
| `supabase/candidates/postona_threads_auth_runtime/parent_integration_run.sh` | #703 |
| `supabase/candidates/postona_threads_auth_runtime/postgres_behavior.sql` | #703 |
| `supabase/candidates/postona_threads_auth_runtime/postgres_fixture.sql` | #703 |
| `supabase/candidates/postona_threads_auth_runtime/postgres_run.sh` | #703 |
| `supabase/candidates/postona_threads_auth_runtime/runtime.ts` | #703 |
| `supabase/candidates/postona_threads_auth_runtime/runtime_test.ts` | #703 |
| `supabase/candidates/postona_threads_auth_runtime/verified_actor.ts` | #703 |
| `supabase/candidates/postona_threads_auth_runtime/wiring/composed_handler.smoke.ts` | #703 |
| `supabase/candidates/postona_threads_auth_runtime/wiring/config.ts` | #703 |
| `supabase/candidates/postona_threads_auth_runtime/wiring/connector_test.ts` | #703 |
| `supabase/candidates/postona_threads_auth_runtime/wiring/custody_port.ts` | #703 |
| `supabase/candidates/postona_threads_auth_runtime/wiring/deno.json` | #703 |
| `supabase/candidates/postona_threads_auth_runtime/wiring/deno.lock` | #703 |
| `supabase/candidates/postona_threads_auth_runtime/wiring/nondeployable.ts` | #703 |
| `supabase/candidates/postona_threads_auth_runtime/wiring/offline.fixture.ts` | #703 |
| `supabase/candidates/postona_threads_auth_runtime/wiring/postgres_connector.ts` | #703 |
| `supabase/candidates/postona_threads_auth_runtime/wiring/postgres_integration.smoke.ts` | #703 |
| `supabase/candidates/postona_threads_auth_runtime/wiring/postgres_setup_run.sh` | #703 |
| `supabase/candidates/postona_threads_auth_runtime/wiring/server_factory.ts` | #703 |
| `supabase/candidates/postona_threads_auth_runtime/wiring/source_isolation.smoke.ts` | #703 |
| `supabase/candidates/postona_threads_auth_runtime/wiring/source_overlay_run.sh` | #703 |
| `supabase/candidates/postona_threads_binding_epoch/001_threads_binding_epoch.sql` | #703 |
| `supabase/candidates/postona_threads_binding_epoch/001_threads_binding_epoch_rollback.sql` | #703 |
| `supabase/candidates/postona_threads_binding_epoch/002_custody_connect_proof.sql` | #703 |
| `supabase/candidates/postona_threads_binding_epoch/002_custody_connect_proof_rollback.sql` | #703 |
| `supabase/candidates/postona_threads_cleanup/threads_provider_cleanup_candidate.sql` | #703 |
| `supabase/candidates/postona_threads_disconnect/threads_disconnect_candidate.sql` | #703 |
| `supabase/candidates/postona_threads_edge/README.md` | #703 |
| `supabase/candidates/postona_threads_edge/offline_candidate.ts` | #703 |
| `supabase/candidates/postona_threads_edge/offline_candidate_test.ts` | #703 |
| `supabase/candidates/postona_threads_edge/offline_isolation_test.ts` | #703 |
| `supabase/candidates/postona_threads_integration/connect_cleanup_smoke.ts` | #703 |
| `supabase/candidates/postona_threads_integration/integration_smoke.sql` | #703 |
| `supabase/candidates/postona_threads_integration/integration_smoke.ts` | #703 |
| `supabase/candidates/postona_threads_lifecycle_guards/threads_writer_lifecycle_guards_candidate.sql` | #703 |
| `supabase/candidates/postona_threads_oauth_workspace_candidate.sql` | #703 |
| `supabase/candidates/postona_threads_publish/threads_credential_custody_candidate.sql` | #703 |
| `supabase/candidates/postona_threads_publish/threads_credential_rotation_candidate.sql` | #703 |
| `supabase/candidates/postona_threads_publish/threads_manual_publish_candidate.sql` | #703 |
| `supabase/candidates/postona_threads_publish/threads_publish_release_candidate.sql` | #703 |
| `supabase/candidates/postona_threads_reservations/007_postona_threads_reservations.sql` | #703 |
| `supabase/candidates/postona_threads_reservations/007_postona_threads_reservations_rollback.sql` | #703 |
| `supabase/candidates/postona_threads_reservations/009_postona_threads_resv_personal_mvp.sql` | #703 |
| `supabase/candidates/postona_threads_reservations/009_postona_threads_resv_personal_mvp_rollback.sql` | #703 |
| `supabase/candidates/postona_threads_reservations/011_postona_threads_resv_uncertain_audit.sql` | #703 |
| `supabase/candidates/postona_threads_reservations/011_postona_threads_resv_uncertain_audit_rollback.sql` | #703 |
| `supabase/candidates/postona_threads_reservations/013_postona_threads_resv_g4_verdict.sql` | #703 |
| `supabase/candidates/postona_threads_reservations/013_postona_threads_resv_g4_verdict_rollback.sql` | #703 |
| `supabase/candidates/postona_threads_reservations/fixture/pg_fixture_ports.ts` | #703 |
| `supabase/candidates/postona_threads_reservations/fixture/threads_reservation_http_fixture.ts` | #703 |
| `supabase/candidates/postona_threads_reservations/fixture/threads_worker_fixture.ts` | #703 |
| `supabase/candidates/postona_threads_reservations/personal_mvp/behavior.sql` | #703 |
| `supabase/candidates/postona_threads_reservations/personal_mvp/fail_before.sql` | #703 |
| `supabase/candidates/postona_threads_reservations/personal_mvp/helpers.sql` | #703 |
| `supabase/candidates/postona_threads_reservations/personal_mvp/live_rows.sql` | #703 |
| `supabase/candidates/postona_threads_reservations/personal_mvp/live_rows_full.sql` | #703 |
| `supabase/candidates/postona_threads_reservations/personal_mvp/owner_cancel.sql` | #703 |
| `supabase/candidates/postona_threads_reservations/personal_mvp/people.sql` | #703 |
| `supabase/candidates/postona_threads_reservations/personal_mvp_http/http_e2e_test.ts` | #703 |
| `supabase/candidates/postona_threads_reservations/personal_mvp_http/people.sql` | #703 |
| `supabase/candidates/postona_threads_reservations/postona_threads_cross_owner_run.sh` | #703 |
| `supabase/candidates/postona_threads_reservations/postona_threads_g4_credential_run.sh` | #703 |
| `supabase/candidates/postona_threads_reservations/postona_threads_g5_real_run.sh` | #703 |
| `supabase/candidates/postona_threads_reservations/postona_threads_http_contract_run.sh` | #703 |
| `supabase/candidates/postona_threads_reservations/postona_threads_http_worker_run.sh` | #703 |
| `supabase/candidates/postona_threads_reservations/postona_threads_p7_session_run.sh` | #703 |
| `supabase/candidates/postona_threads_reservations/postona_threads_personal_mvp_run.sh` | #703 |
| `supabase/candidates/postona_threads_reservations/postona_threads_reservations_run.sh` | #703 |
| `supabase/candidates/postona_threads_reservations/postona_threads_u8_gate_run.sh` | #703 |
| `supabase/candidates/postona_threads_reservations/tests/behavior.sql` | #703 |
| `supabase/candidates/postona_threads_reservations/tests/cross_owner_offline_e2e_test.ts` | #703 |
| `supabase/candidates/postona_threads_reservations/tests/dispatch_native_hook_pg_e2e_test.ts` | #703 |
| `supabase/candidates/postona_threads_reservations/tests/fail_before.sql` | #703 |
| `supabase/candidates/postona_threads_reservations/tests/g4_connect_people.sql` | #703 |
| `supabase/candidates/postona_threads_reservations/tests/g4_credential_sql_e2e_test.ts` | #703 |
| `supabase/candidates/postona_threads_reservations/tests/g4_credential_world.sql` | #703 |
| `supabase/candidates/postona_threads_reservations/tests/g4_g5_test_doubles.sql` | #703 |
| `supabase/candidates/postona_threads_reservations/tests/g5_real_sql_e2e_test.ts` | #703 |
| `supabase/candidates/postona_threads_reservations/tests/g5_verdict_test_double.sql` | #703 |
| `supabase/candidates/postona_threads_reservations/tests/http_contract_matrix_test.ts` | #703 |
| `supabase/candidates/postona_threads_reservations/tests/http_fixture_test.ts` | #703 |
| `supabase/candidates/postona_threads_reservations/tests/http_receipt_contract_pg_test.ts` | #703 |
| `supabase/candidates/postona_threads_reservations/tests/http_worker_pg_e2e_test.ts` | #703 |
| `supabase/candidates/postona_threads_reservations/tests/multi_provider_stand_in.sql` | #703 |
| `supabase/candidates/postona_threads_reservations/tests/p7_session_revocation_pg_test.ts` | #703 |
| `supabase/candidates/postona_threads_reservations/tests/people.sql` | #703 |
| `supabase/candidates/postona_threads_reservations/tests/test_tables.sql` | #703 |
| `supabase/candidates/postona_threads_reservations/tests/threads_dispatch_pg_e2e_test.ts` | #703 |
| `supabase/candidates/postona_threads_reservations/tests/u8_publish_switch_failclosed_test.ts` | #703 |
| `supabase/candidates/postona_threads_reservations/tests/worker_fixture_test.ts` | #703 |
| `supabase/candidates/postona_threads_rotation_lease_invalidation/001_rotation_lease_invalidation.sql` | #703 |
| `supabase/candidates/postona_threads_rotation_lease_invalidation/001_rotation_lease_invalidation_rollback.sql` | #703 |
| `supabase/candidates/postona_threads_rotation_lease_invalidation/002_rotation_lease_binding.sql` | #703 |
| `supabase/candidates/postona_threads_rotation_lease_invalidation/002_rotation_lease_binding_rollback.sql` | #703 |
| `supabase/candidates/postona_threads_rotation_lease_invalidation/003_rotation_lease_connect_fingerprint.sql` | #703 |
| `supabase/candidates/postona_threads_rotation_lease_invalidation/003_rotation_lease_connect_fingerprint_rollback.sql` | #703 |
| `supabase/candidates/postona_threads_rotation_lease_invalidation/004_rotation_token_digest.sql` | #703 |
| `supabase/candidates/postona_threads_rotation_lease_invalidation/004_rotation_token_digest_rollback.sql` | #703 |
| `supabase/candidates/postona_threads_rotation_lease_invalidation/005_rotation_verified_token_read.sql` | #703 |
| `supabase/candidates/postona_threads_rotation_lease_invalidation/005_rotation_verified_token_read_rollback.sql` | #703 |
| `supabase/candidates/postona_workspace_ownership_lock/001_workspace_ownership_lock.sql` | #703 |
| `supabase/candidates/postona_workspace_ownership_lock/001_workspace_ownership_lock_rollback.sql` | #703 |
| `supabase/candidates/postona_workspace_ownership_lock/README.md` | #703 |
| `supabase/candidates/postona_x_oauth_t13_guard/001_x_oauth_t13_guard.sql` | #703 |
| `supabase/candidates/postona_x_oauth_t13_guard/001_x_oauth_t13_guard_rollback.sql` | #703 |
| `supabase/candidates/postona_x_oauth_t13_guard/behavior.sql` | #703 |
| `supabase/candidates/postona_x_oauth_t13_guard/edge_contract_test.ts` | #703 |
| `supabase/candidates/postona_x_oauth_t13_guard/fail_before.sql` | #703 |
| `supabase/candidates/postona_x_oauth_t13_guard/g4_predicate_contract.sql` | #703 |
| `supabase/candidates/postona_x_oauth_t13_guard/g4_predicate_test_double.sql` | #703 |
| `supabase/candidates/postona_x_oauth_t13_guard/helpers.sql` | #703 |
| `supabase/candidates/postona_x_oauth_t13_guard/run.sh` | #703 |
| `supabase/candidates/postona_x_publish_enabled_t13_guard/001_publish_enabled_t13_guard.sql` | #703 |
| `supabase/candidates/postona_x_publish_enabled_t13_guard/001_publish_enabled_t13_guard_rollback.sql` | #703 |
| `supabase/candidates/postona_x_publish_enabled_t13_guard/behavior.sql` | #703 |
| `supabase/candidates/postona_x_publish_enabled_t13_guard/edge_contract_test.ts` | #703 |
| `supabase/candidates/postona_x_publish_enabled_t13_guard/fail_before.sql` | #703 |
| `supabase/candidates/postona_x_publish_enabled_t13_guard/run.sh` | #703 |
| `supabase/candidates/postona_x_publish_enabled_t13_guard/setup.sql` | #703 |
| `supabase/candidates/postona_x_publish_entitlement/001_x_publish_entitlement_guard.sql` | #703 |
| `supabase/candidates/postona_x_publish_entitlement/001_x_publish_entitlement_guard_rollback.sql` | #703 |
| `supabase/candidates/postona_x_publish_entitlement/002_x_service_end_saga_stop.sql` | #703 |
| `supabase/candidates/postona_x_publish_entitlement/002_x_service_end_saga_stop_rollback.sql` | #703 |
| `supabase/candidates/postona_x_publish_entitlement/behavior.sql` | #703 |
| `supabase/candidates/postona_x_publish_entitlement/run.sh` | #703 |
| `supabase/candidates/postona_x_publish_entitlement/saga_behavior.sql` | #703 |
| `supabase/candidates/postona_x_publish_entitlement/saga_e2e/saga_e2e_test.ts` | #703 |
| `supabase/candidates/postona_x_publish_entitlement/saga_fail_before.sql` | #703 |
| `supabase/candidates/postona_x_publish_entitlement/saga_run.sh` | #703 |
| `supabase/candidates/postona_x_publish_entitlement/test_stand_ins.sql` | #703 |
| `supabase/candidates/postona_x_reservations/001_postona_x_reservations.sql` | #703 |
| `supabase/candidates/postona_x_reservations/001_postona_x_reservations_rollback.sql` | #703 |
| `supabase/candidates/postona_x_reservations/002_postona_x_resv_api_role.sql` | #703 |
| `supabase/candidates/postona_x_reservations/002_postona_x_resv_api_role_rollback.sql` | #703 |
| `supabase/candidates/postona_x_reservations/003_postona_x_resv_g5_binding.sql` | #703 |
| `supabase/candidates/postona_x_reservations/003_postona_x_resv_g5_binding_rollback.sql` | #703 |
| `supabase/candidates/postona_x_reservations/004_postona_x_resv_dispatch.sql` | #703 |
| `supabase/candidates/postona_x_reservations/004_postona_x_resv_dispatch_rollback.sql` | #703 |
| `supabase/candidates/postona_x_reservations/005_postona_x_single_post.sql` | #703 |
| `supabase/candidates/postona_x_reservations/005_postona_x_single_post_rollback.sql` | #703 |
| `supabase/candidates/postona_x_reservations/006_postona_x_single_post_live_fence.sql` | #703 |
| `supabase/candidates/postona_x_reservations/006_postona_x_single_post_live_fence_rollback.sql` | #703 |
| `supabase/candidates/postona_x_reservations/008_postona_x_resv_personal_mvp.sql` | #703 |
| `supabase/candidates/postona_x_reservations/008_postona_x_resv_personal_mvp_rollback.sql` | #703 |
| `supabase/candidates/postona_x_reservations/010_postona_x_resv_owner_cancel.sql` | #703 |
| `supabase/candidates/postona_x_reservations/010_postona_x_resv_owner_cancel_rollback.sql` | #703 |
| `supabase/candidates/postona_x_reservations/012_postona_x_resv_owner_read.sql` | #703 |
| `supabase/candidates/postona_x_reservations/012_postona_x_resv_owner_read_rollback.sql` | #703 |
| `supabase/candidates/postona_x_reservations/014_postona_x_resv_g4_verdict.sql` | #703 |
| `supabase/candidates/postona_x_reservations/014_postona_x_resv_g4_verdict_rollback.sql` | #703 |
| `supabase/candidates/postona_x_reservations/015_postona_x_resv_bound_pre_publish.sql` | #703 |
| `supabase/candidates/postona_x_reservations/015_postona_x_resv_bound_pre_publish_rollback.sql` | #703 |
| `supabase/candidates/postona_x_reservations/016_postona_x_resv_worker_tick.sql` | #703 |
| `supabase/candidates/postona_x_reservations/016_postona_x_resv_worker_tick_rollback.sql` | #703 |
| `supabase/candidates/postona_x_reservations/016_postona_x_resv_worker_tick_rollback_admin_check.sql` | #703 |
| `supabase/candidates/postona_x_reservations/016_postona_x_resv_worker_tick_schedule.sql` | #703 |
| `supabase/candidates/postona_x_reservations/016_postona_x_resv_worker_tick_schedule_rollback.sql` | #703 |
| `supabase/candidates/postona_x_reservations/017_postona_x_resv_connection_generation.sql` | #703 |
| `supabase/candidates/postona_x_reservations/017_postona_x_resv_connection_generation_rollback.sql` | #703 |
| `supabase/candidates/postona_x_reservations/018_postona_x_resv_approvals.sql` | #703, #704 |
| `supabase/candidates/postona_x_reservations/018_postona_x_resv_approvals_rollback.sql` | #703, #704 |
| `supabase/candidates/postona_x_reservations/api_e2e/api_e2e.test.mjs` | #703 |
| `supabase/candidates/postona_x_reservations/api_e2e/psql_db.mjs` | #703 |
| `supabase/candidates/postona_x_reservations/api_e2e_run.sh` | #703 |
| `supabase/candidates/postona_x_reservations/dispatch/dispatch_behavior.sql` | #703 |
| `supabase/candidates/postona_x_reservations/dispatch/dispatch_e2e_test.ts` | #703 |
| `supabase/candidates/postona_x_reservations/dispatch_run.sh` | #703 |
| `supabase/candidates/postona_x_reservations/g4_verdict/approvals.sql` | #703, #704 |
| `supabase/candidates/postona_x_reservations/g4_verdict/behavior.sql` | #703 |
| `supabase/candidates/postona_x_reservations/g4_verdict/bound_worker_e2e_test.ts` | #703 |
| `supabase/candidates/postona_x_reservations/g4_verdict/connection_generation.sql` | #703 |
| `supabase/candidates/postona_x_reservations/g4_verdict/worker_http_e2e_test.ts` | #703 |
| `supabase/candidates/postona_x_reservations/g4_verdict_run.sh` | #703, #704 |
| `supabase/candidates/postona_x_reservations/g5_binding/g5_binding_behavior.sql` | #703 |
| `supabase/candidates/postona_x_reservations/g5_binding_run.sh` | #703 |
| `supabase/candidates/postona_x_reservations/g5_r1_w1_test_double.sql` | #703 |
| `supabase/candidates/postona_x_reservations/g5_s2_2_pinned.sh` | #703 |
| `supabase/candidates/postona_x_reservations/install_rollback/smoke.sql` | #703 |
| `supabase/candidates/postona_x_reservations/install_rollback_run.sh` | #703 |
| `supabase/candidates/postona_x_reservations/live_boundary/live_boundary_test.ts` | #703 |
| `supabase/candidates/postona_x_reservations/live_boundary_run.sh` | #703 |
| `supabase/candidates/postona_x_reservations/personal_mvp/behavior.sql` | #703 |
| `supabase/candidates/postona_x_reservations/personal_mvp/fail_before.sql` | #703 |
| `supabase/candidates/postona_x_reservations/personal_mvp/helpers.sql` | #703 |
| `supabase/candidates/postona_x_reservations/personal_mvp/live_rows.sql` | #703 |
| `supabase/candidates/postona_x_reservations/personal_mvp/live_rows_full.sql` | #703 |
| `supabase/candidates/postona_x_reservations/personal_mvp/owner_cancel.sql` | #703 |
| `supabase/candidates/postona_x_reservations/personal_mvp/owner_read.sql` | #703 |
| `supabase/candidates/postona_x_reservations/personal_mvp/people.sql` | #703 |
| `supabase/candidates/postona_x_reservations/personal_mvp_http/http_e2e_test.ts` | #703 |
| `supabase/candidates/postona_x_reservations/personal_mvp_http/people.sql` | #703 |
| `supabase/candidates/postona_x_reservations/personal_mvp_run.sh` | #703 |
| `supabase/candidates/postona_x_reservations/run.sh` | #703 |
| `supabase/candidates/postona_x_reservations/single_post/setup_people.sql` | #703 |
| `supabase/candidates/postona_x_reservations/single_post/single_post_behavior.sql` | #703 |
| `supabase/candidates/postona_x_reservations/single_post/single_post_e2e_test.ts` | #703 |
| `supabase/candidates/postona_x_reservations/single_post_live_fence/behavior.sql` | #703 |
| `supabase/candidates/postona_x_reservations/single_post_live_fence/fail_before.sql` | #703 |
| `supabase/candidates/postona_x_reservations/single_post_live_fence/live_fence_e2e_test.ts` | #703 |
| `supabase/candidates/postona_x_reservations/single_post_live_fence/people.sql` | #703 |
| `supabase/candidates/postona_x_reservations/single_post_live_fence_run.sh` | #703 |
| `supabase/candidates/postona_x_reservations/single_post_run.sh` | #703 |
| `supabase/candidates/postona_x_reservations/test_behavior.sql` | #703 |
| `supabase/candidates/postona_x_reservations/test_fixture.sql` | #703 |
| `supabase/candidates/postona_x_reservations/worker_tick/behavior.sql` | #703 |
| `supabase/candidates/postona_x_reservations/worker_tick/catalogs.sql` | #703 |
| `supabase/candidates/postona_x_reservations/worker_tick_run.sh` | #703 |
| `supabase/functions/_shared/ai_consumer_bridge/bridge.ts` | #703 |
| `supabase/functions/_shared/ai_consumer_bridge/bridge_test.ts` | #703 |
| `supabase/functions/_shared/ai_consumer_bridge/deno.json` | #703 |
| `supabase/functions/_shared/ai_consumer_bridge/deno.lock` | #703 |
| `supabase/functions/_shared/ai_consumer_bridge/isolation_test.ts` | #703 |
| `supabase/functions/_shared/ai_consumer_bridge/offline_run.sh` | #703 |
| `supabase/functions/_shared/ai_consumer_bridge/offline_samples_test.ts` | #703 |
| `supabase/functions/_shared/ai_consumer_bridge/types.ts` | #703 |
| `supabase/functions/_shared/ai_gateway/ai_calls_store.ts` | #703 |
| `supabase/functions/_shared/ai_gateway/app_policies.ts` | #703 |
| `supabase/functions/_shared/ai_gateway/authority_port.ts` | #703 |
| `supabase/functions/_shared/ai_gateway/g5_rpc_transport.ts` | #703 |
| `supabase/functions/_shared/ai_gateway/gateway.ts` | #703 |
| `supabase/functions/_shared/ai_gateway/isolation_test.ts` | #703 |
| `supabase/functions/_shared/ai_gateway/policy_registry.ts` | #703 |
| `supabase/functions/_shared/ai_gateway/postona_consult_adapter.ts` | #703 |
| `supabase/functions/_shared/ai_gateway/postona_post_assist.ts` | #703 |
| `supabase/functions/_shared/ai_gateway/postona_post_assist_edge.ts` | #703 |
| `supabase/functions/_shared/ai_gateway/postona_post_assist_mvp.ts` | #703 |
| `supabase/functions/_shared/ai_gateway/recovery.ts` | #703 |
| `supabase/functions/_shared/ai_gateway/runtime.ts` | #703 |
| `supabase/functions/_shared/ai_provider/ambiguous_retry_test.ts` | #703 |
| `supabase/functions/_shared/ai_provider/anthropic_adapter.ts` | #703 |
| `supabase/functions/_shared/ai_provider/anthropic_adapter_test.ts` | #703 |
| `supabase/functions/_shared/ai_provider/anthropic_env_containment_test.ts` | #703 |
| `supabase/functions/_shared/ai_provider/errors.ts` | #703 |
| `supabase/functions/_shared/ai_provider/errors_test.ts` | #703 |
| `supabase/functions/_shared/ai_provider/execute.ts` | #703 |
| `supabase/functions/_shared/ai_provider/execute_test.ts` | #703 |
| `supabase/functions/_shared/ai_provider/isolation_test.ts` | #703 |
| `supabase/functions/_shared/ai_provider/ledger_guard.ts` | #703 |
| `supabase/functions/_shared/ai_provider/market_report_primary_test.ts` | #703 |
| `supabase/functions/_shared/ai_provider/mod.ts` | #703 |
| `supabase/functions/_shared/ai_provider/model_catalog.ts` | #703 |
| `supabase/functions/_shared/ai_provider/model_policy.ts` | #703 |
| `supabase/functions/_shared/ai_provider/model_policy_test.ts` | #703 |
| `supabase/functions/_shared/ai_provider/postona_call_store_contract_test.ts` | #703 |
| `supabase/functions/_shared/ai_provider/postona_claude_contract_test.ts` | #703 |
| `supabase/functions/_shared/ai_provider/retry.ts` | #703 |
| `supabase/functions/_shared/ai_provider/types.ts` | #703 |
| `supabase/functions/_shared/brand/vault_account_brand_post_entitlement_test.ts` | #703 |
| `supabase/functions/_shared/postona_approvals/api.ts` | #703, #704 |
| `supabase/functions/_shared/postona_approvals/api_test.ts` | #703, #704 |
| `supabase/functions/_shared/postona_approvals/postgres_db.ts` | #703, #704 |
| `supabase/functions/_shared/postona_reservations/api.ts` | #703 |
| `supabase/functions/_shared/postona_reservations/api_test.ts` | #703 |
| `supabase/functions/_shared/postona_reservations/contract_vectors/single_post_result_vectors.json` | #703 |
| `supabase/functions/_shared/postona_reservations/credential_generation_derivation.ts` | #703 |
| `supabase/functions/_shared/postona_reservations/credential_generation_derivation_test.ts` | #703 |
| `supabase/functions/_shared/postona_reservations/live_adapters_test.ts` | #703 |
| `supabase/functions/_shared/postona_reservations/postgres_bound_delivery_store_test.ts` | #703 |
| `supabase/functions/_shared/postona_reservations/postgres_db.ts` | #703 |
| `supabase/functions/_shared/postona_reservations/postgres_delivery_store.ts` | #703 |
| `supabase/functions/_shared/postona_reservations/postgres_delivery_store_test.ts` | #703 |
| `supabase/functions/_shared/postona_reservations/postgres_driver.ts` | #703 |
| `supabase/functions/_shared/postona_reservations/single_post.ts` | #703 |
| `supabase/functions/_shared/postona_reservations/single_post_contract.ts` | #703 |
| `supabase/functions/_shared/postona_reservations/single_post_contract_test.ts` | #703 |
| `supabase/functions/_shared/postona_reservations/single_post_db.ts` | #703 |
| `supabase/functions/_shared/postona_reservations/single_post_db_test.ts` | #703 |
| `supabase/functions/_shared/postona_reservations/single_post_receipt_contract.ts` | #703 |
| `supabase/functions/_shared/postona_reservations/single_post_receipt_contract_test.ts` | #703 |
| `supabase/functions/_shared/postona_reservations/single_post_test.ts` | #703 |
| `supabase/functions/_shared/postona_reservations/single_post_ui_contract_test.ts` | #703 |
| `supabase/functions/_shared/postona_reservations/supabase_auth.ts` | #703 |
| `supabase/functions/_shared/postona_reservations/threads_api.ts` | #703 |
| `supabase/functions/_shared/postona_reservations/threads_api_test.ts` | #703 |
| `supabase/functions/_shared/postona_reservations/threads_dispatch.ts` | #703, #704 |
| `supabase/functions/_shared/postona_reservations/threads_dispatch_prepublish_test.ts` | #703 |
| `supabase/functions/_shared/postona_reservations/threads_dispatch_test.ts` | #703 |
| `supabase/functions/_shared/postona_reservations/threads_postgres_db.ts` | #703 |
| `supabase/functions/_shared/postona_reservations/threads_postgres_db_test.ts` | #703 |
| `supabase/functions/_shared/postona_reservations/threads_worker_http.ts` | #704 |
| `supabase/functions/_shared/postona_reservations/threads_worker_http_test.ts` | #704 |
| `supabase/functions/_shared/postona_reservations/threads_worker_store.ts` | #704 |
| `supabase/functions/_shared/postona_reservations/threads_worker_store_test.ts` | #704 |
| `supabase/functions/_shared/postona_reservations/worker.ts` | #703 |
| `supabase/functions/_shared/postona_reservations/worker_test.ts` | #703 |
| `supabase/functions/_shared/postona_reservations/x_bound_delivery.ts` | #703 |
| `supabase/functions/_shared/postona_reservations/x_bound_delivery_test.ts` | #703 |
| `supabase/functions/_shared/postona_reservations/x_credential_contract.ts` | #703 |
| `supabase/functions/_shared/postona_reservations/x_credential_contract_test.ts` | #703 |
| `supabase/functions/_shared/postona_reservations/x_credential_generation.ts` | #703 |
| `supabase/functions/_shared/postona_reservations/x_credential_generation_test.ts` | #703 |
| `supabase/functions/_shared/postona_reservations/x_publisher.ts` | #703 |
| `supabase/functions/_shared/postona_reservations/x_publisher_test.ts` | #703 |
| `supabase/functions/_shared/social/g5_owner_epoch_token.ts` | #703 |
| `supabase/functions/_shared/social/g5_owner_epoch_token_test.ts` | #703 |
| `supabase/functions/_shared/social/threads_account_binding.ts` | #703 |
| `supabase/functions/_shared/social/threads_account_binding_test.ts` | #703 |
| `supabase/functions/_shared/social/threads_connect_edge.ts` | #703 |
| `supabase/functions/_shared/social/threads_connect_edge_test.ts` | #703 |
| `supabase/functions/_shared/social/threads_connect_entry.ts` | #703 |
| `supabase/functions/_shared/social/threads_connect_entry_composition_test.ts` | #703 |
| `supabase/functions/_shared/social/threads_connect_entry_test.ts` | #703 |
| `supabase/functions/_shared/social/threads_connect_publish_integration.ts` | #703 |
| `supabase/functions/_shared/social/threads_connect_publish_integration_test.ts` | #703 |
| `supabase/functions/_shared/social/threads_connect_rpc_contract.ts` | #703 |
| `supabase/functions/_shared/social/threads_connect_rpc_contract_test.ts` | #703 |
| `supabase/functions/_shared/social/threads_connect_to_send.ts` | #703 |
| `supabase/functions/_shared/social/threads_connect_to_send_test.ts` | #703 |
| `supabase/functions/_shared/social/threads_disconnect.ts` | #703 |
| `supabase/functions/_shared/social/threads_disconnect_test.ts` | #703 |
| `supabase/functions/_shared/social/threads_manual_publish.ts` | #703, #709 |
| `supabase/functions/_shared/social/threads_manual_publish_fake.ts` | #703 |
| `supabase/functions/_shared/social/threads_manual_publish_test.ts` | #703, #709 |
| `supabase/functions/_shared/social/threads_meta_callback.ts` | #703, #709 |
| `supabase/functions/_shared/social/threads_meta_callback_test.ts` | #703, #709 |
| `supabase/functions/_shared/social/threads_provider_cleanup.ts` | #703 |
| `supabase/functions/_shared/social/threads_provider_cleanup_test.ts` | #703 |
| `supabase/functions/_shared/social/threads_publish_contract.ts` | #703 |
| `supabase/functions/_shared/social/threads_publish_contract_test.ts` | #703 |
| `supabase/functions/_shared/social/threads_send_port.ts` | #703 |
| `supabase/functions/_shared/social/threads_send_port_test.ts` | #703 + H1統合試験のみ修正 |
| `supabase/functions/_shared/social/threads_token_refresh.ts` | #703 |
| `supabase/functions/_shared/social/threads_token_refresh_test.ts` | #703 |
| `supabase/functions/_shared/x_refresh_db_profile_fence.ts` | #703 |
| `supabase/functions/_shared/x_refresh_db_profile_fence_test.ts` | #703 |
| `supabase/functions/postona-post-assist/index.ts` | #703 |
| `supabase/functions/postona-threads-reservations/http.ts` | #703 |
| `supabase/functions/postona-threads-reservations/http_test.ts` | #703 |
| `supabase/functions/postona-threads-reservations/index.ts` | #703 |
| `supabase/functions/postona-x-approvals/http.ts` | #703 |
| `supabase/functions/postona-x-approvals/http_test.ts` | #703 |
| `supabase/functions/postona-x-approvals/index.ts` | #703 |
| `supabase/functions/postona-x-reservation-worker/http.ts` | #703 |
| `supabase/functions/postona-x-reservation-worker/http_test.ts` | #703 |
| `supabase/functions/postona-x-reservation-worker/index.ts` | #703 |
| `supabase/functions/postona-x-reservations/http.ts` | #703 |
| `supabase/functions/postona-x-reservations/http_test.ts` | #703 |
| `supabase/functions/postona-x-reservations/index.ts` | #703 |
| `supabase/functions/postona-x-single-post/http.ts` | #703 |
| `supabase/functions/postona-x-single-post/http_test.ts` | #703 |
| `supabase/functions/postona-x-single-post/index.ts` | #703 |
| `supabase/functions/social-mobile-account-delete/delete_logic.ts` | #703 |
| `supabase/functions/social-mobile-account-delete/delete_logic_test.ts` | #703 |
| `supabase/functions/social-mobile-account-delete/http.ts` | #703 |
| `supabase/functions/social-mobile-account-delete/x_service_end_contract.ts` | #703 |
| `supabase/functions/social-mobile-account-delete/x_service_end_contract_test.ts` | #703 |
| `supabase/functions/social-mobile-threads-disconnect/http.ts` | #703 |
| `supabase/functions/social-mobile-threads-disconnect/http_test.ts` | #703 |
| `supabase/functions/social-mobile-threads-disconnect/index.ts` | #703 |
| `supabase/functions/social-mobile-threads-publish/http.ts` | #703 |
| `supabase/functions/social-mobile-threads-publish/http_test.ts` | #703 |
| `supabase/functions/social-mobile-threads-publish/index.ts` | #703 |
| `supabase/functions/social-mobile-threads-publish/logic.ts` | #703 |
| `supabase/functions/social-mobile-threads-publish/logic_test.ts` | #703 |
| `supabase/functions/threads-meta-callbacks/http.ts` | #703 |
| `supabase/functions/threads-meta-callbacks/http_test.ts` | #703, #709 |
| `supabase/functions/threads-meta-callbacks/index.ts` | #703 |
| `supabase/functions/threads-meta-callbacks/local_http_test.ts` | #709 |
| `supabase/functions/threads-oauth-connect-user/deno.json` | #703 |
| `supabase/functions/threads-oauth-connect-user/index.ts` | #703 |
| `supabase/functions/x-oauth-connect-user/index.ts` | #703 |
| `supabase/functions/x-oauth-connect-user/oauth_logic.ts` | #703 |
| `supabase/functions/x-oauth-connect-user/oauth_logic_test.ts` | #703 |
| `supabase/functions/x-oauth-connect-user/oauth_refusal_status_test.ts` | #703 |
| `supabase/functions/x-oauth-connect-user/oauth_t13_403_test.ts` | #703 |
| `supabase/functions/x-test-post/vault_account_auth.ts` | #703 |
| `supabase/functions/x-test-post/vault_account_auth_test.ts` | #703 |
| `supabase/migrations/20261017120000_ai_consumer_call_store.sql` | #703 |
| `supabase/migrations/20261017150000_ai_ledger_user_erasure.sql` | #703 |
| `supabase/migrations/20261020154536_ai_calls_owner_held_rc_guard.sql` | #703 |
| `supabase/tests/ai_account_deletion_cleanup_contract.ts` | #703 |
| `supabase/tests/ai_account_deletion_cleanup_contract_pg_test.ts` | #703 |
| `supabase/tests/ai_account_deletion_cleanup_contract_run.sh` | #703 |
| `supabase/tests/ai_account_deletion_cleanup_contract_test.ts` | #703 |
| `supabase/tests/ai_call_store_maintenance_mock.ts` | #703 |
| `supabase/tests/ai_call_store_maintenance_mock_test.ts` | #703 |
| `supabase/tests/ai_calls_owner_held_rc_guard_rollback.sql` | #703 |
| `supabase/tests/ai_consumer_call_store_behavior.sql` | #703 |
| `supabase/tests/ai_consumer_call_store_bridge_e2e_test.ts` | #703 |
| `supabase/tests/ai_consumer_call_store_digest.sql` | #703 |
| `supabase/tests/ai_consumer_call_store_fixture.sql` | #703 |
| `supabase/tests/ai_consumer_call_store_mutations.sh` | #703 |
| `supabase/tests/ai_consumer_call_store_rollback.sql` | #703 |
| `supabase/tests/ai_consumer_call_store_rollback_preflight.sql` | #703 |
| `supabase/tests/ai_consumer_call_store_run.sh` | #703 |
| `supabase/tests/ai_ledger_user_erasure_behavior.sql` | #703 |
| `supabase/tests/ai_ledger_user_erasure_facts.sql` | #703 |
| `supabase/tests/ai_ledger_user_erasure_fixture.sql` | #703 |
| `supabase/tests/ai_ledger_user_erasure_mutations.sh` | #703 |
| `supabase/tests/ai_ledger_user_erasure_policy_pii_repro.sql` | #703 |
| `supabase/tests/ai_ledger_user_erasure_rollback.sql` | #703 |
| `supabase/tests/ai_ledger_user_erasure_run.sh` | #703 |
| `supabase/tests/common_ai_cross_app_gateway_contract_test.ts` | #703 |
| `supabase/tests/common_ai_cross_app_gateway_reference.ts` | #703 |
| `supabase/tests/common_ai_gateway_app_authority_e2e_test.ts` | #703 |
| `supabase/tests/common_ai_gateway_app_authority_pg_run.sh` | #703 |
| `supabase/tests/common_ai_gateway_app_authority_pg_test.ts` | #703 |
| `supabase/tests/common_ai_gateway_busy_aba_offline_test.ts` | #703 |
| `supabase/tests/common_ai_gateway_callstore_pg_run.sh` | #703 |
| `supabase/tests/common_ai_gateway_callstore_pg_test.ts` | #703 |
| `supabase/tests/common_ai_gateway_conformance_test.ts` | #703 |
| `supabase/tests/common_ai_gateway_edge_preflight.ts` | #703 |
| `supabase/tests/common_ai_gateway_fence_review_pg_test.ts` | #703 |
| `supabase/tests/common_ai_gateway_g5_compat_test.ts` | #703 |
| `supabase/tests/common_ai_gateway_legacy_fence_test.ts` | #703 |
| `supabase/tests/common_ai_gateway_lost_reserve_pg_test.ts` | #703 |
| `supabase/tests/common_ai_gateway_owner_held_contract_pg_test.ts` | #703 |
| `supabase/tests/common_ai_gateway_owner_held_fake.ts` | #703 |
| `supabase/tests/common_ai_gateway_owner_held_fixture.ts` | #703 |
| `supabase/tests/common_ai_gateway_owner_held_isolation_baseline_pg_test.ts` | #703 |
| `supabase/tests/common_ai_gateway_owner_held_isolation_fence_pg_test.ts` | #703 |
| `supabase/tests/common_ai_gateway_owner_held_isolation_guard_pg_test.ts` | #703 |
| `supabase/tests/common_ai_gateway_owner_held_ledger_pg_test.ts` | #703 |
| `supabase/tests/common_ai_gateway_owner_held_offline_test.ts` | #703 |
| `supabase/tests/common_ai_gateway_owner_held_rc_guard_migration_pg_test.ts` | #703 |
| `supabase/tests/common_ai_gateway_post_assist_edge_test.ts` | #703 |
| `supabase/tests/common_ai_gateway_post_assist_g5_48_pg_run.sh` | #703 |
| `supabase/tests/common_ai_gateway_post_assist_g5_48_pg_test.ts` | #703 |
| `supabase/tests/common_ai_gateway_post_assist_mvp_test.ts` | #703 |
| `supabase/tests/common_ai_gateway_post_assist_test.ts` | #703 |
| `supabase/tests/common_ai_gateway_postona_consult_pg_run.sh` | #703 |
| `supabase/tests/common_ai_gateway_postona_consult_pg_test.ts` | #703 |
| `supabase/tests/common_ai_gateway_postona_consult_test.ts` | #703 |
| `supabase/tests/common_ai_gateway_r1_r2_corrective_pg_test.ts` | #703 |
| `supabase/tests/common_ai_gateway_r1_v1_consumer_contract_test.ts` | #703 |
| `supabase/tests/common_ai_gateway_r1_v1_failclosed_extension_test.ts` | #703 |
| `supabase/tests/common_ai_gateway_recovery_pg_run.sh` | #703 |
| `supabase/tests/common_ai_gateway_recovery_pg_test.ts` | #703 |
| `supabase/tests/common_ai_gateway_recovery_test.ts` | #703 |
| `supabase/tests/common_ai_gateway_restart_race_pg_run.sh` | #703 |
| `supabase/tests/common_ai_gateway_restart_race_pg_test.ts` | #703 |
| `supabase/tests/common_ai_gateway_restart_race_support.ts` | #703 |
| `supabase/tests/common_ai_gateway_restart_race_worker.ts` | #703 |
| `supabase/tests/common_ai_gateway_runtime_pg_run.sh` | #703 |
| `supabase/tests/common_ai_gateway_runtime_pg_test.ts` | #703 |
| `supabase/tests/common_ai_gateway_runtime_test.ts` | #703 |
| `supabase/tests/fixtures/g5_verdict_v1_rpc_samples.json` | #703 |
| `supabase/tests/fixtures/g6_24_provider_isolation/provider_isolation_g6.patch` | #703 |
| `supabase/tests/fixtures/g6_26_local_edge/postona-post-assist-localtest/index.ts` | #703 |
| `supabase/tests/postona_consult_shared_provider_seam.ts` | #703 |
| `supabase/tests/postona_consult_shared_provider_seam_pg_test.ts` | #703 |
| `supabase/tests/postona_consult_shared_provider_seam_run.sh` | #703 |
| `supabase/tests/postona_consult_shared_provider_seam_test.ts` | #703 |
| `supabase/tests/postona_g4_credential_verdict_x_behavior.sql` | #703 |
| `supabase/tests/postona_g4_oauth_local_stack/g4ls-threads-connect/index.ts` | #703 |
| `supabase/tests/postona_g4_oauth_local_stack/g4ls-threads-disconnect/index.ts` | #703 |
| `supabase/tests/postona_g4_oauth_local_stack/g4ls-x-connect/index.ts` | #703 |
| `supabase/tests/postona_g4_oauth_local_stack/lib.ts` | #703 |
| `supabase/tests/postona_g4_oauth_local_stack/run.sh` | #703 |
| `supabase/tests/postona_g4_oauth_state_replay_offline_qa.mjs` | #703 |
| `supabase/tests/postona_g4_personal_workspace_oauth_offline_qa.mjs` | #703 |
| `supabase/tests/postona_g4_s1f1_callback_boundary_offline_qa.mjs` | #703 |
| `supabase/tests/postona_g4_threads_app_flow_edge.ts` | #703, #709 |
| `supabase/tests/postona_g4_threads_bridge_flow.smoke.ts` | #703 |
| `supabase/tests/postona_g4_threads_entry_recheck_behavior.sql` | #703 |
| `supabase/tests/postona_g4_threads_entry_recheck_run.sh` | #703 |
| `supabase/tests/postona_g4_threads_person_session_behavior.sql` | #703 |
| `supabase/tests/postona_g4_threads_person_session_claims.sql` | #703 |
| `supabase/tests/postona_g4_threads_person_session_run.sh` | #703, #709 |
| `supabase/tests/postona_g4_threads_publish_process_gate_run.sh` | #709 |
| `supabase/tests/postona_g4_x_oauth_app_flow_run.sh` | #703 |
| `supabase/tests/postona_g4_x_oauth_dependency_guard_run.sh` | #703 |
| `supabase/tests/postona_g4_x_oauth_personal_epoch_behavior.sql` | #703 |
| `supabase/tests/postona_g4_x_oauth_personal_epoch_run.sh` | #703 |
| `supabase/tests/postona_g4_x_oauth_personal_epoch_world.sql` | #703 |
| `supabase/tests/postona_g4_x_oauth_personal_mvp_build.py` | #703 |
| `supabase/tests/postona_g4_x_oauth_preexchange_behavior.sql` | #703 |
| `supabase/tests/postona_g4_x_oauth_preexchange_run.sh` | #703 |
| `supabase/tests/postona_g4_x_oauth_product_wiring_behavior.sql` | #703 |
| `supabase/tests/postona_g4_x_oauth_product_wiring_run.sh` | #703 |
| `supabase/tests/postona_g4_x_oauth_product_wiring_shape.sql` | #703 |
| `supabase/tests/postona_g4_x_oauth_t13_run.sh` | #703 |
| `supabase/tests/postona_g4_x_oauth_user_flow_behavior.sql` | #703 |
| `supabase/tests/postona_g4_x_oauth_user_flow_run.sh` | #703 |
| `supabase/tests/postona_g4_x_send_credential_before.sql` | #709 |
| `supabase/tests/postona_g4_x_send_credential_behavior.sql` | #709 |
| `supabase/tests/postona_g4_x_send_credential_e2e/l47_step.ts.txt` | #709 |
| `supabase/tests/postona_g4_x_send_credential_e2e/twin_index.ts` | #709 |
| `supabase/tests/postona_g4_x_send_credential_e2e_run.sh` | #709 |
| `supabase/tests/postona_g4_x_send_credential_g3_contract_test.ts` | #709 |
| `supabase/tests/postona_g4_x_send_credential_run.sh` | #709 |
| `supabase/tests/postona_personal_auth_bundle_build.py` | #703 |
| `supabase/tests/postona_personal_auth_bundle_entrypoints_pg_test.ts` | #703 |
| `supabase/tests/postona_personal_auth_bundle_pg_run.sh` | #703 |
| `supabase/tests/postona_personal_auth_bundle_pg_test.ts` | #703 |
| `supabase/tests/postona_personal_auth_bundle_verify.py` | #703 |
| `supabase/tests/postona_personal_auth_consumer_alignment_pg_run.sh` | #703 |
| `supabase/tests/postona_personal_auth_consumer_alignment_pg_test.ts` | #703 |
| `supabase/tests/postona_personal_auth_consumer_batch_pg_run.sh` | #703 |
| `supabase/tests/postona_personal_auth_consumer_batch_pg_test.ts` | #703 |
| `supabase/tests/postona_personal_auth_migration_build.py` | #703 |
| `supabase/tests/postona_personal_auth_migration_pg_run.sh` | #703 |
| `supabase/tests/postona_personal_auth_migration_pg_test.ts` | #703 |
| `supabase/tests/postona_personal_media_box_local_test.ts` | #703 |
| `supabase/tests/postona_personal_mvp_auth_build.py` | #703 |
| `supabase/tests/postona_personal_mvp_auth_pg_run.sh` | #703 |
| `supabase/tests/postona_personal_mvp_auth_pg_test.ts` | #703 |
| `supabase/tests/postona_personal_mvp_release_pg_run.sh` | #703 |
| `supabase/tests/postona_personal_mvp_release_pg_test.ts` | #703 |
| `supabase/tests/postona_personal_workspace_local_run.sh` | #703, #696 |
| `supabase/tests/postona_personal_workspace_local_test.ts` | #703 |
| `supabase/tests/postona_post_assist_client_contract_test.ts` | #703 |
| `supabase/tests/postona_post_assist_client_reference.ts` | #703 |
| `supabase/tests/postona_post_assist_g5_pin_local_run.sh` | #703 |
| `supabase/tests/postona_post_assist_g5_pin_local_test.ts` | #703 |
| `supabase/tests/postona_post_assist_local_edge_run.sh` | #703 |
| `supabase/tests/postona_post_assist_local_edge_test.ts` | #703 |
| `supabase/tests/postona_push_devices_local_test.ts` | #696 |
| `supabase/tests/postona_threads_binding_custody_behavior.sql` | #703 |
| `supabase/tests/postona_threads_binding_epoch_behavior.sql` | #703 |
| `supabase/tests/postona_threads_binding_epoch_collision.mjs` | #703 |
| `supabase/tests/postona_threads_binding_epoch_run.sh` | #703 |
| `supabase/tests/postona_threads_cleanup_behavior.sql` | #703 |
| `supabase/tests/postona_threads_cleanup_fixture.sql` | #703 |
| `supabase/tests/postona_threads_cleanup_run.sh` | #703 |
| `supabase/tests/postona_threads_connect_fingerprint_behavior.sql` | #703 |
| `supabase/tests/postona_threads_connect_fingerprint_run.sh` | #703 |
| `supabase/tests/postona_threads_connect_smoke_run.sh` | #703 |
| `supabase/tests/postona_threads_credential_composition_behavior.sql` | #703 |
| `supabase/tests/postona_threads_credential_composition_run.sh` | #703 |
| `supabase/tests/postona_threads_disconnect_behavior.sql` | #703 |
| `supabase/tests/postona_threads_disconnect_run.sh` | #703 |
| `supabase/tests/postona_threads_integration_run.sh` | #703 |
| `supabase/tests/postona_threads_lease_binding_behavior.sql` | #703 |
| `supabase/tests/postona_threads_lease_binding_run.sh` | #703 |
| `supabase/tests/postona_threads_lease_invalidation_behavior.sql` | #703 |
| `supabase/tests/postona_threads_lease_invalidation_legacy_patch.py` | #703 |
| `supabase/tests/postona_threads_lease_invalidation_run.sh` | #703 |
| `supabase/tests/postona_threads_meta_callback_contract_test.ts` | #703 |
| `supabase/tests/postona_threads_meta_callbacks_local_http_run.sh` | #709 |
| `supabase/tests/postona_threads_oauth_behavior.sql` | #703 |
| `supabase/tests/postona_threads_oauth_mock_t13_fixture.sql` | #703 |
| `supabase/tests/postona_threads_oauth_run.sh` | #703 |
| `supabase/tests/postona_threads_oauth_test_fixture.sql` | #703 |
| `supabase/tests/postona_threads_publish_behavior.sql` | #703 |
| `supabase/tests/postona_threads_publish_fixture.sql` | #703 |
| `supabase/tests/postona_threads_publish_run.sh` | #703 |
| `supabase/tests/postona_threads_release_behavior.sql` | #703 |
| `supabase/tests/postona_threads_release_fixture.sql` | #703 |
| `supabase/tests/postona_threads_release_run.sh` | #703 |
| `supabase/tests/postona_threads_rotation_behavior.sql` | #703 |
| `supabase/tests/postona_threads_rotation_cas_behavior.sql` | #703 |
| `supabase/tests/postona_threads_rotation_cas_collision.mjs` | #703 |
| `supabase/tests/postona_threads_rotation_cas_run.sh` | #703 |
| `supabase/tests/postona_threads_rotation_fixture.sql` | #703 |
| `supabase/tests/postona_threads_rotation_run.sh` | #703 |
| `supabase/tests/postona_threads_t13_behavior.sql` | #703 |
| `supabase/tests/postona_threads_t13_cleanup_lease.sql` | #703 |
| `supabase/tests/postona_threads_t13_fixture.sql` | #703 |
| `supabase/tests/postona_threads_t13_run.sh` | #703 |
| `supabase/tests/postona_threads_token_digest_behavior.sql` | #703 |
| `supabase/tests/postona_threads_token_digest_run.sh` | #703 |
| `supabase/tests/postona_threads_token_read_toctou_barrier.sql` | #703 |
| `supabase/tests/postona_threads_token_read_toctou_run.sh` | #703 |
| `supabase/tests/postona_workspace_ownership_lock_run.sh` | #703 |
| `supabase/tests/postona_workspace_ownership_lock_test.ts` | #703 |

## 手順B（2026-12-21、#733 REVIEW_AND_GO 7900659094）

| 順序 | 元ブランチ・固定HEAD | merge commit | 実効変更パス |
| --- | --- | --- | ---: |
| 1 | H5 `postona/dec-ui` `959cd782ab8ecb89d397791b2670b76d196ab6af` | `dbe48b1e3b886919ad0b9cc94ec904267f3a556a` | 31 |
| 2 | H2 `postona/dec-backend` `db1475d4a595d862ac1086fadfb65e17e0b7a4f7` | `27c155717044fcc1153ed79675ca0bcf86e3913d` | 410 |

- H5の出所・採否・入力: [PROVENANCE](../dec-ui/PROVENANCE.md)、[NOT-APPLIED](../dec-ui/NOT-APPLIED.md)。
- H2の証跡・元バンドルSHA・ファイルSHA: [PROVENANCE](../dec-candidates/PROVENANCE.md)、[BASE-PINS-MATCH](../dec-candidates/BASE-PINS-MATCH.md)、[INVENTORY](../dec-candidates/INVENTORY.md)。
- H2のSQL候補はM2の参考資料。migrations差分0。全候補の原本はH2固定HEADと上記証跡に追跡できる。
- 衝突した6ファイルで採らなかったhunkの原本も固定H2 HEADから復元可能。実効変更なしの3ファイル（reservation-flow.ts、api.ts、worker/http.ts）は#703/#704由来を維持。各hunkの採否は[CONFLICTS](CONFLICTS.md)。

### Bのパス別由来（441件、文書追記前）

| ファイル | 由来 |
| --- | --- |
| `apps/social-mobile/qa/g3-history/results.ts` | H5 959cd782 |
| `apps/social-mobile/qa/initial-consent/build-target.js` | H5 959cd782 |
| `apps/social-mobile/qa/initial-consent/confirmation-wire.ts` | H5 959cd782 |
| `apps/social-mobile/qa/initial-consent/confirmation.ts` | H5 959cd782 |
| `apps/social-mobile/qa/initial-consent/entry.tsx` | H5 959cd782 |
| `apps/social-mobile/qa/initial-consent/fixture.ts` | H5 959cd782 |
| `apps/social-mobile/qa/initial-consent/generation-permission.ts` | H5 959cd782 |
| `apps/social-mobile/qa/initial-consent/metro.config.cjs` | H5 959cd782 |
| `apps/social-mobile/qa/initial-consent/native/Info.qa-keys.plist` | H5 959cd782 |
| `apps/social-mobile/qa/initial-consent/native/SimulatorEmbeddedQA.xcconfig` | H5 959cd782 |
| `apps/social-mobile/qa/initial-consent/native/stage-embedded-bundle.sh` | H5 959cd782 |
| `apps/social-mobile/qa/initial-consent/plan-estimate.ts` | H5 959cd782 |
| `apps/social-mobile/qa/initial-consent/preview.tsx` | H5 959cd782 |
| `apps/social-mobile/qa/initial-consent/route-ports.tsx` | H5 959cd782 |
| `apps/social-mobile/qa/initial-consent/simulator-band.ts` | H5 959cd782 |
| `apps/social-mobile/qa/initial-consent/simulator-entry.js` | H5 959cd782 |
| `apps/social-mobile/qa/initial-consent/simulator-profile.json` | H5 959cd782 |
| `apps/social-mobile/qa/initial-consent/simulator-threads.ts` | H5 959cd782 |
| `apps/social-mobile/qa/initial-consent/synthetic-occurrence.ts` | H5 959cd782 |
| `apps/social-mobile/qa/initial-consent/t3-start-window.ts` | H5 959cd782 |
| `apps/social-mobile/qa/initial-consent/threads-scheduled.ts` | H5 959cd782 |
| `apps/social-mobile/src/app/(tabs)/history.tsx` | H5 959cd782 |
| `apps/social-mobile/src/app/posts/[id].tsx` | H5 959cd782 |
| `apps/social-mobile/src/domain/schedule-planner.ts` | H2 db1475d4 |
| `apps/social-mobile/src/features/history/history-list.tsx` | H5 959cd782 |
| `apps/social-mobile/src/features/history/post-result-card.tsx` | H5 959cd782 |
| `apps/social-mobile/src/features/settings/settings-layout.tsx` | H5 959cd782 |
| `docs/postona/dec-candidates/BASE-PINS-MATCH.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/CONFLICTS.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/INVENTORY.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/PROVENANCE.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/VALIDATION.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-p3-b432278-integrated-NON_APPLY/REVIEW.NON_APPLY.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-p3-b432278-integrated-NON_APPLY/SHA256SUMS` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-p3-b432278-integrated-NON_APPLY/checks/a09-x-late-success/PINS.NON_APPLY.json` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-p3-b432278-integrated-NON_APPLY/checks/a09-x-late-success/README.NON_APPLY.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-p3-b432278-integrated-NON_APPLY/checks/a09-x-late-success/reconciliation.ts` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-p3-b432278-integrated-NON_APPLY/checks/a09-x-late-success/reconciliation_test.ts` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-p3-b432278-integrated-NON_APPLY/checks/a09-x-late-success/sql/01-g4-read.NON_APPLY.sql` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-p3-b432278-integrated-NON_APPLY/checks/a09-x-late-success/sql/02-common-pair.NON_APPLY.sql` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-p3-b432278-integrated-NON_APPLY/checks/a09-x-late-success/sql/03-g3-journal.NON_APPLY.sql` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-p3-b432278-integrated-NON_APPLY/checks/a09-x-late-success/test_write_xid_contract.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-p3-b432278-integrated-NON_APPLY/checks/a09-x-single-terminal/transition.ts` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-p3-b432278-integrated-NON_APPLY/context/a.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-p3-b432278-integrated-NON_APPLY/context/b.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-p3-b432278-integrated-NON_APPLY/context/c.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-p3-b432278-integrated-NON_APPLY/context/d.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-p3-b432278-integrated-NON_APPLY/evidence/RECONCILIATION.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-p3-b432278-integrated-NON_APPLY/evidence/SQL-CONTRACT.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-p3-b432278-integrated-NON_APPLY/inputs/ARCHIVE-PINS.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-p3-b432278-integrated-NON_APPLY/inputs/CHANGED_FILES.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-p3-b432278-integrated-NON_APPLY/inputs/DIFF.patch` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-p3-b432278-integrated-NON_APPLY/inputs/DIFF_STAT.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-p3-b432278-integrated-NON_APPLY/inputs/TREES.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-p3-quarantine-ack-7661f04-NON_APPLY/ARCHIVE-REPLAY.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-p3-quarantine-ack-7661f04-NON_APPLY/CHANGED_FILES.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-p3-quarantine-ack-7661f04-NON_APPLY/QUARANTINE-TEST.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-p3-quarantine-ack-7661f04-NON_APPLY/REGRESSION.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-p3-quarantine-ack-7661f04-NON_APPLY/SHA256SUMS` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-p3-quarantine-ack-7661f04-NON_APPLY/SOURCE-PINS.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-p3-resolution-2a43172-NON_APPLY/ARCHIVE-PINS.json` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-p3-resolution-2a43172-NON_APPLY/CHANGED_FILES.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-p3-resolution-2a43172-NON_APPLY/GREEN.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-p3-resolution-2a43172-NON_APPLY/PATCH-READBACK.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-p3-resolution-2a43172-NON_APPLY/RED.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-p3-resolution-2a43172-NON_APPLY/SHA256SUMS` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-p3-uuid-epoch-b432278-NON_APPLY/ARCHIVE-REPLAY.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-p3-uuid-epoch-b432278-NON_APPLY/GREEN.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-p3-uuid-epoch-b432278-NON_APPLY/P3C-REGRESSION.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-p3-uuid-epoch-b432278-NON_APPLY/PATCH-READBACK.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-p3-uuid-epoch-b432278-NON_APPLY/RED.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-p3-uuid-epoch-b432278-NON_APPLY/SHA256SUMS` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-p3-write-xid-ccf7b2b-NON_APPLY/CHANGED_FILES.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-p3-write-xid-ccf7b2b-NON_APPLY/CONTRACT.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-p3-write-xid-ccf7b2b-NON_APPLY/NEGATIVE.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-p3-write-xid-ccf7b2b-NON_APPLY/PATCH-READBACK.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-p3-write-xid-ccf7b2b-NON_APPLY/RECONCILIATION.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-p3-write-xid-ccf7b2b-NON_APPLY/SHA256SUMS` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-start-timeout-a62d731-NON_APPLY/B432-SOURCE.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-start-timeout-a62d731-NON_APPLY/BASE-SOURCE-PINS.tsv` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-start-timeout-a62d731-NON_APPLY/DIFF.patch` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-start-timeout-a62d731-NON_APPLY/IDENTITY.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-start-timeout-a62d731-NON_APPLY/RUN.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-start-timeout-a62d731-NON_APPLY/SHA256SUMS` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-start-timeout-a62d731-NON_APPLY/SOURCES.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-start-timeout-a62d731-NON_APPLY/X-CLAIM-ACK-RECOVERY.NON_APPLY.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-start-timeout-a62d731-NON_APPLY/X-ISSUANCE-RECOVERY.NON_APPLY.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-start-timeout-a62d731-NON_APPLY/X-STAGE09-CLAIM-XID.NON_APPLY.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-start-timeout-a62d731-NON_APPLY/X-STAGE09-READER-TRANSPORT.NON_APPLY.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-start-timeout-a62d731-NON_APPLY/checks/a09-start-timeout-second-call/README.NON_APPLY.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-start-timeout-a62d731-NON_APPLY/evidence/CLAIM-CHECK.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-start-timeout-a62d731-NON_APPLY/evidence/CLAIM-TESTS.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-start-timeout-a62d731-NON_APPLY/evidence/DENO-VERSION.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-start-timeout-a62d731-NON_APPLY/evidence/ISSUANCE-RAW-PINS.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-start-timeout-a62d731-NON_APPLY/evidence/ISSUANCE-SQL-CHECKS.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-start-timeout-a62d731-NON_APPLY/evidence/ISSUANCE-SQL-CONTROLS.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-start-timeout-a62d731-NON_APPLY/evidence/ISSUANCE-WORKER-TESTS.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-start-timeout-a62d731-NON_APPLY/evidence/STAGE09-CLAIM-XID-TESTS.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-start-timeout-a62d731-NON_APPLY/evidence/STAGE09-PROVENANCE.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-start-timeout-a62d731-NON_APPLY/evidence/STAGE09-TRANSPORT-TESTS.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-start-timeout-a62d731-NON_APPLY/sql/x-issuance-recovery/01-g5-forward.NON_APPLY.sql` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-start-timeout-a62d731-NON_APPLY/sql/x-issuance-recovery/01-g5-rollback.NON_APPLY.sql` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-start-timeout-a62d731-NON_APPLY/sql/x-issuance-recovery/02-g3-forward.NON_APPLY.sql` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-start-timeout-a62d731-NON_APPLY/sql/x-issuance-recovery/02-g3-rollback.NON_APPLY.sql` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-start-timeout-a62d731-NON_APPLY/sql/x-issuance-recovery/MANIFEST.NON_APPLY.json` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-start-timeout-a62d731-NON_APPLY/sql/x-issuance-recovery/SOURCE-PINS.NON_APPLY.json` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-start-timeout-a62d731-NON_APPLY/sql/x-issuance-recovery/restore_sources.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-start-timeout-a62d731-NON_APPLY/sql/x-issuance-recovery/verify.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-a09-start-timeout-a62d731-NON_APPLY/sql/x-issuance-recovery/verify_inputs_test.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-g5-pair-preflight-3e18acf-NON_APPLY/B-G5-PAIR-PREFLIGHT.NON_APPLY.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-g5-pair-preflight-3e18acf-NON_APPLY/G5-FORWARD12-DAILY-DEPS.NON_APPLY.json` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-g5-pair-preflight-3e18acf-NON_APPLY/G5-FORWARD12-PINS.NON_APPLY.json` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-g5-pair-preflight-3e18acf-NON_APPLY/G5-WRITER-PREFIX.NON_APPLY.json` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-g5-pair-preflight-3e18acf-NON_APPLY/REVIEW-P2.NON_APPLY.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-g5-pair-preflight-3e18acf-NON_APPLY/evidence/AUTH-VERIFIER.json` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-g5-pair-preflight-3e18acf-NON_APPLY/evidence/B-G5-PAIR-PREFLIGHT-TESTS.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-g5-pair-preflight-3e18acf-NON_APPLY/evidence/B-G5-PAIR-PREFLIGHT.json` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-g5-pair-preflight-3e18acf-NON_APPLY/evidence/DAILY-VERIFIER.json` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-g5-pair-preflight-3e18acf-NON_APPLY/evidence/TESTS.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-g5-pair-preflight-3e18acf-NON_APPLY/evidence/WRITER-NEGATIVES.json` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-g5-pair-preflight-3e18acf-NON_APPLY/g5_writer_prefix_evidence.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-g5-pair-preflight-3e18acf-NON_APPLY/inspect_b_g5_pairs.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-g5-pair-preflight-3e18acf-NON_APPLY/restore_g5_review_inputs.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-g5-pair-preflight-3e18acf-NON_APPLY/sql/12-g5-orchestrate.NON_APPLY.sql` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-g5-pair-preflight-3e18acf-NON_APPLY/test_b_g5_pairs.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-g5-pair-preflight-3e18acf-NON_APPLY/test_g5_writer_order_model.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-g5-pair-preflight-3e18acf-NON_APPLY/test_g5_writer_source_pins.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-g5-pair-preflight-3e18acf-NON_APPLY/test_verify_g5_forward12.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-g5-pair-preflight-3e18acf-NON_APPLY/verify_g3_restore_inputs.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-g5-pair-preflight-3e18acf-NON_APPLY/verify_g5_forward12.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-g5-pair-preflight-3e18acf-NON_APPLY/verify_g5_forward12_daily_dependencies.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/BASE-SOURCE-PINS.tsv` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/BASE.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/CHANGED_FILES.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/CONTROLS.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/DIFF.patch` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/HEAD.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/HOLD.json` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/SHA256SUMS` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/SOURCES.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/TREE.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/X-CLAIM-ACK-RECOVERY.NON_APPLY.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/X-ISSUANCE-RECOVERY.NON_APPLY.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/X-STAGE09-CLAIM-XID.NON_APPLY.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/X-STAGE09-READER-TRANSPORT.NON_APPLY.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/X-STAGE13-CLAIM-CAPTURE.NON_APPLY.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/X-STAGE13-PENDING-SCOPE.NON_APPLY.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/checks/b-owner-route/README.NON_APPLY.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/checks/b-owner-route/SOURCE-PINS.NON_APPLY.json` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/checks/b-owner-route/check.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/checks/b-owner-route/check_test.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/evidence/CLAIM-CHECK.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/evidence/CLAIM-TESTS.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/evidence/DENO-VERSION.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/evidence/ISSUANCE-RAW-PINS.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/evidence/ISSUANCE-SQL-CHECKS.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/evidence/ISSUANCE-SQL-CONTROLS.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/evidence/ISSUANCE-WORKER-TESTS.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/evidence/SCOPE-SQL.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/evidence/SCOPE-TESTS.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/evidence/STAGE09-CLAIM-XID-TESTS.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/evidence/STAGE09-PROVENANCE.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/evidence/STAGE09-TRANSPORT-TESTS.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/evidence/STAGE13-SOURCES.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/evidence/STAGE13-TESTS.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/reference/34-08-g3-evidence.RAW.sql` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/reference/34-09-g5-binder-and-readback.PROJECTION.sql` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/reference/34-10-g3-write.RAW.sql` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/reference/B-OVERLAY.REFERENCE.json` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/sql/x-b-issuance-integrated/MANIFEST.NON_APPLY.json` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/sql/x-b-issuance-integrated/README.NON_APPLY.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/sql/x-b-issuance-integrated/e7f7c10-RECOVERY.REFERENCE.json` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/sql/x-b-issuance-integrated/guard.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/sql/x-b-issuance-review/MANIFEST.NON_APPLY.json` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/sql/x-b-issuance-review/README.NON_APPLY.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/sql/x-b-issuance-review/guard.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/sql/x-b-issuance-review/test_guard.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/sql/x-issuance-recovery/01-g5-forward.NON_APPLY.sql` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/sql/x-issuance-recovery/01-g5-rollback.NON_APPLY.sql` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/sql/x-issuance-recovery/02-g3-forward.NON_APPLY.sql` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/sql/x-issuance-recovery/02-g3-rollback.NON_APPLY.sql` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/sql/x-issuance-recovery/MANIFEST.NON_APPLY.json` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/sql/x-issuance-recovery/SOURCE-PINS.NON_APPLY.json` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/sql/x-issuance-recovery/restore_sources.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/sql/x-issuance-recovery/verify.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/sql/x-pending-scope-withdrawal/01-g5-rollback.NON_APPLY.sql` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/sql/x-pending-scope-withdrawal/02-g3-rollback.NON_APPLY.sql` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/sql/x-pending-scope-withdrawal/MANIFEST.NON_APPLY.json` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/sql/x-pending-scope-withdrawal/README.NON_APPLY.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/sql/x-pending-scope-withdrawal/verify.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/sql/x-pending-scope-withdrawal/verify_test.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/sql/x-pending-scope/01-g3-forward.NON_APPLY.sql` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-b-owner-route-4668091-NON_APPLY/sql/x-pending-scope/02-g5-forward.NON_APPLY.sql` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-g5-stage12-13-84bff64-NON_APPLY/G5-FORWARD12-DAILY-DEPS.NON_APPLY.json` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-g5-stage12-13-84bff64-NON_APPLY/G5-FORWARD12-PINS.NON_APPLY.json` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-g5-stage12-13-84bff64-NON_APPLY/G5-WRITER-PREFIX.NON_APPLY.json` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-g5-stage12-13-84bff64-NON_APPLY/REVIEW-P2.NON_APPLY.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-g5-stage12-13-84bff64-NON_APPLY/X-GENERATION-CONTEXT.NON_APPLY.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-g5-stage12-13-84bff64-NON_APPLY/X-STAGE12-13-TRANSACTION.NON_APPLY.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-g5-stage12-13-84bff64-NON_APPLY/evidence/AUTH-VERIFIER.json` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-g5-stage12-13-84bff64-NON_APPLY/evidence/DAILY-VERIFIER.json` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-g5-stage12-13-84bff64-NON_APPLY/evidence/TESTS.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-g5-stage12-13-84bff64-NON_APPLY/evidence/WRITER-NEGATIVES.json` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-g5-stage12-13-84bff64-NON_APPLY/evidence/X-CONTEXT-CHECK.json` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-g5-stage12-13-84bff64-NON_APPLY/evidence/X-CONTEXT-TESTS.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-g5-stage12-13-84bff64-NON_APPLY/evidence/X-STAGE12-13-CONTROLS.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-g5-stage12-13-84bff64-NON_APPLY/evidence/X-STAGE12-13-MODEL.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-g5-stage12-13-84bff64-NON_APPLY/evidence/X-STAGE12-13-TRANSACTION.json` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-g5-stage12-13-84bff64-NON_APPLY/g5_writer_prefix_evidence.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-g5-stage12-13-84bff64-NON_APPLY/restore_g5_review_inputs.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-g5-stage12-13-84bff64-NON_APPLY/sql/12-g5-orchestrate.NON_APPLY.sql` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-g5-stage12-13-84bff64-NON_APPLY/sql/x-generation-context-read-boundary.NON_APPLY.sql` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-g5-stage12-13-84bff64-NON_APPLY/test_g5_writer_order_model.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-g5-stage12-13-84bff64-NON_APPLY/test_g5_writer_source_pins.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-g5-stage12-13-84bff64-NON_APPLY/test_verify_g5_forward12.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-g5-stage12-13-84bff64-NON_APPLY/test_x_generation_context_model.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-g5-stage12-13-84bff64-NON_APPLY/test_x_generation_transaction_evidence.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-g5-stage12-13-84bff64-NON_APPLY/verify_g3_restore_inputs.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-g5-stage12-13-84bff64-NON_APPLY/verify_g5_forward12.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-g5-stage12-13-84bff64-NON_APPLY/verify_g5_forward12_daily_dependencies.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-g5-stage12-13-84bff64-NON_APPLY/verify_x_generation_context_contract.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-g5-stage12-13-84bff64-NON_APPLY/x_generation_context_model.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-g5-stage12-13-84bff64-NON_APPLY/x_generation_transaction_evidence.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-a-rr-snapshot-8b39ab7-NON_APPLY/BASE-SOURCE-PINS.tsv` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-a-rr-snapshot-8b39ab7-NON_APPLY/BASE.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-a-rr-snapshot-8b39ab7-NON_APPLY/CHANGED_FILES.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-a-rr-snapshot-8b39ab7-NON_APPLY/DIFF.patch` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-a-rr-snapshot-8b39ab7-NON_APPLY/HEAD.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-a-rr-snapshot-8b39ab7-NON_APPLY/SHA256SUMS` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-a-rr-snapshot-8b39ab7-NON_APPLY/SOURCE-PINS.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-a-rr-snapshot-8b39ab7-NON_APPLY/SOURCES.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-a-rr-snapshot-8b39ab7-NON_APPLY/TESTS.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-a-rr-snapshot-8b39ab7-NON_APPLY/TREE.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-a-rr-snapshot-8b39ab7-NON_APPLY/X-CLAIM-ACK-RECOVERY.NON_APPLY.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-a-rr-snapshot-8b39ab7-NON_APPLY/X-ISSUANCE-RECOVERY.NON_APPLY.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-a-rr-snapshot-8b39ab7-NON_APPLY/X-STAGE09-CLAIM-XID.NON_APPLY.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-a-rr-snapshot-8b39ab7-NON_APPLY/X-STAGE09-READER-TRANSPORT.NON_APPLY.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-a-rr-snapshot-8b39ab7-NON_APPLY/checks/x-a-rr-snapshot/README.NON_APPLY.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-a-rr-snapshot-8b39ab7-NON_APPLY/evidence/CLAIM-CHECK.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-a-rr-snapshot-8b39ab7-NON_APPLY/evidence/CLAIM-TESTS.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-a-rr-snapshot-8b39ab7-NON_APPLY/evidence/DENO-VERSION.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-a-rr-snapshot-8b39ab7-NON_APPLY/evidence/ISSUANCE-RAW-PINS.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-a-rr-snapshot-8b39ab7-NON_APPLY/evidence/ISSUANCE-SQL-CHECKS.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-a-rr-snapshot-8b39ab7-NON_APPLY/evidence/ISSUANCE-SQL-CONTROLS.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-a-rr-snapshot-8b39ab7-NON_APPLY/evidence/ISSUANCE-WORKER-TESTS.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-a-rr-snapshot-8b39ab7-NON_APPLY/evidence/STAGE09-CLAIM-XID-TESTS.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-a-rr-snapshot-8b39ab7-NON_APPLY/evidence/STAGE09-PROVENANCE.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-a-rr-snapshot-8b39ab7-NON_APPLY/evidence/STAGE09-TRANSPORT-TESTS.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-a-rr-snapshot-8b39ab7-NON_APPLY/sql/x-issuance-recovery/01-g5-forward.NON_APPLY.sql` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-a-rr-snapshot-8b39ab7-NON_APPLY/sql/x-issuance-recovery/01-g5-rollback.NON_APPLY.sql` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-a-rr-snapshot-8b39ab7-NON_APPLY/sql/x-issuance-recovery/02-g3-forward.NON_APPLY.sql` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-a-rr-snapshot-8b39ab7-NON_APPLY/sql/x-issuance-recovery/02-g3-rollback.NON_APPLY.sql` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-a-rr-snapshot-8b39ab7-NON_APPLY/sql/x-issuance-recovery/MANIFEST.NON_APPLY.json` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-a-rr-snapshot-8b39ab7-NON_APPLY/sql/x-issuance-recovery/SOURCE-PINS.NON_APPLY.json` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-a-rr-snapshot-8b39ab7-NON_APPLY/sql/x-issuance-recovery/restore_sources.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-a-rr-snapshot-8b39ab7-NON_APPLY/sql/x-issuance-recovery/verify.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-a-rr-snapshot-8b39ab7-NON_APPLY/sql/x-issuance-recovery/verify_inputs_test.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-b-issuance-integrated-a960225-NON_APPLY/007e07f.patch` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-b-issuance-integrated-a960225-NON_APPLY/BASE.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-b-issuance-integrated-a960225-NON_APPLY/CHANGED_FILES.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-b-issuance-integrated-a960225-NON_APPLY/DIFF.patch` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-b-issuance-integrated-a960225-NON_APPLY/HEAD-AND-PARENT.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-b-issuance-integrated-a960225-NON_APPLY/HOLD.json` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-b-issuance-integrated-a960225-NON_APPLY/SHA256SUMS` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-b-issuance-integrated-a960225-NON_APPLY/SOURCES.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-b-issuance-integrated-a960225-NON_APPLY/TOOLS.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-b-issuance-integrated-a960225-NON_APPLY/TREE.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-b-issuance-map-225ebbf-NON_APPLY/BASE.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-b-issuance-map-225ebbf-NON_APPLY/CHANGED_FILES.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-b-issuance-map-225ebbf-NON_APPLY/DIFF.patch` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-b-issuance-map-225ebbf-NON_APPLY/GUARD-TESTS.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-b-issuance-map-225ebbf-NON_APPLY/HOLD.json` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-b-issuance-map-225ebbf-NON_APPLY/SHA256SUMS` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-b-issuance-map-225ebbf-NON_APPLY/TREE.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-b-pending-scope-f45cb81-NON_APPLY/CHANGED_FILES.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-b-pending-scope-f45cb81-NON_APPLY/CONTROLS.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-b-pending-scope-f45cb81-NON_APPLY/DIFF.patch` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-b-pending-scope-f45cb81-NON_APPLY/HEAD.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-b-pending-scope-f45cb81-NON_APPLY/HOLD.json` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-b-pending-scope-f45cb81-NON_APPLY/SHA256SUMS` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-b-pending-scope-f45cb81-NON_APPLY/SOURCES.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-b-pending-scope-f45cb81-NON_APPLY/TREE.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-1144bf5-followup-NON_APPLY/CHANGED_FILES.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-1144bf5-followup-NON_APPLY/DIFF.patch` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-1144bf5-followup-NON_APPLY/DIFF_STAT.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-1144bf5-followup-NON_APPLY/HEAD.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-1144bf5-followup-NON_APPLY/REPLAY.NON_APPLY.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-1144bf5-followup-NON_APPLY/SHA256SUMS` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-1144bf5-followup-NON_APPLY/SOURCES.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-1144bf5-followup-NON_APPLY/TREE.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-1144bf5-followup-NON_APPLY/evidence/CONTROLS.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-1144bf5-followup-NON_APPLY/evidence/OWNER-SOURCE.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-1144bf5-followup-NON_APPLY/evidence/PG17-SYSTEM-ID.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-1144bf5-followup-NON_APPLY/evidence/SOURCES.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-1144bf5-followup-NON_APPLY/evidence/TOOLS.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-1144bf5-followup-NON_APPLY/evidence/WORKER.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-31bcd7d-diff-NON_APPLY/CHANGED_FILES.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-31bcd7d-diff-NON_APPLY/DIFF.patch` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-31bcd7d-diff-NON_APPLY/DIFF_STAT.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-31bcd7d-diff-NON_APPLY/IDENTITY.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-31bcd7d-diff-NON_APPLY/REVIEW-SHA256SUMS` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-829ae3f-SQL-inventory-NON_APPLY/BASE-SOURCE-PINS.tsv` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-829ae3f-SQL-inventory-NON_APPLY/BASE.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-829ae3f-SQL-inventory-NON_APPLY/BASELINE.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-829ae3f-SQL-inventory-NON_APPLY/CHANGED_FILES.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-829ae3f-SQL-inventory-NON_APPLY/CONTROLS.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-829ae3f-SQL-inventory-NON_APPLY/DIFF.patch` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-829ae3f-SQL-inventory-NON_APPLY/HEAD.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-829ae3f-SQL-inventory-NON_APPLY/REPLAY.NON_APPLY.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-829ae3f-SQL-inventory-NON_APPLY/SHA256SUMS` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-829ae3f-SQL-inventory-NON_APPLY/SOURCES.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-829ae3f-SQL-inventory-NON_APPLY/SOURCES.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-829ae3f-SQL-inventory-NON_APPLY/STAGE09-EVIDENCE.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-829ae3f-SQL-inventory-NON_APPLY/TREE.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-829ae3f-SQL-inventory-NON_APPLY/X-CLAIM-ACK-RECOVERY.NON_APPLY.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-829ae3f-SQL-inventory-NON_APPLY/X-ISSUANCE-RECOVERY.NON_APPLY.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-829ae3f-SQL-inventory-NON_APPLY/X-STAGE09-CLAIM-XID.NON_APPLY.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-829ae3f-SQL-inventory-NON_APPLY/X-STAGE09-READER-TRANSPORT.NON_APPLY.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-829ae3f-SQL-inventory-NON_APPLY/evidence/CLAIM-CHECK.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-829ae3f-SQL-inventory-NON_APPLY/evidence/CLAIM-TESTS.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-829ae3f-SQL-inventory-NON_APPLY/evidence/DENO-VERSION.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-829ae3f-SQL-inventory-NON_APPLY/evidence/ISSUANCE-RAW-PINS.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-829ae3f-SQL-inventory-NON_APPLY/evidence/ISSUANCE-SQL-CHECKS.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-829ae3f-SQL-inventory-NON_APPLY/evidence/ISSUANCE-SQL-CONTROLS.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-829ae3f-SQL-inventory-NON_APPLY/evidence/ISSUANCE-WORKER-TESTS.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-829ae3f-SQL-inventory-NON_APPLY/evidence/STAGE09-CLAIM-XID-TESTS.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-829ae3f-SQL-inventory-NON_APPLY/evidence/STAGE09-PROVENANCE.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-829ae3f-SQL-inventory-NON_APPLY/evidence/STAGE09-TRANSPORT-TESTS.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-829ae3f-SQL-inventory-NON_APPLY/sql/x-issuance-recovery/01-g5-forward.NON_APPLY.sql` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-829ae3f-SQL-inventory-NON_APPLY/sql/x-issuance-recovery/01-g5-rollback.NON_APPLY.sql` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-829ae3f-SQL-inventory-NON_APPLY/sql/x-issuance-recovery/02-g3-forward.NON_APPLY.sql` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-829ae3f-SQL-inventory-NON_APPLY/sql/x-issuance-recovery/02-g3-rollback.NON_APPLY.sql` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-829ae3f-SQL-inventory-NON_APPLY/sql/x-issuance-recovery/MANIFEST.NON_APPLY.json` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-829ae3f-SQL-inventory-NON_APPLY/sql/x-issuance-recovery/SOURCE-PINS.NON_APPLY.json` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-829ae3f-SQL-inventory-NON_APPLY/sql/x-issuance-recovery/restore_sources.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-829ae3f-SQL-inventory-NON_APPLY/sql/x-issuance-recovery/verify.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-829ae3f-SQL-inventory-NON_APPLY/sql/x-issuance-recovery/verify_inputs_test.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-e7f7c10-p2-NON_APPLY/BASE.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-e7f7c10-p2-NON_APPLY/CHANGED_FILES.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-e7f7c10-p2-NON_APPLY/DIFF.patch` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-e7f7c10-p2-NON_APPLY/DIFF_STAT.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-e7f7c10-p2-NON_APPLY/REPLAY.NON_APPLY.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-e7f7c10-p2-NON_APPLY/SHA256SUMS` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-e7f7c10-p2-NON_APPLY/SOURCE-FILES.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-e7f7c10-p2-NON_APPLY/TREE.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-e7f7c10-p2-NON_APPLY/evidence/RAW-RESTORE.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-e7f7c10-p2-NON_APPLY/evidence/SOURCE-REFUSALS.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-e7f7c10-p2-NON_APPLY/evidence/WORKER.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-e7f7c10-p2-NON_APPLY/raw-sources/34-02-g3-claim-gate.RAW.sql` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-e7f7c10-p2-NON_APPLY/raw-sources/c433_link.sql` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-e7f7c10-p2-NON_APPLY/raw-sources/capacity.sql` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-e7f7c10-p2-NON_APPLY/raw-sources/dccb-13-g3-invoker.RAW.sql` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-e7f7c10-p2-NON_APPLY/raw-sources/g3_claim.sql` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-e7f7c10-p2-NON_APPLY/raw-sources/g3_week.sql` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-f4da0cc-SQL-evidence-NON_APPLY/BYTE-COMPARISON.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-f4da0cc-SQL-evidence-NON_APPLY/LOCAL-CONTROLS.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-f4da0cc-SQL-evidence-NON_APPLY/README.NON_APPLY.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-f4da0cc-SQL-evidence-NON_APPLY/SHA256SUMS` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-f4da0cc-SQL-evidence-NON_APPLY/SQL-EVIDENCE.tsv` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-f4da0cc-SQL-evidence-NON_APPLY/candidate/sql/x-issuance-recovery/verify.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-f4da0cc-SQL-evidence-NON_APPLY/candidate/sql/x-issuance-recovery/verify_inputs_test.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-f4da0cc-sql-anchor-NON_APPLY/CHANGED_FILES.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-f4da0cc-sql-anchor-NON_APPLY/DIFF.patch` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-f4da0cc-sql-anchor-NON_APPLY/REPLAY.NON_APPLY.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-f4da0cc-sql-anchor-NON_APPLY/SHA256SUMS` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-f4da0cc-sql-anchor-NON_APPLY/SOURCE-ANCHOR.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-f4da0cc-sql-anchor-NON_APPLY/SOURCES.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/postona-x-issuance-recovery-f4da0cc-sql-anchor-NON_APPLY/TREE.txt` | H2 db1475d4 |
| `docs/postona/dec-candidates/preserved/postona-07-98b-baseline-gate-NON_APPLY.vJCXuXJT/ARCHIVED.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/preserved/postona-07-98b-baseline-gate-NON_APPLY.vJCXuXJT/TEST.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/preserved/postona-07-98b-baseline-gate-NON_APPLY.vJCXuXJT/check.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/preserved/postona-07-98b-baseline-gate-NON_APPLY.vJCXuXJT/test_check.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/preserved/postona-84bff64-owner-boundary-NON_APPLY.r981z5IY/AUDIT.json` | H2 db1475d4 |
| `docs/postona/dec-candidates/preserved/postona-84bff64-owner-boundary-NON_APPLY.r981z5IY/OWNER-HANDOFF.NON_APPLY.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/preserved/postona-84bff64-owner-boundary-NON_APPLY.r981z5IY/SHA256SUMS` | H2 db1475d4 |
| `docs/postona/dec-candidates/preserved/postona-84bff64-owner-boundary-NON_APPLY.r981z5IY/inspect_handoff.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/preserved/postona-B-07-98b-catalog-NON_APPLY.1gng3VRx/README.NON_APPLY.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/preserved/postona-B-07-98b-catalog-NON_APPLY.1gng3VRx/SHA256SUMS` | H2 db1475d4 |
| `docs/postona/dec-candidates/preserved/postona-B-07-98b-catalog-NON_APPLY.1gng3VRx/SOURCE-AUDIT.jsonl` | H2 db1475d4 |
| `docs/postona/dec-candidates/preserved/postona-B-07-98b-catalog-NON_APPLY.1gng3VRx/TEST.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/preserved/postona-B-07-98b-catalog-NON_APPLY.1gng3VRx/check_catalog.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/preserved/postona-B-07-98b-catalog-NON_APPLY.1gng3VRx/fixtures/BASELINE.SHA256` | H2 db1475d4 |
| `docs/postona/dec-candidates/preserved/postona-B-07-98b-catalog-NON_APPLY.1gng3VRx/fixtures/after.json` | H2 db1475d4 |
| `docs/postona/dec-candidates/preserved/postona-B-07-98b-catalog-NON_APPLY.1gng3VRx/fixtures/baseline.json` | H2 db1475d4 |
| `docs/postona/dec-candidates/preserved/postona-B-07-98b-catalog-NON_APPLY.1gng3VRx/fixtures/before.json` | H2 db1475d4 |
| `docs/postona/dec-candidates/preserved/postona-B-07-98b-catalog-NON_APPLY.1gng3VRx/source_audit.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/preserved/postona-B-07-98b-catalog-NON_APPLY.1gng3VRx/test_catalog.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/preserved/postona-B-g5-owner-prefix-NON_APPLY.ho1ySfBi/FIRST.json` | H2 db1475d4 |
| `docs/postona/dec-candidates/preserved/postona-B-g5-owner-prefix-NON_APPLY.ho1ySfBi/PRECHECK.json` | H2 db1475d4 |
| `docs/postona/dec-candidates/preserved/postona-B-g5-owner-prefix-NON_APPLY.ho1ySfBi/README.NON_APPLY.md` | H2 db1475d4 |
| `docs/postona/dec-candidates/preserved/postona-B-g5-owner-prefix-NON_APPLY.ho1ySfBi/SHA256SUMS` | H2 db1475d4 |
| `docs/postona/dec-candidates/preserved/postona-B-g5-owner-prefix-NON_APPLY.ho1ySfBi/TEST.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/preserved/postona-B-g5-owner-prefix-NON_APPLY.ho1ySfBi/check_before_catalog.sh` | H2 db1475d4 |
| `docs/postona/dec-candidates/preserved/postona-B-g5-owner-prefix-NON_APPLY.ho1ySfBi/preflight.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/preserved/postona-B-g5-owner-prefix-NON_APPLY.ho1ySfBi/test_preflight.py` | H2 db1475d4 |
| `docs/postona/dec-candidates/preserved/postona-B-initial-install-NON_APPLY.IGEMWeTg/dccb-projection/checks/x-atomic-issue/atomic-final/sql/12-g5-orchestrate.NON_APPLY.sql` | H2 db1475d4 |
| `docs/postona/dec-candidates/preserved/postona-forward12-readback-NON_APPLY.A8RB2kTb/TREE.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/preserved/postona-stage12-raw-recovery.vS6lhUbc/RECOVERY.log` | H2 db1475d4 |
| `docs/postona/dec-candidates/preserved/postona-stage12-raw-recovery.vS6lhUbc/SHA256SUMS` | H2 db1475d4 |
| `docs/postona/dec-candidates/preserved/postona-stage12-raw-recovery.vS6lhUbc/exact_git_recovery.py` | H2 db1475d4 |
| `docs/postona/dec-ui/INVENTORY.md` | H5 959cd782 |
| `docs/postona/dec-ui/NOT-APPLIED.md` | H5 959cd782 |
| `docs/postona/dec-ui/PROVENANCE.md` | H5 959cd782 |
| `docs/postona/dec-ui/SCREENS.md` | H5 959cd782 |
| `docs/postona/dec-ui/TEST-RESULTS.md` | H5 959cd782 |
| `supabase/candidates/postona_ai_autopilot_offline/ai-prepared-attempt.NON_APPLY.ts` | H2 db1475d4 |
| `supabase/candidates/postona_ai_autopilot_offline/auto-off-writer.NON_APPLY.ts` | H2 db1475d4 |
| `supabase/candidates/postona_ai_autopilot_offline/automation.ts` | H2 db1475d4 |
| `supabase/candidates/postona_ai_autopilot_offline/g3-ai-save.NON_APPLY.ts` | H2 db1475d4 |
| `supabase/candidates/postona_ai_autopilot_offline/g4-ai-verdict.NON_APPLY.ts` | H2 db1475d4 |
| `supabase/candidates/postona_ai_autopilot_offline/g5-ai-start.NON_APPLY.ts` | H2 db1475d4 |
| `supabase/candidates/postona_ai_g5_consent/owner-consent.NON_APPLY.ts` | H2 db1475d4 |
| `supabase/candidates/postona_ai_personal_save/daily-slot.NON_APPLY.ts` | H2 db1475d4 |
| `supabase/candidates/postona_ai_personal_save/durable-consent-worker.NON_APPLY.ts` | H2 db1475d4 |
| `supabase/candidates/postona_ai_personal_save/durable-save-intent.NON_APPLY.ts` | H2 db1475d4 |
| `supabase/candidates/postona_ai_personal_save/independent-receipt-read.NON_APPLY.ts` | H2 db1475d4 |
| `supabase/candidates/postona_ai_personal_save/personal-ai-disclosure.NON_APPLY.ts` | H2 db1475d4 |
| `supabase/candidates/postona_ai_personal_save/personal-daily-a09-issuance-recovery.NON_APPLY.ts` | H2 db1475d4 |
| `supabase/candidates/postona_ai_personal_save/personal-daily-a09-issuance-recovery_test.ts` | H2 db1475d4 |
| `supabase/candidates/postona_ai_personal_save/personal-daily-a09-libpq.NON_APPLY.ts` | H2 db1475d4 |
| `supabase/candidates/postona_ai_personal_save/personal-daily-a09-rr-snapshot.NON_APPLY_test.ts` | H2 db1475d4 |
| `supabase/candidates/postona_ai_personal_save/personal-daily-a09-stage09-claim-xid.NON_APPLY.ts` | H2 db1475d4 |
| `supabase/candidates/postona_ai_personal_save/personal-daily-a09-stage09-claim-xid_test.ts` | H2 db1475d4 |
| `supabase/candidates/postona_ai_personal_save/personal-daily-a09-stage09-read.NON_APPLY.ts` | H2 db1475d4 |
| `supabase/candidates/postona_ai_personal_save/personal-daily-a09-stage09-read_test.ts` | H2 db1475d4 |
| `supabase/candidates/postona_ai_personal_save/personal-daily-a09-stage13-claim-capture.NON_APPLY.ts` | H2 db1475d4 |
| `supabase/candidates/postona_ai_personal_save/personal-daily-a09-stage13-claim-capture_test.ts` | H2 db1475d4 |
| `supabase/candidates/postona_ai_personal_save/personal-daily-a09-start-timeout-second-call.NON_APPLY_test.ts` | H2 db1475d4 |
| `supabase/candidates/postona_ai_personal_save/personal-daily-a09-worker.NON_APPLY.ts` | H2 db1475d4 |
| `supabase/candidates/postona_ai_personal_save/personal-daily-a09-x-claim-recovery_test.ts` | H2 db1475d4 |
| `supabase/candidates/postona_ai_personal_save/personal-daily-pg17-mock-start.NON_APPLY.ts` | H2 db1475d4 |
| `supabase/candidates/postona_ai_personal_save/personal-daily-receipt.NON_APPLY.ts` | H2 db1475d4 |
| `supabase/candidates/postona_ai_personal_save/personal-daily-x-quota.NON_APPLY.ts` | H2 db1475d4 |
| `supabase/candidates/postona_ai_personal_save/personal-posting-consent.NON_APPLY.ts` | H2 db1475d4 |
| `supabase/candidates/postona_ai_personal_save/personal-save.NON_APPLY.ts` | H2 db1475d4 |
| `supabase/functions/_shared/brand/brand_post_generator.ts` | H2 db1475d4 + H1 integration fix |
| `supabase/functions/_shared/postona_reservations/credential_generation_derivation.ts` | H2 db1475d4 |
| `supabase/functions/_shared/postona_reservations/credential_generation_derivation_test.ts` | H1 handoff tests (H2 integration) |
| `supabase/functions/_shared/postona_reservations/x_bound_delivery.ts` | H2 db1475d4 + H1 integration fix |
| `supabase/functions/_shared/postona_reservations/x_bound_delivery_test.ts` | H1 handoff tests (H2 integration) |
| `supabase/functions/_shared/postona_reservations/x_credential_generation.ts` | H2 db1475d4 |
