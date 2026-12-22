# PR系統間の変更パス重複（衝突予測）

基準 origin/main: `6ddb725c47fda021e2648b265d787a9dcd24eeae`。HEADは固定。H1のmerge順（#703 → #696 → #697 → #709 → #704）。

各PRは自身とmainのmerge-baseから `git diff --name-only` / `git diff --numstat` で集計。renameは元パス・先パスの双方を含めるため `--no-renames` でも照合。行数は追加・削除の各行数（バイナリは `-/-`）、最終状態が削除の場合も考慮。対象全パスを含む。

| 系統 | merge-base | 変更ファイル数 | main側変更と重複 |
|---|---|---:|---:|
| #703 | `0c42933ca5030ab31a56267529430d0473d9b155` | 934 | 0 |
| #696 | `0c42933ca5030ab31a56267529430d0473d9b155` | 88 | 0 |
| #697 | `0c42933ca5030ab31a56267529430d0473d9b155` | 940 | 0 |
| #709 | `9fef46590917be9ff9083811c9ab186d8083683f` | 328 | 0 |
| #704 | `4bdc4e61c8ed22e9039931a4fb7d3653829a5a5c` | 281 | 0 |

**2系統以上の重複 927 パス**（最終blob・mode同一 876、異なる 51）。同一は共通祖先の変更を含むため競合とは限らない。異なる場合もGitの行単位mergeで解消できる場合がある。実際のmergeはH1担当。

## 最終状態が異なるパス（優先照合）

| ファイル | 系統別の追加/削除行 |
|---|---|
| `apps/social-mobile/src/app/(tabs)/index.tsx` | #703 +89/-12, #697 +64/-11 |
| `apps/social-mobile/src/app/(tabs)/schedule.tsx` | #703 +397/-67, #697 +397/-67, #704 +269/-62 |
| `apps/social-mobile/src/app/accounts/[id].tsx` | #703 +59/-2, #697 +45/-2, #709 +3/-1 |
| `apps/social-mobile/src/app/accounts/index.tsx` | #703 +54/-9, #697 +37/-8, #709 +6/-0 |
| `apps/social-mobile/src/app/manual-publish.tsx` | #703 +727/-0, #697 +711/-0 |
| `apps/social-mobile/src/features/reservations/x-write-view.ts` | #703 +110/-0, #697 +106/-0 |
| `apps/social-mobile/src/features/schedule/schedule-composer.tsx` | #703 +219/-12, #697 +219/-12, #704 +3/-1 |
| `apps/social-mobile/src/features/schedule/server-reservation-card.tsx` | #703 +88/-0, #697 +88/-0, #704 +76/-0 |
| `apps/social-mobile/src/features/schedule/time-edit.ts` | #703 +51/-0, #697 +51/-0, #704 +39/-0 |
| `apps/social-mobile/src/features/threads-connect/threads-connect-card.tsx` | #703 +58/-0, #697 +58/-0, #709 +52/-0 |
| `apps/social-mobile/src/features/threads-connect/threads-connect-runtime.ts` | #703 +79/-0, #697 +79/-0, #709 +77/-0 |
| `apps/social-mobile/src/features/threads-disconnect/threads-disconnect-runtime.ts` | #703 +29/-0, #697 +29/-0, #709 +27/-0 |
| `apps/social-mobile/src/features/threads-publish/threads-publish-card.tsx` | #703 +140/-0, #697 +140/-0, #709 +108/-0 |
| `apps/social-mobile/src/features/threads-publish/use-threads-manual-publish.ts` | #703 +180/-0, #697 +180/-0, #709 +157/-0 |
| `apps/social-mobile/tests/home-reservations.test.mjs` | #703 +453/-0, #697 +430/-0 |
| `apps/social-mobile/tests/manual-publish-guard.test.mjs` | #703 +261/-0, #697 +259/-0 |
| `apps/social-mobile/tests/manual-publish-screen.test.mjs` | #703 +3284/-0, #697 +3269/-0 |
| `apps/social-mobile/tests/schedule-screen-wiring.test.mjs` | #703 +508/-3, #697 +508/-3, #704 +491/-3 |
| `apps/social-mobile/tests/threads-connect-product-flow.e2e.mjs` | #703 +567/-0, #697 +567/-0, #709 +1963/-0 |
| `apps/social-mobile/tests/threads-connect.test.mjs` | #703 +412/-0, #697 +412/-0, #709 +371/-0 |
| `apps/social-mobile/tests/threads-manual-publish.test.mjs` | #703 +524/-0, #697 +524/-0, #709 +307/-0 |
| `apps/social-mobile/tests/x-connection-surfaces.test.mjs` | #703 +142/-0, #697 +140/-0 |
| `apps/social-mobile/tests/x-reservation-composer.test.mjs` | #703 +1228/-0, #697 +1224/-0 |
| `docs/postona/g3-approval-notification-contract-20261105.md` | #703 +125/-0, #697 +125/-0, #704 +158/-0 |
| `docs/postona/threads-meta-callback-edge-candidate-20261019.md` | #703 +104/-0, #697 +104/-0, #709 +105/-0 |
| `supabase/candidates/postona_g4_threads_personal_auth/composition.ts` | #703 +116/-0, #697 +116/-0, #709 +117/-0 |
| `supabase/candidates/postona_g4_threads_personal_auth/owner_bridge.ts` | #703 +193/-0, #697 +193/-0, #709 +267/-0 |
| `supabase/candidates/postona_g4_threads_personal_auth/owner_bridge_test.ts` | #703 +52/-0, #697 +52/-0, #709 +59/-0 |
| `supabase/candidates/postona_reservations_rollout/MANIFEST.tsv` | #703 +37/-0, #697 +37/-0, #704 +37/-0 |
| `supabase/candidates/postona_reservations_rollout/README.md` | #703 +343/-0, #697 +343/-0, #704 +362/-0 |
| `supabase/candidates/postona_reservations_rollout/local_stack/local_test.ts` | #703 +1111/-0, #697 +1111/-0, #704 +1568/-0 |
| `supabase/candidates/postona_reservations_rollout/local_stack/postona-x-reservation-worker-e2etest/index.ts` | #703 +62/-0, #697 +62/-0, #704 +28/-0 |
| `supabase/candidates/postona_reservations_rollout/local_stack/run.sh` | #703 +371/-0, #697 +371/-0, #704 +420/-0 |
| `supabase/candidates/postona_reservations_rollout/rollout.sh` | #703 +188/-0, #697 +188/-0, #704 +188/-0 |
| `supabase/candidates/postona_reservations_rollout/rollout_test_run.sh` | #703 +370/-0, #697 +370/-0, #704 +370/-0 |
| `supabase/candidates/postona_x_reservations/018_postona_x_resv_approvals.sql` | #703 +486/-0, #697 +486/-0, #704 +577/-0 |
| `supabase/candidates/postona_x_reservations/018_postona_x_resv_approvals_rollback.sql` | #703 +64/-0, #697 +64/-0, #704 +69/-0 |
| `supabase/candidates/postona_x_reservations/g4_verdict/approvals.sql` | #703 +225/-0, #697 +225/-0, #704 +386/-0 |
| `supabase/candidates/postona_x_reservations/g4_verdict_run.sh` | #703 +393/-0, #697 +393/-0, #704 +511/-0 |
| `supabase/functions/_shared/postona_approvals/api.ts` | #703 +229/-0, #697 +229/-0, #704 +279/-0 |
| `supabase/functions/_shared/postona_approvals/api_test.ts` | #703 +141/-0, #697 +141/-0, #704 +234/-0 |
| `supabase/functions/_shared/postona_approvals/postgres_db.ts` | #703 +87/-0, #697 +87/-0, #704 +87/-0 |
| `supabase/functions/_shared/postona_reservations/threads_dispatch.ts` | #703 +299/-0, #697 +299/-0, #704 +301/-0 |
| `supabase/functions/_shared/social/threads_manual_publish.ts` | #703 +425/-0, #697 +425/-0, #709 +454/-0 |
| `supabase/functions/_shared/social/threads_manual_publish_test.ts` | #703 +456/-0, #697 +456/-0, #709 +534/-0 |
| `supabase/functions/_shared/social/threads_meta_callback.ts` | #703 +235/-0, #697 +235/-0, #709 +286/-0 |
| `supabase/functions/_shared/social/threads_meta_callback_test.ts` | #703 +224/-0, #697 +224/-0, #709 +380/-0 |
| `supabase/functions/threads-meta-callbacks/http_test.ts` | #703 +130/-0, #697 +130/-0, #709 +131/-0 |
| `supabase/tests/postona_g4_threads_app_flow_edge.ts` | #703 +155/-0, #697 +155/-0, #709 +161/-0 |
| `supabase/tests/postona_g4_threads_person_session_run.sh` | #703 +551/-0, #697 +551/-0, #709 +946/-0 |
| `supabase/tests/postona_personal_workspace_local_run.sh` | #703 +182/-0, #696 +215/-0, #697 +182/-0 |

## 最終状態が同一のパス

| ファイル | 系統別の追加/削除行 |
|---|---|
| `apps/social-mobile/app.json` | #703 +11/-1, #697 +11/-1 |
| `apps/social-mobile/package-lock.json` | #703 +35/-0, #697 +35/-0 |
| `apps/social-mobile/package.json` | #703 +3/-0, #697 +3/-0 |
| `apps/social-mobile/plugins/with-ios27-scene.plugin.js` | #703 +135/-0, #697 +135/-0 |
| `apps/social-mobile/src/app/(tabs)/_layout.tsx` | #703 +2/-1, #697 +2/-1 |
| `apps/social-mobile/src/app/(tabs)/settings.tsx` | #703 +1/-1, #697 +1/-1 |
| `apps/social-mobile/src/app/_layout.tsx` | #703 +4/-2, #697 +4/-2 |
| `apps/social-mobile/src/app/approvals/index.tsx` | #703 +106/-0, #697 +106/-0 |
| `apps/social-mobile/src/app/login-methods.tsx` | #703 +12/-1, #697 +12/-1 |
| `apps/social-mobile/src/app/media/index.tsx` | #703 +105/-4, #697 +105/-4 |
| `apps/social-mobile/src/app/notifications/index.tsx` | #703 +57/-0, #697 +57/-0 |
| `apps/social-mobile/src/app/reservations/index.tsx` | #703 +417/-0, #697 +417/-0 |
| `apps/social-mobile/src/components/auth-screen.tsx` | #703 +4/-4, #697 +4/-4 |
| `apps/social-mobile/src/data/post-assist-client.ts` | #703 +127/-0, #697 +127/-0 |
| `apps/social-mobile/src/data/supabase-repository.ts` | #703 +29/-4, #697 +29/-4 |
| `apps/social-mobile/src/domain/onboarding.ts` | #703 +11/-0, #697 +11/-0 |
| `apps/social-mobile/src/domain/personal-workspace.ts` | #703 +134/-0, #697 +134/-0 |
| `apps/social-mobile/src/domain/reservation-flow.ts` | #703 +231/-0, #697 +231/-0, #704 +231/-0 |
| `apps/social-mobile/src/domain/threads-connect.ts` | #703 +244/-0, #697 +244/-0, #709 +244/-0 |
| `apps/social-mobile/src/domain/threads-disconnect.ts` | #703 +156/-0, #697 +156/-0, #709 +156/-0 |
| `apps/social-mobile/src/domain/threads-manual-publish.ts` | #703 +295/-0, #697 +295/-0, #709 +295/-0 |
| `apps/social-mobile/src/features/approvals/approval-client.ts` | #703 +146/-0, #697 +146/-0 |
| `apps/social-mobile/src/features/approvals/approval-gate.ts` | #703 +10/-0, #697 +10/-0 |
| `apps/social-mobile/src/features/approvals/approval-view.ts` | #703 +147/-0, #697 +147/-0 |
| `apps/social-mobile/src/features/approvals/ended-history.tsx` | #703 +52/-0, #697 +52/-0 |
| `apps/social-mobile/src/features/approvals/notification-pages.ts` | #703 +94/-0, #697 +94/-0 |
| `apps/social-mobile/src/features/approvals/use-approval-env.ts` | #703 +75/-0, #697 +75/-0 |
| `apps/social-mobile/src/features/approvals/use-approval-notifications.ts` | #703 +170/-0, #697 +170/-0 |
| `apps/social-mobile/src/features/approvals/use-approvals.ts` | #703 +194/-0, #697 +194/-0 |
| `apps/social-mobile/src/features/approvals/use-ended-history.ts` | #703 +129/-0, #697 +129/-0 |
| `apps/social-mobile/src/features/manual-publish/manual-post-preview.tsx` | #703 +42/-0, #697 +42/-0 |
| `apps/social-mobile/src/features/manual-publish/manual-publish-draft-store.ts` | #703 +175/-0, #697 +175/-0 |
| `apps/social-mobile/src/features/manual-publish/manual-publish-flow.ts` | #703 +478/-0, #697 +478/-0 |
| `apps/social-mobile/src/features/manual-publish/manual-publish-hash.ts` | #703 +72/-0, #697 +72/-0 |
| `apps/social-mobile/src/features/manual-publish/manual-publish-model.ts` | #703 +599/-0, #697 +599/-0 |
| `apps/social-mobile/src/features/manual-publish/manual-publish-port.ts` | #703 +102/-0, #697 +102/-0 |
| `apps/social-mobile/src/features/manual-publish/manual-publish-storage.ts` | #703 +14/-0, #697 +14/-0 |
| `apps/social-mobile/src/features/manual-publish/manual-publish-store.ts` | #703 +121/-0, #697 +121/-0 |
| `apps/social-mobile/src/features/manual-publish/single-post-contract.ts` | #703 +104/-0, #697 +104/-0 |
| `apps/social-mobile/src/features/manual-publish/single-post-port.ts` | #703 +80/-0, #697 +80/-0 |
| `apps/social-mobile/src/features/media-box/media-box-client.ts` | #703 +163/-0, #697 +163/-0 |
| `apps/social-mobile/src/features/media-box/media-box-gate.ts` | #703 +5/-0, #697 +5/-0 |
| `apps/social-mobile/src/features/media-box/media-box-view.ts` | #703 +100/-0, #697 +100/-0 |
| `apps/social-mobile/src/features/media-box/pick-media.ts` | #703 +41/-0, #697 +41/-0 |
| `apps/social-mobile/src/features/media-box/use-media-box.ts` | #703 +211/-0, #697 +211/-0 |
| `apps/social-mobile/src/features/onboarding/onboarding-gate.tsx` | #703 +21/-4, #697 +21/-4 |
| `apps/social-mobile/src/features/personal-workspace/personal-workspace-provider.tsx` | #703 +139/-0, #697 +139/-0 |
| `apps/social-mobile/src/features/reservations/home-reservations.ts` | #703 +64/-0, #697 +64/-0 |
| `apps/social-mobile/src/features/reservations/live-reservation-ports.ts` | #703 +17/-0, #697 +17/-0 |
| `apps/social-mobile/src/features/reservations/reservation-ports.ts` | #703 +76/-0, #697 +76/-0 |
| `apps/social-mobile/src/features/reservations/reservation-view.ts` | #703 +169/-0, #697 +169/-0 |
| `apps/social-mobile/src/features/reservations/use-home-reservations.ts` | #703 +55/-0, #697 +55/-0 |
| `apps/social-mobile/src/features/reservations/use-refocus-count.ts` | #703 +13/-0, #697 +13/-0 |
| `apps/social-mobile/src/features/reservations/use-reservation-ports.ts` | #703 +30/-0, #697 +30/-0 |
| `apps/social-mobile/src/features/reservations/use-x-write-guard.ts` | #703 +52/-0, #697 +52/-0 |
| `apps/social-mobile/src/features/reservations/x-reconnect-signal.ts` | #703 +84/-0, #697 +84/-0 |
| `apps/social-mobile/src/features/reservations/x-row-generation.ts` | #703 +35/-0, #697 +35/-0 |
| `apps/social-mobile/src/features/schedule/confirmation-state.ts` | #703 +87/-0, #697 +87/-0, #704 +87/-0 |
| `apps/social-mobile/src/features/schedule/live-reservation-store.ts` | #703 +41/-0, #697 +41/-0, #704 +41/-0 |
| `apps/social-mobile/src/features/schedule/post-assist.ts` | #703 +162/-0, #697 +162/-0 |
| `apps/social-mobile/src/features/schedule/preview-card.tsx` | #703 +118/-0, #697 +118/-0, #704 +118/-0 |
| `apps/social-mobile/src/features/schedule/remote-reservation-store.ts` | #703 +228/-0, #697 +228/-0, #704 +228/-0 |
| `apps/social-mobile/src/features/schedule/remote-threads-reservation-store.ts` | #703 +129/-0, #697 +129/-0, #704 +129/-0 |
| `apps/social-mobile/src/features/schedule/reservation-error-actions.ts` | #703 +70/-0, #697 +70/-0, #704 +70/-0 |
| `apps/social-mobile/src/features/schedule/reservation-store.ts` | #703 +49/-0, #697 +49/-0, #704 +49/-0 |
| `apps/social-mobile/src/features/schedule/schedule-labels.ts` | #703 +11/-0, #697 +11/-0, #704 +11/-0 |
| `apps/social-mobile/src/features/schedule/server-reservations-state.ts` | #703 +96/-0, #697 +96/-0, #704 +96/-0 |
| `apps/social-mobile/src/features/schedule/sha256.ts` | #703 +5/-0, #697 +5/-0, #704 +5/-0 |
| `apps/social-mobile/src/features/schedule/use-post-assist-env.ts` | #703 +31/-0, #697 +31/-0 |
| `apps/social-mobile/src/features/service-enrollment/service-enrollment-gate.tsx` | #703 +75/-3, #697 +75/-3 |
| `apps/social-mobile/src/features/service-enrollment/service-lifecycle.ts` | #703 +27/-0, #697 +27/-0 |
| `apps/social-mobile/src/features/threads-connect/threads-connect-starter.ts` | #703 +113/-0, #697 +113/-0, #709 +113/-0 |
| `apps/social-mobile/src/features/threads-connect/use-threads-connect.ts` | #703 +63/-0, #697 +63/-0, #709 +63/-0 |
| `apps/social-mobile/src/features/threads-disconnect/threads-disconnect-card.tsx` | #703 +75/-0, #697 +75/-0, #709 +75/-0 |
| `apps/social-mobile/src/features/threads-disconnect/threads-disconnect-runner.ts` | #703 +45/-0, #697 +45/-0, #709 +45/-0 |
| `apps/social-mobile/src/features/threads-disconnect/use-threads-disconnect.ts` | #703 +73/-0, #697 +73/-0, #709 +73/-0 |
| `apps/social-mobile/src/features/threads-publish/threads-recovery-copy.ts` | #703 +19/-0, #697 +19/-0 |
| `apps/social-mobile/src/features/x-connect/use-x-connect.ts` | #703 +136/-6, #697 +136/-6, #709 +136/-6 |
| `apps/social-mobile/src/lib/x-oauth-onboarding.ts` | #703 +42/-4, #697 +42/-4, #709 +42/-4 |
| `apps/social-mobile/src/providers/data-provider.tsx` | #703 +8/-6, #697 +8/-6 |
| `apps/social-mobile/tests/approvals-harness.mjs` | #703 +96/-0, #697 +96/-0 |
| `apps/social-mobile/tests/approvals.test.mjs` | #703 +827/-0, #697 +827/-0 |
| `apps/social-mobile/tests/ended-history-harness.mjs` | #703 +56/-0, #697 +56/-0 |
| `apps/social-mobile/tests/ended-history.test.mjs` | #703 +149/-0, #697 +149/-0 |
| `apps/social-mobile/tests/ios27-scene-plugin.test.mjs` | #703 +385/-0, #697 +385/-0 |
| `apps/social-mobile/tests/local-stack/approvals.e2e.mjs` | #703 +649/-0, #697 +649/-0 |
| `apps/social-mobile/tests/local-stack/build-media-box.py` | #703 +38/-0, #697 +38/-0 |
| `apps/social-mobile/tests/local-stack/build-threads-native-rig.py` | #703 +63/-0, #697 +63/-0 |
| `apps/social-mobile/tests/local-stack/build-x-disconnected.py` | #703 +75/-0, #697 +75/-0 |
| `apps/social-mobile/tests/local-stack/make-media-fixtures.swift` | #703 +31/-0, #697 +31/-0 |
| `apps/social-mobile/tests/local-stack/media-box.e2e.mjs` | #703 +211/-0, #697 +211/-0 |
| `apps/social-mobile/tests/local-stack/run-media-box.sh` | #703 +23/-0, #697 +23/-0 |
| `apps/social-mobile/tests/local-stack/run-threads-g1-flow.sh` | #703 +20/-0, #697 +20/-0 |
| `apps/social-mobile/tests/local-stack/run-threads-native-rig.sh` | #703 +20/-0, #697 +20/-0 |
| `apps/social-mobile/tests/local-stack/run-x-disconnected.sh` | #703 +26/-0, #697 +26/-0 |
| `apps/social-mobile/tests/local-stack/threads-g1-recovery.scenario.mjs` | #703 +55/-0, #697 +55/-0 |
| `apps/social-mobile/tests/local-stack/threads-native-rig.scenario.mjs` | #703 +192/-0, #697 +192/-0 |
| `apps/social-mobile/tests/local-stack/x-disconnected-manage.tail.mjs` | #703 +413/-0, #697 +413/-0 |
| `apps/social-mobile/tests/local-stack/x-disconnected-tab.tail.mjs` | #703 +91/-0, #697 +91/-0 |
| `apps/social-mobile/tests/local-stack/x-disconnected-world.mjs` | #703 +112/-0, #697 +112/-0 |
| `apps/social-mobile/tests/manual-publish-adapter.test.mjs` | #703 +322/-0, #697 +322/-0 |
| `apps/social-mobile/tests/manual-publish-contract.test.mjs` | #703 +146/-0, #697 +146/-0 |
| `apps/social-mobile/tests/manual-publish-draft.test.mjs` | #703 +304/-0, #697 +304/-0 |
| `apps/social-mobile/tests/manual-publish-flow.test.mjs` | #703 +1071/-0, #697 +1071/-0 |
| `apps/social-mobile/tests/manual-publish-hash.test.mjs` | #703 +55/-0, #697 +55/-0 |
| `apps/social-mobile/tests/manual-publish-marks.test.mjs` | #703 +315/-0, #697 +315/-0 |
| `apps/social-mobile/tests/manual-publish-model.test.mjs` | #703 +482/-0, #697 +482/-0 |
| `apps/social-mobile/tests/manual-publish-restart.test.mjs` | #703 +573/-0, #697 +573/-0 |
| `apps/social-mobile/tests/media-box-harness.mjs` | #703 +71/-0, #697 +71/-0 |
| `apps/social-mobile/tests/media-box.test.mjs` | #703 +394/-0, #697 +394/-0 |
| `apps/social-mobile/tests/notification-final-page.test.mjs` | #703 +335/-0, #697 +335/-0 |
| `apps/social-mobile/tests/notification-pages.test.mjs` | #703 +502/-0, #697 +502/-0 |
| `apps/social-mobile/tests/oauth-local-stack.e2e.mjs` | #703 +793/-0, #697 +793/-0, #709 +793/-0 |
| `apps/social-mobile/tests/onboarding-deletion-entry.test.mjs` | #703 +59/-4, #697 +59/-4 |
| `apps/social-mobile/tests/onboarding.test.mjs` | #703 +16/-1, #697 +16/-1 |
| `apps/social-mobile/tests/personal-workspace-first-run.test.mjs` | #703 +492/-0, #697 +492/-0 |
| `apps/social-mobile/tests/personal-workspace.test.mjs` | #703 +126/-0, #697 +126/-0 |
| `apps/social-mobile/tests/post-assist-client.test.mjs` | #703 +144/-0, #697 +144/-0 |
| `apps/social-mobile/tests/post-assist.test.mjs` | #703 +126/-0, #697 +126/-0 |
| `apps/social-mobile/tests/remote-reservation-store.test.mjs` | #703 +326/-0, #697 +326/-0, #704 +326/-0 |
| `apps/social-mobile/tests/remote-threads-reservation-store.test.mjs` | #703 +97/-0, #697 +97/-0, #704 +97/-0 |
| `apps/social-mobile/tests/reservation-confirmation.test.mjs` | #703 +318/-0, #697 +318/-0, #704 +318/-0 |
| `apps/social-mobile/tests/reservation-error-actions.test.mjs` | #703 +26/-0, #697 +26/-0, #704 +26/-0 |
| `apps/social-mobile/tests/reservation-flow.test.mjs` | #703 +221/-0, #697 +221/-0, #704 +221/-0 |
| `apps/social-mobile/tests/reservation-screens.test.mjs` | #703 +1230/-0, #697 +1230/-0 |
| `apps/social-mobile/tests/schedule-composer-assist.test.mjs` | #703 +614/-0, #697 +614/-0 |
| `apps/social-mobile/tests/schedule-planner.test.mjs` | #703 +10/-2, #697 +10/-2, #704 +10/-2 |
| `apps/social-mobile/tests/service-enrollment.test.mjs` | #703 +347/-2, #697 +347/-2 |
| `apps/social-mobile/tests/threads-connect-ios-return.test.mjs` | #703 +128/-0, #697 +128/-0, #709 +128/-0 |
| `apps/social-mobile/tests/threads-disconnect.test.mjs` | #703 +291/-0, #697 +291/-0, #709 +291/-0 |
| `apps/social-mobile/tests/threads-native-rig.test.mjs` | #703 +56/-0, #697 +56/-0 |
| `apps/social-mobile/tests/threads-refusal-body.test.mjs` | #703 +61/-0, #697 +61/-0 |
| `apps/social-mobile/tests/x-connect-auth-session.test.mjs` | #703 +24/-13, #697 +24/-13, #709 +24/-13 |
| `apps/social-mobile/tests/x-connect-disconnect-sdk-race.test.mjs` | #703 +146/-0, #697 +146/-0, #709 +146/-0 |
| `apps/social-mobile/tests/x-connect-disconnect.test.mjs` | #703 +130/-0, #697 +130/-0, #709 +130/-0 |
| `apps/social-mobile/tests/x-connect-failure.test.mjs` | #703 +35/-0, #697 +35/-0, #709 +35/-0 |
| `apps/social-mobile/tests/x-connect-owner-session.test.mjs` | #703 +244/-0, #697 +244/-0, #709 +244/-0 |
| `apps/social-mobile/tests/x-connect-product-flow.e2e.mjs` | #703 +338/-0, #697 +338/-0, #709 +338/-0 |
| `apps/social-mobile/tests/x-row-generation.test.mjs` | #703 +46/-0, #697 +46/-0 |
| `docs/ai-provider/F6_CROSS_APP_GATEWAY_OFFLINE_CONTRACT.md` | #703 +196/-0, #697 +196/-0 |
| `docs/ai-provider/F6_F5_ACCOUNT_DELETION_AI_CLEANUP_CONTRACT.md` | #703 +194/-0, #697 +194/-0 |
| `docs/ai-provider/F6_GATEWAY_GAP_FIXES.md` | #703 +83/-0, #697 +83/-0 |
| `docs/ai-provider/F6_GATEWAY_PROVIDER_LEDGER_CALLSTORE_CONFORMANCE.md` | #703 +138/-0, #697 +138/-0 |
| `docs/ai-provider/F6_H5_BRIDGE_BOUNDARY.md` | #703 +78/-0, #697 +78/-0 |
| `docs/ai-provider/F6_J1_R1A_A1_FIX.md` | #703 +100/-0, #697 +100/-0 |
| `docs/ai-provider/F6_J1_R1B_R1C_LEXER.md` | #703 +74/-0, #697 +74/-0 |
| `docs/ai-provider/F6_J1_R1_R2_FIX.md` | #703 +126/-0, #697 +126/-0 |
| `docs/ai-provider/F6_M1_ANTHROPIC_MULTIMODEL.md` | #703 +162/-0, #697 +162/-0 |
| `docs/ai-provider/F6_POSTONA_AI_LEDGER_QUOTA_IDEMPOTENCY_DESIGN.md` | #703 +266/-0, #697 +266/-0 |
| `docs/ai-provider/F6_POSTONA_CLAUDE_INTERFACE_PREFLIGHT.md` | #703 +180/-0, #697 +180/-0 |
| `docs/ai-provider/F6_POSTONA_CONSUMER_CALLS_PG_CANDIDATE.md` | #703 +150/-0, #697 +150/-0 |
| `docs/ai-provider/F6_POSTONA_LEDGER_USER_ERASURE_CANDIDATE.md` | #703 +227/-0, #697 +227/-0 |
| `docs/ai-provider/F6_POSTONA_OPENAI_CONSULT_OFFLINE_SEAM.md` | #703 +187/-0, #697 +187/-0 |
| `docs/ai-provider/F6_PR231_RAW_SCAN_FIX.md` | #703 +66/-0, #697 +66/-0 |
| `docs/ai-provider/F6_PR234_ESCAPED_KEYWORD_FIX.md` | #703 +73/-0, #697 +73/-0 |
| `docs/ai-provider/G6_20_OWNER_HELD_LEDGER.md` | #703 +56/-0, #697 +56/-0 |
| `docs/ai-provider/G6_20_POSTONA_POST_ASSIST.md` | #703 +62/-0, #697 +62/-0 |
| `docs/ai-provider/G6_21_POST_ASSIST_G5_MVP.md` | #703 +58/-0, #697 +58/-0 |
| `docs/ai-provider/G6_23_POST_ASSIST_EDGE_ENTRY.md` | #703 +77/-0, #697 +77/-0 |
| `docs/ai-provider/G6_25_POST_ASSIST_G5_48_INTEGRATION.md` | #703 +114/-0, #697 +114/-0 |
| `docs/ai-provider/G6_26_POST_ASSIST_LOCAL_EDGE_RUNTIME.md` | #703 +81/-0, #697 +81/-0 |
| `docs/ai-provider/G6_27_POST_ASSIST_PGRST202_G5_PIN.md` | #703 +97/-0, #697 +97/-0 |
| `docs/ai-provider/G6_AI_GATEWAY_RUNTIME_SOURCE.md` | #703 +124/-0, #697 +124/-0 |
| `docs/ai-provider/G6_APP_POLICY_AUTHORITY_PORT.md` | #703 +111/-0, #697 +111/-0 |
| `docs/ai-provider/G6_BUSY_ABA_OFFLINE.md` | #703 +85/-0, #697 +85/-0 |
| `docs/ai-provider/G6_EDGE_PLACEMENT_SECURITY_PREFLIGHT.md` | #703 +130/-0, #697 +130/-0 |
| `docs/ai-provider/G6_G5_VERDICT_COMPAT.md` | #703 +88/-0, #697 +88/-0 |
| `docs/ai-provider/G6_LOST_RESERVE_UNKNOWN.md` | #703 +88/-0, #697 +88/-0 |
| `docs/ai-provider/G6_OWNER_HELD_ISOLATION.md` | #703 +136/-0, #697 +136/-0 |
| `docs/ai-provider/G6_OWNER_HELD_RC_GUARD_SQL.md` | #703 +287/-0, #697 +287/-0 |
| `docs/ai-provider/G6_OWNER_HELD_RPC_CONTRACT.md` | #703 +139/-0, #697 +139/-0 |
| `docs/ai-provider/G6_POSTONA_CONSULT_GATEWAY_ADAPTER.md` | #703 +90/-0, #697 +90/-0 |
| `docs/ai-provider/G6_PRE_SEND_FENCE_REVIEW.md` | #703 +142/-0, #697 +142/-0 |
| `docs/ai-provider/G6_R1_R2_CORRECTIVE.md` | #703 +147/-0, #697 +147/-0 |
| `docs/ai-provider/G6_R1_V1_CONSUMER_CONTRACT.md` | #703 +79/-0, #697 +79/-0 |
| `docs/ai-provider/G6_R1_V1_FAILCLOSED_EXTENSION.md` | #703 +45/-0, #697 +45/-0 |
| `docs/ai-provider/G6_RESTART_RACE_RECOVERY.md` | #703 +150/-0, #697 +150/-0 |
| `docs/ai-provider/G6_UNKNOWN_RECOVERY.md` | #703 +81/-0, #697 +81/-0 |
| `docs/ai-provider/H5_M2_CONSUMER_BRIDGE.md` | #703 +56/-0, #697 +56/-0 |
| `docs/ai-provider/PROVIDER_CONTRACT.md` | #703 +9/-4, #697 +9/-4 |
| `docs/common-account/g5-02-05-personal-media-box-contract.md` | #703 +348/-0, #696 +348/-0, #697 +348/-0 |
| `docs/common-account/g5-02-08-workspace-ownership-lock-contract.md` | #703 +112/-0, #696 +112/-0, #697 +112/-0 |
| `docs/common-account/g5-42-postona-auth-migration-and-consumer-contract.md` | #703 +89/-0, #696 +89/-0, #697 +89/-0 |
| `docs/common-account/g5-43-postona-consumer-owner-acl-alignment.md` | #703 +72/-0, #696 +72/-0, #697 +72/-0 |
| `docs/common-account/g5-44-postona-consumer-auth-batch.md` | #703 +64/-0, #696 +64/-0, #697 +64/-0 |
| `docs/common-account/g5-46-postona-personal-mvp-auth.md` | #703 +115/-0, #696 +115/-0, #697 +115/-0 |
| `docs/common-account/g5-47-postona-mvp-r1-personal-token.md` | #703 +110/-0, #696 +110/-0, #697 +110/-0 |
| `docs/common-account/g5-48-postona-mvp-r1-authenticated-execute.md` | #703 +151/-0, #696 +151/-0, #697 +151/-0 |
| `docs/common-account/g5-50-postona-mvp-release-integration.md` | #703 +130/-0, #696 +130/-0, #697 +130/-0 |
| `docs/common-account/g5-51-personal-workspace-provisioning.md` | #703 +292/-0, #696 +292/-0, #697 +292/-0 |
| `docs/postona/g3-p7-session-revocation-20261020.md` | #703 +96/-0, #697 +96/-0, #704 +96/-0 |
| `docs/postona/g3-threads-cross-owner-offline-e2e-20261020.md` | #703 +88/-0, #697 +88/-0, #704 +88/-0 |
| `docs/postona/g3-threads-dispatch-prepublish-hook-20261020.md` | #703 +77/-0, #697 +77/-0, #704 +77/-0 |
| `docs/postona/g3-threads-g4-credential-sql-e2e-20261020.md` | #703 +92/-0, #697 +92/-0, #704 +92/-0 |
| `docs/postona/g3-threads-g5-real-sql-integration-20261020.md` | #703 +78/-0, #697 +78/-0, #704 +78/-0 |
| `docs/postona/g3-threads-http-receipt-contract-20261020.md` | #703 +113/-0, #697 +113/-0, #704 +113/-0 |
| `docs/postona/g3-threads-owner-epoch-aba-20261020.md` | #703 +93/-0, #697 +93/-0, #704 +93/-0 |
| `docs/postona/g3-threads-posting-reservation-gap-20261019.md` | #703 +102/-0, #697 +102/-0, #704 +102/-0 |
| `docs/postona/g3-threads-reservation-007-pg17-20261019.md` | #703 +80/-0, #697 +80/-0, #704 +80/-0 |
| `docs/postona/g3-threads-reservation-http-worker-offline-20261019.md` | #703 +112/-0, #697 +112/-0, #704 +112/-0 |
| `docs/postona/g3-threads-u8-publish-switch-failclosed-20261020.md` | #703 +86/-0, #697 +86/-0, #704 +86/-0 |
| `docs/postona/g4-publish-credential-verdict-for-g3-20261030.md` | #703 +124/-0, #697 +124/-0, #709 +124/-0 |
| `docs/postona/h1-oauth-f1-f2-fix-20261026.md` | #703 +64/-0, #697 +64/-0, #709 +64/-0 |
| `docs/postona/oauth-adoption-blockers-review-package-20261025.md` | #703 +85/-0, #697 +85/-0, #709 +85/-0 |
| `docs/postona/oauth-state-replay-stale-callback-old-lease-offline-qa-20261025.md` | #703 +64/-0, #697 +64/-0, #709 +64/-0 |
| `docs/postona/personal-workspace-oauth-callback-epoch-offline-qa-20261025.md` | #703 +77/-0, #697 +77/-0, #709 +77/-0 |
| `docs/postona/rc/g1-42-local-mvp-rc/MANIFEST.md` | #703 +62/-0, #697 +62/-0 |
| `docs/postona/rc/g1-43-media-box/MANIFEST.md` | #703 +44/-0, #697 +44/-0 |
| `docs/postona/rc/g1-44-approval-notification/MANIFEST.md` | #703 +52/-0, #697 +52/-0 |
| `docs/postona/reports/F3-postona-f3-m1-ui-receipt-atomic-credential-contract-offline-20261019.md` | #703 +69/-0, #697 +69/-0, #704 +69/-0 |
| `docs/postona/s1-f1-personal-workspace-oauth-contract-20261023.md` | #703 +143/-0, #697 +143/-0, #709 +143/-0 |
| `docs/postona/s1f1-callback-contract-boundary-offline-qa-20261025.md` | #703 +73/-0, #697 +73/-0, #709 +73/-0 |
| `docs/postona/threads-412-418-composition-qa-20261022.md` | #703 +108/-0, #697 +108/-0, #709 +108/-0 |
| `docs/postona/threads-auth-runtime-integration.md` | #703 +50/-0, #697 +50/-0, #709 +50/-0 |
| `docs/postona/threads-auth-x-oauth-integration-batch-20261025.md` | #703 +90/-0, #697 +90/-0, #709 +90/-0 |
| `docs/postona/threads-binding-attest-atomic-entry-20261021.md` | #703 +131/-0, #697 +131/-0, #709 +131/-0 |
| `docs/postona/threads-binding-epoch-acl-fix-20261020.md` | #703 +84/-0, #697 +84/-0, #709 +84/-0 |
| `docs/postona/threads-binding-epoch-sql-candidate-20261020.md` | #703 +118/-0, #697 +118/-0, #709 +118/-0 |
| `docs/postona/threads-cleanup-live-lease-fix-v1.md` | #703 +32/-0, #697 +32/-0, #709 +32/-0 |
| `docs/postona/threads-complete-vault-bypass-boundary-audit-20261023.md` | #703 +129/-0, #697 +129/-0, #709 +129/-0 |
| `docs/postona/threads-connect-fingerprint-f1-qa-20261023.md` | #703 +104/-0, #697 +104/-0, #709 +104/-0 |
| `docs/postona/threads-connect-g4-exit-g5pv-20261029.md` | #703 +117/-0, #697 +117/-0, #709 +117/-0 |
| `docs/postona/threads-connect-g4-owner-bridge-20261029.md` | #703 +80/-0, #697 +80/-0, #709 +80/-0 |
| `docs/postona/threads-connect-g4-personal-mvp-release-path-20261030.md` | #703 +140/-0, #697 +140/-0, #709 +140/-0 |
| `docs/postona/threads-connect-g4-product-wiring-20261029.md` | #703 +70/-0, #697 +70/-0, #709 +70/-0 |
| `docs/postona/threads-connect-product-flow-status-20261028.md` | #703 +48/-0, #697 +48/-0, #709 +48/-0 |
| `docs/postona/threads-connect-publish-integration-v1.md` | #703 +106/-0, #697 +106/-0, #709 +106/-0 |
| `docs/postona/threads-connect-to-send-vertical-20261019.md` | #703 +91/-0, #697 +91/-0, #709 +91/-0 |
| `docs/postona/threads-connection-phase2b.md` | #703 +150/-3, #697 +150/-3, #709 +150/-3 |
| `docs/postona/threads-credential-rotation-cas.md` | #703 +179/-0, #697 +179/-0, #709 +179/-0 |
| `docs/postona/threads-credential-send-port-20261019.md` | #703 +86/-0, #697 +86/-0, #709 +86/-0 |
| `docs/postona/threads-custody-connect-proof-20261021.md` | #703 +130/-0, #697 +130/-0, #709 +130/-0 |
| `docs/postona/threads-disconnect-and-lease-safe-cleanup-v1.md` | #703 +85/-0, #697 +85/-0, #709 +85/-0 |
| `docs/postona/threads-e2e-gap-inventory-20261019.md` | #703 +123/-0, #697 +123/-0, #709 +123/-0 |
| `docs/postona/threads-manual-publish-v1.md` | #703 +153/-0, #697 +153/-0, #709 +153/-0 |
| `docs/postona/threads-mobile-connect-and-cleanup-v1.md` | #703 +68/-0, #697 +68/-0, #709 +68/-0 |
| `docs/postona/threads-oauth-account-binding-20261019.md` | #703 +104/-0, #697 +104/-0, #709 +104/-0 |
| `docs/postona/threads-oauth-integration-ios-return.md` | #703 +106/-0, #697 +106/-0, #709 +106/-0 |
| `docs/postona/threads-owner-runtime-wiring-20261012.md` | #703 +35/-0, #697 +35/-0, #709 +35/-0 |
| `docs/postona/threads-rotation-cas-remediation-options-20261022.md` | #703 +170/-0, #697 +170/-0, #709 +170/-0 |
| `docs/postona/threads-rotation-cas-same-timestamp-qa-20261022.md` | #703 +99/-0, #697 +99/-0, #709 +99/-0 |
| `docs/postona/threads-rotation-lease-binding-ac-qa-20261023.md` | #703 +115/-0, #697 +115/-0, #709 +115/-0 |
| `docs/postona/threads-rotation-lease-binding-c-design-20261023.md` | #703 +169/-0, #697 +169/-0, #709 +169/-0 |
| `docs/postona/threads-rotation-lease-invalidation-candidate-20261023.md` | #703 +116/-0, #697 +116/-0, #709 +116/-0 |
| `docs/postona/threads-send-beforepublish-hook-20261020.md` | #703 +81/-0, #697 +81/-0, #709 +81/-0 |
| `docs/postona/threads-t13-writer-guards-v1.md` | #703 +63/-0, #697 +63/-0, #709 +63/-0 |
| `docs/postona/threads-token-read-toctou-qa-20261023.md` | #703 +86/-0, #697 +86/-0, #709 +86/-0 |
| `docs/postona/threads-token-refresh-design.md` | #703 +112/-0, #697 +112/-0, #709 +112/-0 |
| `docs/postona/threads-vault-direct-write-f2-design-20261023.md` | #703 +115/-0, #697 +115/-0, #709 +115/-0 |
| `docs/postona/threads-vault-f2-token-digest-qa-20261023.md` | #703 +99/-0, #697 +99/-0, #709 +99/-0 |
| `docs/postona/threads-worker-lifecycle-version-20261020.md` | #703 +75/-0, #697 +75/-0, #709 +75/-0 |
| `docs/postona/x-connect-db-profile-fence-20261101.md` | #703 +112/-0, #697 +112/-0, #709 +112/-0 |
| `docs/postona/x-connect-owner-session-failclosed-20261022.md` | #703 +66/-0, #697 +66/-0, #709 +66/-0 |
| `docs/postona/x-oauth-personal-g5pv-20261030.md` | #703 +104/-0, #697 +104/-0, #709 +104/-0 |
| `docs/postona/x-oauth-personal-workspace-epoch-candidate-20261025.md` | #703 +92/-0, #697 +92/-0, #709 +92/-0 |
| `docs/postona/x-oauth-pr511-product-wiring-integration-20261025.md` | #703 +95/-0, #697 +95/-0, #709 +95/-0 |
| `docs/postona/x-oauth-t13-owner-integration-20261028.md` | #703 +61/-0, #697 +61/-0, #709 +61/-0 |
| `docs/postona/x-refresh-writer-db-profile-fence-20261101.md` | #703 +103/-0, #697 +103/-0, #709 +103/-0 |
| `docs/postona/x-refresh-writer-personal-precheck-wired-20261101.md` | #703 +78/-0, #697 +78/-0, #709 +78/-0 |
| `docs/postona/x-reservation-persistence-offline-v1-20261011.md` | #703 +150/-0, #697 +150/-0, #704 +150/-0 |
| `docs/postona/x-single-post-m1-20261018.md` | #703 +66/-0, #697 +66/-0, #704 +66/-0 |
| `docs/postona/x-single-post-m1-f1-live-fence-20261018.md` | #703 +108/-0, #697 +108/-0, #704 +108/-0 |
| `docs/postona/x-single-post-m1-ui-receipt-credential-contract-20261019.md` | #703 +110/-0, #697 +110/-0, #704 +110/-0 |
| `docs/postona/x-threads-connect-product-flow-status-20261028.md` | #703 +59/-0, #697 +59/-0, #709 +59/-0 |
| `docs/postona/x-threads-oauth-server-entry-20261101.md` | #703 +123/-0, #697 +123/-0, #709 +123/-0 |
| `docs/postona/x-threads-oauth-user-flow-batch-20261025.md` | #703 +86/-0, #697 +86/-0, #709 +86/-0 |
| `supabase/candidates/common_ai_g6/001_ai_calls_owner_held_ledger.sql` | #703 +280/-0, #697 +280/-0 |
| `supabase/candidates/postona_brands_tenant_isolation/001_brands_tenant_isolation.sql` | #703 +236/-0, #696 +236/-0, #697 +236/-0 |
| `supabase/candidates/postona_brands_tenant_isolation/001_brands_tenant_isolation_rollback.sql` | #703 +80/-0, #696 +80/-0, #697 +80/-0 |
| `supabase/candidates/postona_brands_tenant_isolation/README.md` | #703 +116/-0, #696 +116/-0, #697 +116/-0 |
| `supabase/candidates/postona_g4_credential_verdict/001_threads_publish_credential_verdict.sql` | #703 +163/-0, #697 +163/-0, #709 +163/-0 |
| `supabase/candidates/postona_g4_credential_verdict/001_threads_publish_credential_verdict_rollback.sql` | #703 +21/-0, #697 +21/-0, #709 +21/-0 |
| `supabase/candidates/postona_g4_credential_verdict/002_x_publish_credential_verdict.sql` | #703 +155/-0, #697 +155/-0, #709 +155/-0 |
| `supabase/candidates/postona_g4_credential_verdict/002_x_publish_credential_verdict_rollback.sql` | #703 +16/-0, #697 +16/-0, #709 +16/-0 |
| `supabase/candidates/postona_g4_threads_personal_auth/001_threads_entry_workspace_recheck.sql` | #703 +153/-0, #697 +153/-0, #709 +153/-0 |
| `supabase/candidates/postona_g4_threads_personal_auth/001_threads_entry_workspace_recheck_rollback.sql` | #703 +112/-0, #697 +112/-0, #709 +112/-0 |
| `supabase/candidates/postona_g4_threads_personal_auth/002_threads_entry_person_session.sql` | #703 +150/-0, #697 +150/-0, #709 +150/-0 |
| `supabase/candidates/postona_g4_threads_personal_auth/002_threads_entry_person_session_rollback.sql` | #703 +118/-0, #697 +118/-0, #709 +118/-0 |
| `supabase/candidates/postona_g4_threads_personal_mvp/001_threads_binding_g5pv.sql` | #703 +334/-0, #697 +334/-0, #709 +334/-0 |
| `supabase/candidates/postona_g4_threads_personal_mvp/001_threads_binding_g5pv_rollback.sql` | #703 +41/-0, #697 +41/-0, #709 +41/-0 |
| `supabase/candidates/postona_g4_x_oauth_personal_epoch/001_x_oauth_personal_epoch.sql` | #703 +462/-0, #697 +462/-0, #709 +462/-0 |
| `supabase/candidates/postona_g4_x_oauth_personal_epoch/001_x_oauth_personal_epoch_rollback.sql` | #703 +256/-0, #697 +256/-0, #709 +256/-0 |
| `supabase/candidates/postona_g4_x_oauth_personal_epoch/002_x_oauth_product_wiring.sql` | #703 +350/-0, #697 +350/-0, #709 +350/-0 |
| `supabase/candidates/postona_g4_x_oauth_personal_epoch/002_x_oauth_product_wiring_rollback.sql` | #703 +324/-0, #697 +324/-0, #709 +324/-0 |
| `supabase/candidates/postona_g4_x_oauth_personal_epoch/003_x_disconnect_user_rpc.sql` | #703 +87/-0, #697 +87/-0, #709 +87/-0 |
| `supabase/candidates/postona_g4_x_oauth_personal_epoch/003_x_disconnect_user_rpc_rollback.sql` | #703 +51/-0, #697 +51/-0, #709 +51/-0 |
| `supabase/candidates/postona_g4_x_oauth_personal_epoch/004_x_consume_preexchange_recheck.sql` | #703 +94/-0, #697 +94/-0, #709 +94/-0 |
| `supabase/candidates/postona_g4_x_oauth_personal_epoch/004_x_consume_preexchange_recheck_rollback.sql` | #703 +52/-0, #697 +52/-0, #709 +52/-0 |
| `supabase/candidates/postona_g4_x_oauth_personal_epoch/005_x_connect_lifecycle_t13.sql` | #703 +345/-0, #697 +345/-0, #709 +345/-0 |
| `supabase/candidates/postona_g4_x_oauth_personal_epoch/005_x_connect_lifecycle_t13_rollback.sql` | #703 +294/-0, #697 +294/-0, #709 +294/-0 |
| `supabase/candidates/postona_g4_x_oauth_personal_mvp/001_x_oauth_g5pv.sql` | #703 +487/-0, #697 +487/-0, #709 +487/-0 |
| `supabase/candidates/postona_g4_x_oauth_personal_mvp/005_x_connect_lifecycle_t13_g5pv.sql` | #703 +351/-0, #697 +351/-0, #709 +351/-0 |
| `supabase/candidates/postona_g4_x_oauth_personal_mvp/006_x_connect_profile_fence.sql` | #703 +93/-0, #697 +93/-0, #709 +93/-0 |
| `supabase/candidates/postona_g4_x_oauth_personal_mvp/006_x_connect_profile_fence_rollback.sql` | #703 +18/-0, #697 +18/-0, #709 +18/-0 |
| `supabase/candidates/postona_g4_x_oauth_personal_mvp/007_x_refresh_precheck.sql` | #703 +112/-0, #697 +112/-0, #709 +112/-0 |
| `supabase/candidates/postona_g4_x_oauth_personal_mvp/007_x_refresh_precheck_rollback.sql` | #703 +18/-0, #697 +18/-0, #709 +18/-0 |
| `supabase/candidates/postona_personal_auth_bundle/10_r1_authorization_verdict.sql` | #703 +398/-0, #696 +398/-0, #697 +398/-0 |
| `supabase/candidates/postona_personal_auth_bundle/20_r0_bootstrap_verdict.sql` | #703 +250/-0, #696 +250/-0, #697 +250/-0 |
| `supabase/candidates/postona_personal_auth_bundle/30_sv_session_verdict.sql` | #703 +164/-0, #696 +164/-0, #697 +164/-0 |
| `supabase/candidates/postona_personal_auth_bundle/40_d1_verdicts_anonymous_strict.sql` | #703 +542/-0, #696 +542/-0, #697 +542/-0 |
| `supabase/candidates/postona_personal_auth_bundle/50_s2_3_workspace_eligibility.sql` | #703 +316/-0, #696 +316/-0, #697 +316/-0 |
| `supabase/candidates/postona_personal_auth_bundle/60_s2_2_personal_session.sql` | #703 +171/-0, #696 +171/-0, #697 +171/-0 |
| `supabase/candidates/postona_personal_auth_bundle/70_s2_1_t13_anonymous_refusal.sql` | #703 +209/-0, #696 +209/-0, #697 +209/-0 |
| `supabase/candidates/postona_personal_auth_bundle/INSTALL_ALL.sql` | #703 +2148/-0, #696 +2148/-0, #697 +2148/-0 |
| `supabase/candidates/postona_personal_auth_bundle/MANIFEST.tsv` | #703 +18/-0, #696 +18/-0, #697 +18/-0 |
| `supabase/candidates/postona_personal_auth_bundle/R10_r1_authorization_verdict_rollback.sql` | #703 +9/-0, #696 +9/-0, #697 +9/-0 |
| `supabase/candidates/postona_personal_auth_bundle/R20_r0_bootstrap_verdict_rollback.sql` | #703 +6/-0, #696 +6/-0, #697 +6/-0 |
| `supabase/candidates/postona_personal_auth_bundle/R30_sv_session_verdict_rollback.sql` | #703 +5/-0, #696 +5/-0, #697 +5/-0 |
| `supabase/candidates/postona_personal_auth_bundle/R40_d1_verdicts_anonymous_strict_rollback.sql` | #703 +520/-0, #696 +520/-0, #697 +520/-0 |
| `supabase/candidates/postona_personal_auth_bundle/R50_s2_3_workspace_eligibility_rollback.sql` | #703 +249/-0, #696 +249/-0, #697 +249/-0 |
| `supabase/candidates/postona_personal_auth_bundle/R60_s2_2_personal_session_rollback.sql` | #703 +68/-0, #696 +68/-0, #697 +68/-0 |
| `supabase/candidates/postona_personal_auth_bundle/R70_s2_1_t13_anonymous_refusal_rollback.sql` | #703 +182/-0, #696 +182/-0, #697 +182/-0 |
| `supabase/candidates/postona_personal_auth_bundle/README.md` | #703 +146/-0, #696 +146/-0, #697 +146/-0 |
| `supabase/candidates/postona_personal_auth_bundle/RG_base_rollback_guard.sql` | #703 +53/-0, #696 +53/-0, #697 +53/-0 |
| `supabase/candidates/postona_personal_auth_bundle/ROLLBACK_ALL.sql` | #703 +1201/-0, #696 +1201/-0, #697 +1201/-0 |
| `supabase/candidates/postona_personal_auth_consumer_alignment/README.md` | #703 +78/-0, #696 +78/-0, #697 +78/-0 |
| `supabase/candidates/postona_personal_auth_consumer_alignment/consumer_owner_alignment_check.sql` | #703 +132/-0, #696 +132/-0, #697 +132/-0 |
| `supabase/candidates/postona_personal_auth_migration/20261028090000_postona_personal_auth_install.sql` | #703 +2229/-0, #696 +2229/-0, #697 +2229/-0 |
| `supabase/candidates/postona_personal_auth_migration/README.md` | #703 +73/-0, #696 +73/-0, #697 +73/-0 |
| `supabase/candidates/postona_personal_auth_migration/ROLLBACK_20261028090000_postona_personal_auth.sql` | #703 +1201/-0, #696 +1201/-0, #697 +1201/-0 |
| `supabase/candidates/postona_personal_media_box/001_media_box.sql` | #703 +704/-0, #696 +704/-0, #697 +704/-0 |
| `supabase/candidates/postona_personal_media_box/001_media_box_rollback.sql` | #703 +62/-0, #696 +62/-0, #697 +62/-0 |
| `supabase/candidates/postona_personal_media_box/001_media_box_stop.sql` | #703 +32/-0, #696 +32/-0, #697 +32/-0 |
| `supabase/candidates/postona_personal_media_box/README.md` | #703 +14/-0, #696 +14/-0, #697 +14/-0 |
| `supabase/candidates/postona_personal_media_box/client.ts` | #703 +163/-0, #696 +163/-0, #697 +163/-0 |
| `supabase/candidates/postona_personal_mvp_auth/MVP_INSTALL.sql` | #703 +932/-0, #696 +932/-0, #697 +932/-0 |
| `supabase/candidates/postona_personal_mvp_auth/MVP_R1_EXECUTE_GRANT.sql` | #703 +76/-0, #696 +76/-0, #697 +76/-0 |
| `supabase/candidates/postona_personal_mvp_auth/MVP_R1_EXECUTE_REVOKE.sql` | #703 +52/-0, #696 +52/-0, #697 +52/-0 |
| `supabase/candidates/postona_personal_mvp_auth/MVP_RELEASE_PREFLIGHT.sql` | #703 +352/-0, #696 +352/-0, #697 +352/-0 |
| `supabase/candidates/postona_personal_mvp_auth/MVP_ROLLBACK.sql` | #703 +356/-0, #696 +356/-0, #697 +356/-0 |
| `supabase/candidates/postona_personal_mvp_auth/MVP_W0_EXECUTE_GRANT.sql` | #703 +58/-0, #696 +58/-0, #697 +58/-0 |
| `supabase/candidates/postona_personal_mvp_auth/MVP_W0_EXECUTE_REVOKE.sql` | #703 +46/-0, #696 +46/-0, #697 +46/-0 |
| `supabase/candidates/postona_personal_mvp_auth/MVP_W0_INSTALL.sql` | #703 +192/-0, #696 +192/-0, #697 +192/-0 |
| `supabase/candidates/postona_personal_mvp_auth/MVP_W0_ROLLBACK.sql` | #703 +42/-0, #696 +42/-0, #697 +42/-0 |
| `supabase/candidates/postona_personal_mvp_auth/README.md` | #703 +66/-0, #696 +66/-0, #697 +66/-0 |
| `supabase/candidates/postona_personal_mvp_auth/parts/M10_personal_worker_verdict.sql` | #703 +118/-0, #696 +118/-0, #697 +118/-0 |
| `supabase/candidates/postona_personal_mvp_auth/parts/M20_personal_authorization_verdict.sql` | #703 +211/-0, #696 +211/-0, #697 +211/-0 |
| `supabase/candidates/postona_personal_mvp_auth/parts/RM10_personal_worker_verdict_rollback.sql` | #703 +30/-0, #696 +30/-0, #697 +30/-0 |
| `supabase/candidates/postona_personal_mvp_auth/parts/RM20_personal_authorization_verdict_rollback.sql` | #703 +31/-0, #696 +31/-0, #697 +31/-0 |
| `supabase/candidates/postona_reservations_rollout/local_stack/g1_screen_integration.test.mjs` | #703 +440/-0, #697 +440/-0, #704 +440/-0 |
| `supabase/candidates/postona_reservations_rollout/local_stack/local_transport.ts` | #703 +46/-0, #697 +46/-0, #704 +46/-0 |
| `supabase/candidates/postona_reservations_rollout/local_stack/postona-threads-reservations-localtest/index.ts` | #703 +12/-0, #697 +12/-0, #704 +12/-0 |
| `supabase/candidates/postona_reservations_rollout/local_stack/postona-x-approvals-localtest/index.ts` | #703 +12/-0, #697 +12/-0, #704 +12/-0 |
| `supabase/candidates/postona_reservations_rollout/local_stack/postona-x-reservation-worker-localtest/index.ts` | #703 +11/-0, #697 +11/-0, #704 +11/-0 |
| `supabase/candidates/postona_reservations_rollout/local_stack/postona-x-reservations-localtest/index.ts` | #703 +12/-0, #697 +12/-0, #704 +12/-0 |
| `supabase/candidates/postona_reservations_rollout/preflight.sql` | #703 +204/-0, #697 +204/-0, #704 +204/-0 |
| `supabase/candidates/postona_reservations_rollout/smoke.sql` | #703 +158/-0, #697 +158/-0, #704 +158/-0 |
| `supabase/candidates/postona_threads_auth_runtime/claim_candidate.sql` | #703 +97/-0, #697 +97/-0, #709 +97/-0 |
| `supabase/candidates/postona_threads_auth_runtime/deletion_contract.ts` | #703 +20/-0, #697 +20/-0, #709 +20/-0 |
| `supabase/candidates/postona_threads_auth_runtime/disabled_entry.ts` | #703 +12/-0, #697 +12/-0, #709 +12/-0 |
| `supabase/candidates/postona_threads_auth_runtime/owner_transport.ts` | #703 +198/-0, #697 +198/-0, #709 +198/-0 |
| `supabase/candidates/postona_threads_auth_runtime/parent_integration_run.sh` | #703 +62/-0, #697 +62/-0, #709 +62/-0 |
| `supabase/candidates/postona_threads_auth_runtime/postgres_behavior.sql` | #703 +53/-0, #697 +53/-0, #709 +53/-0 |
| `supabase/candidates/postona_threads_auth_runtime/postgres_fixture.sql` | #703 +27/-0, #697 +27/-0, #709 +27/-0 |
| `supabase/candidates/postona_threads_auth_runtime/postgres_run.sh` | #703 +69/-0, #697 +69/-0, #709 +69/-0 |
| `supabase/candidates/postona_threads_auth_runtime/runtime.ts` | #703 +190/-0, #697 +190/-0, #709 +190/-0 |
| `supabase/candidates/postona_threads_auth_runtime/runtime_test.ts` | #703 +367/-0, #697 +367/-0, #709 +367/-0 |
| `supabase/candidates/postona_threads_auth_runtime/verified_actor.ts` | #703 +80/-0, #697 +80/-0, #709 +80/-0 |
| `supabase/candidates/postona_threads_auth_runtime/wiring/composed_handler.smoke.ts` | #703 +339/-0, #697 +339/-0, #709 +339/-0 |
| `supabase/candidates/postona_threads_auth_runtime/wiring/config.ts` | #703 +83/-0, #697 +83/-0, #709 +83/-0 |
| `supabase/candidates/postona_threads_auth_runtime/wiring/connector_test.ts` | #703 +114/-0, #697 +114/-0, #709 +114/-0 |
| `supabase/candidates/postona_threads_auth_runtime/wiring/custody_port.ts` | #703 +35/-0, #697 +35/-0, #709 +35/-0 |
| `supabase/candidates/postona_threads_auth_runtime/wiring/deno.json` | #703 +8/-0, #697 +8/-0, #709 +8/-0 |
| `supabase/candidates/postona_threads_auth_runtime/wiring/deno.lock` | #703 +105/-0, #697 +105/-0, #709 +105/-0 |
| `supabase/candidates/postona_threads_auth_runtime/wiring/nondeployable.ts` | #703 +11/-0, #697 +11/-0, #709 +11/-0 |
| `supabase/candidates/postona_threads_auth_runtime/wiring/offline.fixture.ts` | #703 +21/-0, #697 +21/-0, #709 +21/-0 |
| `supabase/candidates/postona_threads_auth_runtime/wiring/postgres_connector.ts` | #703 +109/-0, #697 +109/-0, #709 +109/-0 |
| `supabase/candidates/postona_threads_auth_runtime/wiring/postgres_integration.smoke.ts` | #703 +342/-0, #697 +342/-0, #709 +342/-0 |
| `supabase/candidates/postona_threads_auth_runtime/wiring/postgres_setup_run.sh` | #703 +42/-0, #697 +42/-0, #709 +42/-0 |
| `supabase/candidates/postona_threads_auth_runtime/wiring/server_factory.ts` | #703 +115/-0, #697 +115/-0, #709 +115/-0 |
| `supabase/candidates/postona_threads_auth_runtime/wiring/source_isolation.smoke.ts` | #703 +80/-0, #697 +80/-0, #709 +80/-0 |
| `supabase/candidates/postona_threads_auth_runtime/wiring/source_overlay_run.sh` | #703 +21/-0, #697 +21/-0, #709 +21/-0 |
| `supabase/candidates/postona_threads_binding_epoch/001_threads_binding_epoch.sql` | #703 +367/-0, #697 +367/-0, #709 +367/-0 |
| `supabase/candidates/postona_threads_binding_epoch/001_threads_binding_epoch_rollback.sql` | #703 +17/-0, #697 +17/-0, #709 +17/-0 |
| `supabase/candidates/postona_threads_binding_epoch/002_custody_connect_proof.sql` | #703 +127/-0, #697 +127/-0, #709 +127/-0 |
| `supabase/candidates/postona_threads_binding_epoch/002_custody_connect_proof_rollback.sql` | #703 +57/-0, #697 +57/-0, #709 +57/-0 |
| `supabase/candidates/postona_threads_cleanup/threads_provider_cleanup_candidate.sql` | #703 +201/-0, #697 +201/-0, #709 +201/-0 |
| `supabase/candidates/postona_threads_disconnect/threads_disconnect_candidate.sql` | #703 +241/-0, #697 +241/-0, #709 +241/-0 |
| `supabase/candidates/postona_threads_edge/README.md` | #703 +121/-0, #697 +121/-0, #709 +121/-0 |
| `supabase/candidates/postona_threads_edge/offline_candidate.ts` | #703 +400/-0, #697 +400/-0, #709 +400/-0 |
| `supabase/candidates/postona_threads_edge/offline_candidate_test.ts` | #703 +733/-0, #697 +733/-0, #709 +733/-0 |
| `supabase/candidates/postona_threads_edge/offline_isolation_test.ts` | #703 +42/-0, #697 +42/-0, #709 +42/-0 |
| `supabase/candidates/postona_threads_integration/connect_cleanup_smoke.ts` | #703 +132/-0, #697 +132/-0, #709 +132/-0 |
| `supabase/candidates/postona_threads_integration/integration_smoke.sql` | #703 +154/-0, #697 +154/-0, #709 +154/-0 |
| `supabase/candidates/postona_threads_integration/integration_smoke.ts` | #703 +119/-0, #697 +119/-0, #709 +119/-0 |
| `supabase/candidates/postona_threads_lifecycle_guards/threads_writer_lifecycle_guards_candidate.sql` | #703 +239/-0, #697 +239/-0, #709 +239/-0 |
| `supabase/candidates/postona_threads_oauth_workspace_candidate.sql` | #703 +388/-0, #697 +388/-0, #709 +388/-0 |
| `supabase/candidates/postona_threads_publish/threads_credential_custody_candidate.sql` | #703 +131/-0, #697 +131/-0, #709 +131/-0 |
| `supabase/candidates/postona_threads_publish/threads_credential_rotation_candidate.sql` | #703 +409/-0, #697 +409/-0, #709 +409/-0 |
| `supabase/candidates/postona_threads_publish/threads_manual_publish_candidate.sql` | #703 +641/-0, #697 +641/-0, #709 +641/-0 |
| `supabase/candidates/postona_threads_publish/threads_publish_release_candidate.sql` | #703 +422/-0, #697 +422/-0, #709 +422/-0 |
| `supabase/candidates/postona_threads_reservations/007_postona_threads_reservations.sql` | #703 +505/-0, #697 +505/-0, #704 +505/-0 |
| `supabase/candidates/postona_threads_reservations/007_postona_threads_reservations_rollback.sql` | #703 +41/-0, #697 +41/-0, #704 +41/-0 |
| `supabase/candidates/postona_threads_reservations/009_postona_threads_resv_personal_mvp.sql` | #703 +138/-0, #697 +138/-0, #704 +138/-0 |
| `supabase/candidates/postona_threads_reservations/009_postona_threads_resv_personal_mvp_rollback.sql` | #703 +131/-0, #697 +131/-0, #704 +131/-0 |
| `supabase/candidates/postona_threads_reservations/011_postona_threads_resv_uncertain_audit.sql` | #703 +70/-0, #697 +70/-0, #704 +70/-0 |
| `supabase/candidates/postona_threads_reservations/011_postona_threads_resv_uncertain_audit_rollback.sql` | #703 +51/-0, #697 +51/-0, #704 +51/-0 |
| `supabase/candidates/postona_threads_reservations/013_postona_threads_resv_g4_verdict.sql` | #703 +103/-0, #697 +103/-0, #704 +103/-0 |
| `supabase/candidates/postona_threads_reservations/013_postona_threads_resv_g4_verdict_rollback.sql` | #703 +82/-0, #697 +82/-0, #704 +82/-0 |
| `supabase/candidates/postona_threads_reservations/fixture/pg_fixture_ports.ts` | #703 +89/-0, #697 +89/-0, #704 +89/-0 |
| `supabase/candidates/postona_threads_reservations/fixture/threads_reservation_http_fixture.ts` | #703 +188/-0, #697 +188/-0, #704 +188/-0 |
| `supabase/candidates/postona_threads_reservations/fixture/threads_worker_fixture.ts` | #703 +106/-0, #697 +106/-0, #704 +106/-0 |
| `supabase/candidates/postona_threads_reservations/personal_mvp/behavior.sql` | #703 +191/-0, #697 +191/-0, #704 +191/-0 |
| `supabase/candidates/postona_threads_reservations/personal_mvp/fail_before.sql` | #703 +15/-0, #697 +15/-0, #704 +15/-0 |
| `supabase/candidates/postona_threads_reservations/personal_mvp/helpers.sql` | #703 +86/-0, #697 +86/-0, #704 +86/-0 |
| `supabase/candidates/postona_threads_reservations/personal_mvp/live_rows.sql` | #703 +56/-0, #697 +56/-0, #704 +56/-0 |
| `supabase/candidates/postona_threads_reservations/personal_mvp/live_rows_full.sql` | #703 +19/-0, #697 +19/-0, #704 +19/-0 |
| `supabase/candidates/postona_threads_reservations/personal_mvp/owner_cancel.sql` | #703 +104/-0, #697 +104/-0, #704 +104/-0 |
| `supabase/candidates/postona_threads_reservations/personal_mvp/people.sql` | #703 +23/-0, #697 +23/-0, #704 +23/-0 |
| `supabase/candidates/postona_threads_reservations/personal_mvp_http/http_e2e_test.ts` | #703 +197/-0, #697 +197/-0, #704 +197/-0 |
| `supabase/candidates/postona_threads_reservations/personal_mvp_http/people.sql` | #703 +46/-0, #697 +46/-0, #704 +46/-0 |
| `supabase/candidates/postona_threads_reservations/postona_threads_cross_owner_run.sh` | #703 +138/-0, #697 +138/-0, #704 +138/-0 |
| `supabase/candidates/postona_threads_reservations/postona_threads_g4_credential_run.sh` | #703 +167/-0, #697 +167/-0, #704 +167/-0 |
| `supabase/candidates/postona_threads_reservations/postona_threads_g5_real_run.sh` | #703 +165/-0, #697 +165/-0, #704 +165/-0 |
| `supabase/candidates/postona_threads_reservations/postona_threads_http_contract_run.sh` | #703 +166/-0, #697 +166/-0, #704 +166/-0 |
| `supabase/candidates/postona_threads_reservations/postona_threads_http_worker_run.sh` | #703 +130/-0, #697 +130/-0, #704 +130/-0 |
| `supabase/candidates/postona_threads_reservations/postona_threads_p7_session_run.sh` | #703 +175/-0, #697 +175/-0, #704 +175/-0 |
| `supabase/candidates/postona_threads_reservations/postona_threads_personal_mvp_run.sh` | #703 +355/-0, #697 +355/-0, #704 +355/-0 |
| `supabase/candidates/postona_threads_reservations/postona_threads_reservations_run.sh` | #703 +211/-0, #697 +211/-0, #704 +211/-0 |
| `supabase/candidates/postona_threads_reservations/postona_threads_u8_gate_run.sh` | #703 +167/-0, #697 +167/-0, #704 +167/-0 |
| `supabase/candidates/postona_threads_reservations/tests/behavior.sql` | #703 +326/-0, #697 +326/-0, #704 +326/-0 |
| `supabase/candidates/postona_threads_reservations/tests/cross_owner_offline_e2e_test.ts` | #703 +452/-0, #697 +452/-0, #704 +452/-0 |
| `supabase/candidates/postona_threads_reservations/tests/dispatch_native_hook_pg_e2e_test.ts` | #703 +143/-0, #697 +143/-0, #704 +143/-0 |
| `supabase/candidates/postona_threads_reservations/tests/fail_before.sql` | #703 +23/-0, #697 +23/-0, #704 +23/-0 |
| `supabase/candidates/postona_threads_reservations/tests/g4_connect_people.sql` | #703 +80/-0, #697 +80/-0, #704 +80/-0 |
| `supabase/candidates/postona_threads_reservations/tests/g4_credential_sql_e2e_test.ts` | #703 +348/-0, #697 +348/-0, #704 +348/-0 |
| `supabase/candidates/postona_threads_reservations/tests/g4_credential_world.sql` | #703 +11/-0, #697 +11/-0, #704 +11/-0 |
| `supabase/candidates/postona_threads_reservations/tests/g4_g5_test_doubles.sql` | #703 +10/-0, #697 +10/-0, #704 +10/-0 |
| `supabase/candidates/postona_threads_reservations/tests/g5_real_sql_e2e_test.ts` | #703 +381/-0, #697 +381/-0, #704 +381/-0 |
| `supabase/candidates/postona_threads_reservations/tests/g5_verdict_test_double.sql` | #703 +99/-0, #697 +99/-0, #704 +99/-0 |
| `supabase/candidates/postona_threads_reservations/tests/http_contract_matrix_test.ts` | #703 +179/-0, #697 +179/-0, #704 +179/-0 |
| `supabase/candidates/postona_threads_reservations/tests/http_fixture_test.ts` | #703 +125/-0, #697 +125/-0, #704 +125/-0 |
| `supabase/candidates/postona_threads_reservations/tests/http_receipt_contract_pg_test.ts` | #703 +205/-0, #697 +205/-0, #704 +205/-0 |
| `supabase/candidates/postona_threads_reservations/tests/http_worker_pg_e2e_test.ts` | #703 +263/-0, #697 +263/-0, #704 +263/-0 |
| `supabase/candidates/postona_threads_reservations/tests/multi_provider_stand_in.sql` | #703 +7/-0, #697 +7/-0, #704 +7/-0 |
| `supabase/candidates/postona_threads_reservations/tests/p7_session_revocation_pg_test.ts` | #703 +180/-0, #697 +180/-0, #704 +180/-0 |
| `supabase/candidates/postona_threads_reservations/tests/people.sql` | #703 +27/-0, #697 +27/-0, #704 +27/-0 |
| `supabase/candidates/postona_threads_reservations/tests/test_tables.sql` | #703 +12/-0, #697 +12/-0, #704 +12/-0 |
| `supabase/candidates/postona_threads_reservations/tests/threads_dispatch_pg_e2e_test.ts` | #703 +165/-0, #697 +165/-0, #704 +165/-0 |
| `supabase/candidates/postona_threads_reservations/tests/u8_publish_switch_failclosed_test.ts` | #703 +264/-0, #697 +264/-0, #704 +264/-0 |
| `supabase/candidates/postona_threads_reservations/tests/worker_fixture_test.ts` | #703 +62/-0, #697 +62/-0, #704 +62/-0 |
| `supabase/candidates/postona_threads_rotation_lease_invalidation/001_rotation_lease_invalidation.sql` | #703 +130/-0, #697 +130/-0, #709 +130/-0 |
| `supabase/candidates/postona_threads_rotation_lease_invalidation/001_rotation_lease_invalidation_rollback.sql` | #703 +22/-0, #697 +22/-0, #709 +22/-0 |
| `supabase/candidates/postona_threads_rotation_lease_invalidation/002_rotation_lease_binding.sql` | #703 +276/-0, #697 +276/-0, #709 +276/-0 |
| `supabase/candidates/postona_threads_rotation_lease_invalidation/002_rotation_lease_binding_rollback.sql` | #703 +195/-0, #697 +195/-0, #709 +195/-0 |
| `supabase/candidates/postona_threads_rotation_lease_invalidation/003_rotation_lease_connect_fingerprint.sql` | #703 +285/-0, #697 +285/-0, #709 +285/-0 |
| `supabase/candidates/postona_threads_rotation_lease_invalidation/003_rotation_lease_connect_fingerprint_rollback.sql` | #703 +222/-0, #697 +222/-0, #709 +222/-0 |
| `supabase/candidates/postona_threads_rotation_lease_invalidation/004_rotation_token_digest.sql` | #703 +475/-0, #697 +475/-0, #709 +475/-0 |
| `supabase/candidates/postona_threads_rotation_lease_invalidation/004_rotation_token_digest_rollback.sql` | #703 +254/-0, #697 +254/-0, #709 +254/-0 |
| `supabase/candidates/postona_threads_rotation_lease_invalidation/005_rotation_verified_token_read.sql` | #703 +203/-0, #697 +203/-0, #709 +203/-0 |
| `supabase/candidates/postona_threads_rotation_lease_invalidation/005_rotation_verified_token_read_rollback.sql` | #703 +145/-0, #697 +145/-0, #709 +145/-0 |
| `supabase/candidates/postona_workspace_ownership_lock/001_workspace_ownership_lock.sql` | #703 +107/-0, #696 +107/-0, #697 +107/-0 |
| `supabase/candidates/postona_workspace_ownership_lock/001_workspace_ownership_lock_rollback.sql` | #703 +33/-0, #696 +33/-0, #697 +33/-0 |
| `supabase/candidates/postona_workspace_ownership_lock/README.md` | #703 +13/-0, #696 +13/-0, #697 +13/-0 |
| `supabase/candidates/postona_x_oauth_t13_guard/001_x_oauth_t13_guard.sql` | #703 +174/-0, #697 +174/-0, #704 +174/-0 |
| `supabase/candidates/postona_x_oauth_t13_guard/001_x_oauth_t13_guard_rollback.sql` | #703 +27/-0, #697 +27/-0, #704 +27/-0 |
| `supabase/candidates/postona_x_oauth_t13_guard/behavior.sql` | #703 +144/-0, #697 +144/-0, #704 +144/-0 |
| `supabase/candidates/postona_x_oauth_t13_guard/edge_contract_test.ts` | #703 +63/-0, #697 +63/-0, #704 +63/-0 |
| `supabase/candidates/postona_x_oauth_t13_guard/fail_before.sql` | #703 +22/-0, #697 +22/-0, #704 +22/-0 |
| `supabase/candidates/postona_x_oauth_t13_guard/g4_predicate_contract.sql` | #703 +45/-0, #697 +45/-0, #704 +45/-0 |
| `supabase/candidates/postona_x_oauth_t13_guard/g4_predicate_test_double.sql` | #703 +19/-0, #697 +19/-0, #704 +19/-0 |
| `supabase/candidates/postona_x_oauth_t13_guard/helpers.sql` | #703 +65/-0, #697 +65/-0, #704 +65/-0 |
| `supabase/candidates/postona_x_oauth_t13_guard/run.sh` | #703 +228/-0, #697 +228/-0, #704 +228/-0 |
| `supabase/candidates/postona_x_publish_enabled_t13_guard/001_publish_enabled_t13_guard.sql` | #703 +159/-0, #697 +159/-0, #704 +159/-0 |
| `supabase/candidates/postona_x_publish_enabled_t13_guard/001_publish_enabled_t13_guard_rollback.sql` | #703 +17/-0, #697 +17/-0, #704 +17/-0 |
| `supabase/candidates/postona_x_publish_enabled_t13_guard/behavior.sql` | #703 +106/-0, #697 +106/-0, #704 +106/-0 |
| `supabase/candidates/postona_x_publish_enabled_t13_guard/edge_contract_test.ts` | #703 +27/-0, #697 +27/-0, #704 +27/-0 |
| `supabase/candidates/postona_x_publish_enabled_t13_guard/fail_before.sql` | #703 +17/-0, #697 +17/-0, #704 +17/-0 |
| `supabase/candidates/postona_x_publish_enabled_t13_guard/run.sh` | #703 +200/-0, #697 +200/-0, #704 +200/-0 |
| `supabase/candidates/postona_x_publish_enabled_t13_guard/setup.sql` | #703 +22/-0, #697 +22/-0, #704 +22/-0 |
| `supabase/candidates/postona_x_publish_entitlement/001_x_publish_entitlement_guard.sql` | #703 +354/-0, #697 +354/-0, #704 +354/-0 |
| `supabase/candidates/postona_x_publish_entitlement/001_x_publish_entitlement_guard_rollback.sql` | #703 +116/-0, #697 +116/-0, #704 +116/-0 |
| `supabase/candidates/postona_x_publish_entitlement/002_x_service_end_saga_stop.sql` | #703 +332/-0, #697 +332/-0, #704 +332/-0 |
| `supabase/candidates/postona_x_publish_entitlement/002_x_service_end_saga_stop_rollback.sql` | #703 +37/-0, #697 +37/-0, #704 +37/-0 |
| `supabase/candidates/postona_x_publish_entitlement/behavior.sql` | #703 +218/-0, #697 +218/-0, #704 +218/-0 |
| `supabase/candidates/postona_x_publish_entitlement/run.sh` | #703 +205/-0, #697 +205/-0, #704 +205/-0 |
| `supabase/candidates/postona_x_publish_entitlement/saga_behavior.sql` | #703 +161/-0, #697 +161/-0, #704 +161/-0 |
| `supabase/candidates/postona_x_publish_entitlement/saga_e2e/saga_e2e_test.ts` | #703 +353/-0, #697 +353/-0, #704 +353/-0 |
| `supabase/candidates/postona_x_publish_entitlement/saga_fail_before.sql` | #703 +63/-0, #697 +63/-0, #704 +63/-0 |
| `supabase/candidates/postona_x_publish_entitlement/saga_run.sh` | #703 +280/-0, #697 +280/-0, #704 +280/-0 |
| `supabase/candidates/postona_x_publish_entitlement/test_stand_ins.sql` | #703 +25/-0, #697 +25/-0, #704 +25/-0 |
| `supabase/candidates/postona_x_reservations/001_postona_x_reservations.sql` | #703 +822/-0, #697 +822/-0, #704 +822/-0 |
| `supabase/candidates/postona_x_reservations/001_postona_x_reservations_rollback.sql` | #703 +175/-0, #697 +175/-0, #704 +175/-0 |
| `supabase/candidates/postona_x_reservations/002_postona_x_resv_api_role.sql` | #703 +105/-0, #697 +105/-0, #704 +105/-0 |
| `supabase/candidates/postona_x_reservations/002_postona_x_resv_api_role_rollback.sql` | #703 +108/-0, #697 +108/-0, #704 +108/-0 |
| `supabase/candidates/postona_x_reservations/003_postona_x_resv_g5_binding.sql` | #703 +86/-0, #697 +86/-0, #704 +86/-0 |
| `supabase/candidates/postona_x_reservations/003_postona_x_resv_g5_binding_rollback.sql` | #703 +17/-0, #697 +17/-0, #704 +17/-0 |
| `supabase/candidates/postona_x_reservations/004_postona_x_resv_dispatch.sql` | #703 +271/-0, #697 +271/-0, #704 +271/-0 |
| `supabase/candidates/postona_x_reservations/004_postona_x_resv_dispatch_rollback.sql` | #703 +86/-0, #697 +86/-0, #704 +86/-0 |
| `supabase/candidates/postona_x_reservations/005_postona_x_single_post.sql` | #703 +252/-0, #697 +252/-0, #704 +252/-0 |
| `supabase/candidates/postona_x_reservations/005_postona_x_single_post_rollback.sql` | #703 +11/-0, #697 +11/-0, #704 +11/-0 |
| `supabase/candidates/postona_x_reservations/006_postona_x_single_post_live_fence.sql` | #703 +382/-0, #697 +382/-0, #704 +382/-0 |
| `supabase/candidates/postona_x_reservations/006_postona_x_single_post_live_fence_rollback.sql` | #703 +107/-0, #697 +107/-0, #704 +107/-0 |
| `supabase/candidates/postona_x_reservations/008_postona_x_resv_personal_mvp.sql` | #703 +133/-0, #697 +133/-0, #704 +133/-0 |
| `supabase/candidates/postona_x_reservations/008_postona_x_resv_personal_mvp_rollback.sql` | #703 +138/-0, #697 +138/-0, #704 +138/-0 |
| `supabase/candidates/postona_x_reservations/010_postona_x_resv_owner_cancel.sql` | #703 +116/-0, #697 +116/-0, #704 +116/-0 |
| `supabase/candidates/postona_x_reservations/010_postona_x_resv_owner_cancel_rollback.sql` | #703 +82/-0, #697 +82/-0, #704 +82/-0 |
| `supabase/candidates/postona_x_reservations/012_postona_x_resv_owner_read.sql` | #703 +91/-0, #697 +91/-0, #704 +91/-0 |
| `supabase/candidates/postona_x_reservations/012_postona_x_resv_owner_read_rollback.sql` | #703 +86/-0, #697 +86/-0, #704 +86/-0 |
| `supabase/candidates/postona_x_reservations/014_postona_x_resv_g4_verdict.sql` | #703 +188/-0, #697 +188/-0, #704 +188/-0 |
| `supabase/candidates/postona_x_reservations/014_postona_x_resv_g4_verdict_rollback.sql` | #703 +124/-0, #697 +124/-0, #704 +124/-0 |
| `supabase/candidates/postona_x_reservations/015_postona_x_resv_bound_pre_publish.sql` | #703 +94/-0, #697 +94/-0, #704 +94/-0 |
| `supabase/candidates/postona_x_reservations/015_postona_x_resv_bound_pre_publish_rollback.sql` | #703 +55/-0, #697 +55/-0, #704 +55/-0 |
| `supabase/candidates/postona_x_reservations/016_postona_x_resv_worker_tick.sql` | #703 +186/-0, #697 +186/-0, #704 +186/-0 |
| `supabase/candidates/postona_x_reservations/016_postona_x_resv_worker_tick_rollback.sql` | #703 +75/-0, #697 +75/-0, #704 +75/-0 |
| `supabase/candidates/postona_x_reservations/016_postona_x_resv_worker_tick_rollback_admin_check.sql` | #703 +33/-0, #697 +33/-0, #704 +33/-0 |
| `supabase/candidates/postona_x_reservations/016_postona_x_resv_worker_tick_schedule.sql` | #703 +24/-0, #697 +24/-0, #704 +24/-0 |
| `supabase/candidates/postona_x_reservations/016_postona_x_resv_worker_tick_schedule_rollback.sql` | #703 +14/-0, #697 +14/-0, #704 +14/-0 |
| `supabase/candidates/postona_x_reservations/017_postona_x_resv_connection_generation.sql` | #703 +126/-0, #697 +126/-0, #704 +126/-0 |
| `supabase/candidates/postona_x_reservations/017_postona_x_resv_connection_generation_rollback.sql` | #703 +83/-0, #697 +83/-0, #704 +83/-0 |
| `supabase/candidates/postona_x_reservations/api_e2e/api_e2e.test.mjs` | #703 +231/-0, #697 +231/-0, #704 +231/-0 |
| `supabase/candidates/postona_x_reservations/api_e2e/psql_db.mjs` | #703 +64/-0, #697 +64/-0, #704 +64/-0 |
| `supabase/candidates/postona_x_reservations/api_e2e_run.sh` | #703 +102/-0, #697 +102/-0, #704 +102/-0 |
| `supabase/candidates/postona_x_reservations/dispatch/dispatch_behavior.sql` | #703 +191/-0, #697 +191/-0, #704 +191/-0 |
| `supabase/candidates/postona_x_reservations/dispatch/dispatch_e2e_test.ts` | #703 +352/-0, #697 +352/-0, #704 +352/-0 |
| `supabase/candidates/postona_x_reservations/dispatch_run.sh` | #703 +216/-0, #697 +216/-0, #704 +216/-0 |
| `supabase/candidates/postona_x_reservations/g4_verdict/behavior.sql` | #703 +292/-0, #697 +292/-0, #704 +292/-0 |
| `supabase/candidates/postona_x_reservations/g4_verdict/bound_worker_e2e_test.ts` | #703 +238/-0, #697 +238/-0, #704 +238/-0 |
| `supabase/candidates/postona_x_reservations/g4_verdict/connection_generation.sql` | #703 +121/-0, #697 +121/-0, #704 +121/-0 |
| `supabase/candidates/postona_x_reservations/g4_verdict/worker_http_e2e_test.ts` | #703 +202/-0, #697 +202/-0, #704 +202/-0 |
| `supabase/candidates/postona_x_reservations/g5_binding/g5_binding_behavior.sql` | #703 +131/-0, #697 +131/-0, #704 +131/-0 |
| `supabase/candidates/postona_x_reservations/g5_binding_run.sh` | #703 +194/-0, #697 +194/-0, #704 +194/-0 |
| `supabase/candidates/postona_x_reservations/g5_r1_w1_test_double.sql` | #703 +36/-0, #697 +36/-0, #704 +36/-0 |
| `supabase/candidates/postona_x_reservations/g5_s2_2_pinned.sh` | #703 +14/-0, #697 +14/-0, #704 +14/-0 |
| `supabase/candidates/postona_x_reservations/install_rollback/smoke.sql` | #703 +43/-0, #697 +43/-0, #704 +43/-0 |
| `supabase/candidates/postona_x_reservations/install_rollback_run.sh` | #703 +316/-0, #697 +316/-0, #704 +316/-0 |
| `supabase/candidates/postona_x_reservations/live_boundary/live_boundary_test.ts` | #703 +239/-0, #697 +239/-0, #704 +239/-0 |
| `supabase/candidates/postona_x_reservations/live_boundary_run.sh` | #703 +66/-0, #697 +66/-0, #704 +66/-0 |
| `supabase/candidates/postona_x_reservations/personal_mvp/behavior.sql` | #703 +144/-0, #697 +144/-0, #704 +144/-0 |
| `supabase/candidates/postona_x_reservations/personal_mvp/fail_before.sql` | #703 +10/-0, #697 +10/-0, #704 +10/-0 |
| `supabase/candidates/postona_x_reservations/personal_mvp/helpers.sql` | #703 +86/-0, #697 +86/-0, #704 +86/-0 |
| `supabase/candidates/postona_x_reservations/personal_mvp/live_rows.sql` | #703 +64/-0, #697 +64/-0, #704 +64/-0 |
| `supabase/candidates/postona_x_reservations/personal_mvp/live_rows_full.sql` | #703 +22/-0, #697 +22/-0, #704 +22/-0 |
| `supabase/candidates/postona_x_reservations/personal_mvp/owner_cancel.sql` | #703 +118/-0, #697 +118/-0, #704 +118/-0 |
| `supabase/candidates/postona_x_reservations/personal_mvp/owner_read.sql` | #703 +109/-0, #697 +109/-0, #704 +109/-0 |
| `supabase/candidates/postona_x_reservations/personal_mvp/people.sql` | #703 +18/-0, #697 +18/-0, #704 +18/-0 |
| `supabase/candidates/postona_x_reservations/personal_mvp_http/http_e2e_test.ts` | #703 +228/-0, #697 +228/-0, #704 +228/-0 |
| `supabase/candidates/postona_x_reservations/personal_mvp_http/people.sql` | #703 +44/-0, #697 +44/-0, #704 +44/-0 |
| `supabase/candidates/postona_x_reservations/personal_mvp_run.sh` | #703 +432/-0, #697 +432/-0, #704 +432/-0 |
| `supabase/candidates/postona_x_reservations/run.sh` | #703 +127/-0, #697 +127/-0, #704 +127/-0 |
| `supabase/candidates/postona_x_reservations/single_post/setup_people.sql` | #703 +16/-0, #697 +16/-0, #704 +16/-0 |
| `supabase/candidates/postona_x_reservations/single_post/single_post_behavior.sql` | #703 +71/-0, #697 +71/-0, #704 +71/-0 |
| `supabase/candidates/postona_x_reservations/single_post/single_post_e2e_test.ts` | #703 +281/-0, #697 +281/-0, #704 +281/-0 |
| `supabase/candidates/postona_x_reservations/single_post_live_fence/behavior.sql` | #703 +267/-0, #697 +267/-0, #704 +267/-0 |
| `supabase/candidates/postona_x_reservations/single_post_live_fence/fail_before.sql` | #703 +57/-0, #697 +57/-0, #704 +57/-0 |
| `supabase/candidates/postona_x_reservations/single_post_live_fence/live_fence_e2e_test.ts` | #703 +314/-0, #697 +314/-0, #704 +314/-0 |
| `supabase/candidates/postona_x_reservations/single_post_live_fence/people.sql` | #703 +17/-0, #697 +17/-0, #704 +17/-0 |
| `supabase/candidates/postona_x_reservations/single_post_live_fence_run.sh` | #703 +214/-0, #697 +214/-0, #704 +214/-0 |
| `supabase/candidates/postona_x_reservations/single_post_run.sh` | #703 +161/-0, #697 +161/-0, #704 +161/-0 |
| `supabase/candidates/postona_x_reservations/test_behavior.sql` | #703 +468/-0, #697 +468/-0, #704 +468/-0 |
| `supabase/candidates/postona_x_reservations/test_fixture.sql` | #703 +77/-0, #697 +77/-0, #704 +77/-0 |
| `supabase/candidates/postona_x_reservations/worker_tick/behavior.sql` | #703 +89/-0, #697 +89/-0, #704 +89/-0 |
| `supabase/candidates/postona_x_reservations/worker_tick/catalogs.sql` | #703 +33/-0, #697 +33/-0, #704 +33/-0 |
| `supabase/candidates/postona_x_reservations/worker_tick_run.sh` | #703 +181/-0, #697 +181/-0, #704 +181/-0 |
| `supabase/functions/_shared/ai_consumer_bridge/bridge.ts` | #703 +450/-0, #697 +450/-0 |
| `supabase/functions/_shared/ai_consumer_bridge/bridge_test.ts` | #703 +323/-0, #697 +323/-0 |
| `supabase/functions/_shared/ai_consumer_bridge/deno.json` | #703 +1/-0, #697 +1/-0 |
| `supabase/functions/_shared/ai_consumer_bridge/deno.lock` | #703 +42/-0, #697 +42/-0 |
| `supabase/functions/_shared/ai_consumer_bridge/isolation_test.ts` | #703 +42/-0, #697 +42/-0 |
| `supabase/functions/_shared/ai_consumer_bridge/offline_run.sh` | #703 +9/-0, #697 +9/-0 |
| `supabase/functions/_shared/ai_consumer_bridge/offline_samples_test.ts` | #703 +272/-0, #697 +272/-0 |
| `supabase/functions/_shared/ai_consumer_bridge/types.ts` | #703 +92/-0, #697 +92/-0 |
| `supabase/functions/_shared/ai_gateway/ai_calls_store.ts` | #703 +168/-0, #697 +168/-0 |
| `supabase/functions/_shared/ai_gateway/app_policies.ts` | #703 +197/-0, #697 +197/-0 |
| `supabase/functions/_shared/ai_gateway/authority_port.ts` | #703 +167/-0, #697 +167/-0 |
| `supabase/functions/_shared/ai_gateway/g5_rpc_transport.ts` | #703 +93/-0, #697 +93/-0 |
| `supabase/functions/_shared/ai_gateway/gateway.ts` | #703 +508/-0, #697 +508/-0 |
| `supabase/functions/_shared/ai_gateway/isolation_test.ts` | #703 +94/-0, #697 +94/-0 |
| `supabase/functions/_shared/ai_gateway/policy_registry.ts` | #703 +104/-0, #697 +104/-0 |
| `supabase/functions/_shared/ai_gateway/postona_consult_adapter.ts` | #703 +184/-0, #697 +184/-0 |
| `supabase/functions/_shared/ai_gateway/postona_post_assist.ts` | #703 +275/-0, #697 +275/-0 |
| `supabase/functions/_shared/ai_gateway/postona_post_assist_edge.ts` | #703 +143/-0, #697 +143/-0 |
| `supabase/functions/_shared/ai_gateway/postona_post_assist_mvp.ts` | #703 +115/-0, #697 +115/-0 |
| `supabase/functions/_shared/ai_gateway/recovery.ts` | #703 +217/-0, #697 +217/-0 |
| `supabase/functions/_shared/ai_gateway/runtime.ts` | #703 +118/-0, #697 +118/-0 |
| `supabase/functions/_shared/ai_provider/ambiguous_retry_test.ts` | #703 +322/-0, #697 +322/-0 |
| `supabase/functions/_shared/ai_provider/anthropic_adapter.ts` | #703 +36/-3, #697 +36/-3 |
| `supabase/functions/_shared/ai_provider/anthropic_adapter_test.ts` | #703 +5/-2, #697 +5/-2 |
| `supabase/functions/_shared/ai_provider/anthropic_env_containment_test.ts` | #703 +81/-0, #697 +81/-0 |
| `supabase/functions/_shared/ai_provider/errors.ts` | #703 +30/-20, #697 +30/-20 |
| `supabase/functions/_shared/ai_provider/errors_test.ts` | #703 +82/-4, #697 +82/-4 |
| `supabase/functions/_shared/ai_provider/execute.ts` | #703 +2/-1, #697 +2/-1 |
| `supabase/functions/_shared/ai_provider/execute_test.ts` | #703 +31/-23, #697 +31/-23 |
| `supabase/functions/_shared/ai_provider/isolation_test.ts` | #703 +1504/-53, #697 +1504/-53 |
| `supabase/functions/_shared/ai_provider/ledger_guard.ts` | #703 +44/-1, #697 +44/-1 |
| `supabase/functions/_shared/ai_provider/market_report_primary_test.ts` | #703 +6/-2, #697 +6/-2 |
| `supabase/functions/_shared/ai_provider/mod.ts` | #703 +28/-3, #697 +28/-3 |
| `supabase/functions/_shared/ai_provider/model_catalog.ts` | #703 +26/-0, #697 +26/-0 |
| `supabase/functions/_shared/ai_provider/model_policy.ts` | #703 +262/-0, #697 +262/-0 |
| `supabase/functions/_shared/ai_provider/model_policy_test.ts` | #703 +287/-0, #697 +287/-0 |
| `supabase/functions/_shared/ai_provider/postona_call_store_contract_test.ts` | #703 +260/-0, #697 +260/-0 |
| `supabase/functions/_shared/ai_provider/postona_claude_contract_test.ts` | #703 +288/-0, #697 +288/-0 |
| `supabase/functions/_shared/ai_provider/retry.ts` | #703 +21/-5, #697 +21/-5 |
| `supabase/functions/_shared/ai_provider/types.ts` | #703 +6/-4, #697 +6/-4 |
| `supabase/functions/_shared/brand/vault_account_brand_post_entitlement_test.ts` | #703 +84/-0, #697 +84/-0, #704 +84/-0 |
| `supabase/functions/_shared/postona_reservations/api.ts` | #703 +334/-0, #697 +334/-0, #704 +334/-0 |
| `supabase/functions/_shared/postona_reservations/api_test.ts` | #703 +348/-0, #697 +348/-0, #704 +348/-0 |
| `supabase/functions/_shared/postona_reservations/contract_vectors/single_post_result_vectors.json` | #703 +74/-0, #697 +74/-0, #704 +74/-0 |
| `supabase/functions/_shared/postona_reservations/credential_generation_derivation.ts` | #703 +60/-0, #697 +60/-0, #704 +60/-0 |
| `supabase/functions/_shared/postona_reservations/credential_generation_derivation_test.ts` | #703 +57/-0, #697 +57/-0, #704 +57/-0 |
| `supabase/functions/_shared/postona_reservations/live_adapters_test.ts` | #703 +160/-0, #697 +160/-0, #704 +160/-0 |
| `supabase/functions/_shared/postona_reservations/postgres_bound_delivery_store_test.ts` | #703 +54/-0, #697 +54/-0, #704 +54/-0 |
| `supabase/functions/_shared/postona_reservations/postgres_db.ts` | #703 +104/-0, #697 +104/-0, #704 +104/-0 |
| `supabase/functions/_shared/postona_reservations/postgres_delivery_store.ts` | #703 +120/-0, #697 +120/-0, #704 +120/-0 |
| `supabase/functions/_shared/postona_reservations/postgres_delivery_store_test.ts` | #703 +68/-0, #697 +68/-0, #704 +68/-0 |
| `supabase/functions/_shared/postona_reservations/postgres_driver.ts` | #703 +34/-0, #697 +34/-0, #704 +34/-0 |
| `supabase/functions/_shared/postona_reservations/single_post.ts` | #703 +290/-0, #697 +290/-0, #704 +290/-0 |
| `supabase/functions/_shared/postona_reservations/single_post_contract.ts` | #703 +78/-0, #697 +78/-0, #704 +78/-0 |
| `supabase/functions/_shared/postona_reservations/single_post_contract_test.ts` | #703 +47/-0, #697 +47/-0, #704 +47/-0 |
| `supabase/functions/_shared/postona_reservations/single_post_db.ts` | #703 +82/-0, #697 +82/-0, #704 +82/-0 |
| `supabase/functions/_shared/postona_reservations/single_post_db_test.ts` | #703 +82/-0, #697 +82/-0, #704 +82/-0 |
| `supabase/functions/_shared/postona_reservations/single_post_receipt_contract.ts` | #703 +85/-0, #697 +85/-0, #704 +85/-0 |
| `supabase/functions/_shared/postona_reservations/single_post_receipt_contract_test.ts` | #703 +47/-0, #697 +47/-0, #704 +47/-0 |
| `supabase/functions/_shared/postona_reservations/single_post_test.ts` | #703 +301/-0, #697 +301/-0, #704 +301/-0 |
| `supabase/functions/_shared/postona_reservations/single_post_ui_contract_test.ts` | #703 +263/-0, #697 +263/-0, #704 +263/-0 |
| `supabase/functions/_shared/postona_reservations/supabase_auth.ts` | #703 +69/-0, #697 +69/-0, #704 +69/-0 |
| `supabase/functions/_shared/postona_reservations/threads_api.ts` | #703 +213/-0, #697 +213/-0, #704 +213/-0 |
| `supabase/functions/_shared/postona_reservations/threads_api_test.ts` | #703 +181/-0, #697 +181/-0, #704 +181/-0 |
| `supabase/functions/_shared/postona_reservations/threads_dispatch_prepublish_test.ts` | #703 +219/-0, #697 +219/-0, #704 +219/-0 |
| `supabase/functions/_shared/postona_reservations/threads_dispatch_test.ts` | #703 +317/-0, #697 +317/-0, #704 +317/-0 |
| `supabase/functions/_shared/postona_reservations/threads_postgres_db.ts` | #703 +91/-0, #697 +91/-0, #704 +91/-0 |
| `supabase/functions/_shared/postona_reservations/threads_postgres_db_test.ts` | #703 +85/-0, #697 +85/-0, #704 +85/-0 |
| `supabase/functions/_shared/postona_reservations/worker.ts` | #703 +183/-0, #697 +183/-0, #704 +183/-0 |
| `supabase/functions/_shared/postona_reservations/worker_test.ts` | #703 +260/-0, #697 +260/-0, #704 +260/-0 |
| `supabase/functions/_shared/postona_reservations/x_bound_delivery.ts` | #703 +171/-0, #697 +171/-0, #704 +171/-0 |
| `supabase/functions/_shared/postona_reservations/x_bound_delivery_test.ts` | #703 +156/-0, #697 +156/-0, #704 +156/-0 |
| `supabase/functions/_shared/postona_reservations/x_credential_contract.ts` | #703 +45/-0, #697 +45/-0, #704 +45/-0 |
| `supabase/functions/_shared/postona_reservations/x_credential_contract_test.ts` | #703 +26/-0, #697 +26/-0, #704 +26/-0 |
| `supabase/functions/_shared/postona_reservations/x_credential_generation.ts` | #703 +92/-0, #697 +92/-0, #704 +92/-0 |
| `supabase/functions/_shared/postona_reservations/x_credential_generation_test.ts` | #703 +40/-0, #697 +40/-0, #704 +40/-0 |
| `supabase/functions/_shared/postona_reservations/x_publisher.ts` | #703 +86/-0, #697 +86/-0, #704 +86/-0 |
| `supabase/functions/_shared/postona_reservations/x_publisher_test.ts` | #703 +90/-0, #697 +90/-0, #704 +90/-0 |
| `supabase/functions/_shared/social/g5_owner_epoch_token.ts` | #703 +31/-0, #697 +31/-0, #709 +31/-0 |
| `supabase/functions/_shared/social/g5_owner_epoch_token_test.ts` | #703 +36/-0, #697 +36/-0, #709 +36/-0 |
| `supabase/functions/_shared/social/threads_account_binding.ts` | #703 +247/-0, #697 +247/-0, #709 +247/-0 |
| `supabase/functions/_shared/social/threads_account_binding_test.ts` | #703 +280/-0, #697 +280/-0, #709 +280/-0 |
| `supabase/functions/_shared/social/threads_connect_edge.ts` | #703 +195/-0, #697 +195/-0, #709 +195/-0 |
| `supabase/functions/_shared/social/threads_connect_edge_test.ts` | #703 +181/-0, #697 +181/-0, #709 +181/-0 |
| `supabase/functions/_shared/social/threads_connect_entry.ts` | #703 +96/-0, #697 +96/-0, #709 +96/-0 |
| `supabase/functions/_shared/social/threads_connect_entry_composition_test.ts` | #703 +113/-0, #697 +113/-0, #709 +113/-0 |
| `supabase/functions/_shared/social/threads_connect_entry_test.ts` | #703 +129/-0, #697 +129/-0, #709 +129/-0 |
| `supabase/functions/_shared/social/threads_connect_publish_integration.ts` | #703 +86/-0, #697 +86/-0, #709 +86/-0 |
| `supabase/functions/_shared/social/threads_connect_publish_integration_test.ts` | #703 +129/-0, #697 +129/-0, #709 +129/-0 |
| `supabase/functions/_shared/social/threads_connect_rpc_contract.ts` | #703 +208/-0, #697 +208/-0, #709 +208/-0 |
| `supabase/functions/_shared/social/threads_connect_rpc_contract_test.ts` | #703 +209/-0, #697 +209/-0, #709 +209/-0 |
| `supabase/functions/_shared/social/threads_connect_to_send.ts` | #703 +212/-0, #697 +212/-0, #709 +212/-0 |
| `supabase/functions/_shared/social/threads_connect_to_send_test.ts` | #703 +345/-0, #697 +345/-0, #709 +345/-0 |
| `supabase/functions/_shared/social/threads_disconnect.ts` | #703 +199/-0, #697 +199/-0, #709 +199/-0 |
| `supabase/functions/_shared/social/threads_disconnect_test.ts` | #703 +187/-0, #697 +187/-0, #709 +187/-0 |
| `supabase/functions/_shared/social/threads_manual_publish_fake.ts` | #703 +332/-0, #697 +332/-0, #709 +332/-0 |
| `supabase/functions/_shared/social/threads_provider_cleanup.ts` | #703 +129/-0, #697 +129/-0, #709 +129/-0 |
| `supabase/functions/_shared/social/threads_provider_cleanup_test.ts` | #703 +164/-0, #697 +164/-0, #709 +164/-0 |
| `supabase/functions/_shared/social/threads_publish_contract.ts` | #703 +382/-0, #697 +382/-0, #709 +382/-0 |
| `supabase/functions/_shared/social/threads_publish_contract_test.ts` | #703 +294/-0, #697 +294/-0, #709 +294/-0 |
| `supabase/functions/_shared/social/threads_send_port.ts` | #703 +254/-0, #697 +254/-0, #709 +254/-0 |
| `supabase/functions/_shared/social/threads_send_port_test.ts` | #703 +400/-0, #697 +400/-0, #709 +400/-0 |
| `supabase/functions/_shared/social/threads_token_refresh.ts` | #703 +157/-0, #697 +157/-0, #709 +157/-0 |
| `supabase/functions/_shared/social/threads_token_refresh_test.ts` | #703 +227/-0, #697 +227/-0, #709 +227/-0 |
| `supabase/functions/_shared/x_refresh_db_profile_fence.ts` | #703 +74/-0, #697 +74/-0, #709 +74/-0 |
| `supabase/functions/_shared/x_refresh_db_profile_fence_test.ts` | #703 +98/-0, #697 +98/-0, #709 +98/-0 |
| `supabase/functions/postona-post-assist/index.ts` | #703 +6/-0, #697 +6/-0 |
| `supabase/functions/postona-threads-reservations/http.ts` | #703 +101/-0, #697 +101/-0, #704 +101/-0 |
| `supabase/functions/postona-threads-reservations/http_test.ts` | #703 +78/-0, #697 +78/-0, #704 +78/-0 |
| `supabase/functions/postona-threads-reservations/index.ts` | #703 +8/-0, #697 +8/-0, #704 +8/-0 |
| `supabase/functions/postona-x-approvals/http.ts` | #703 +80/-0, #697 +80/-0, #704 +80/-0 |
| `supabase/functions/postona-x-approvals/http_test.ts` | #703 +37/-0, #697 +37/-0, #704 +37/-0 |
| `supabase/functions/postona-x-approvals/index.ts` | #703 +8/-0, #697 +8/-0, #704 +8/-0 |
| `supabase/functions/postona-x-reservation-worker/http.ts` | #703 +159/-0, #697 +159/-0, #704 +159/-0 |
| `supabase/functions/postona-x-reservation-worker/http_test.ts` | #703 +196/-0, #697 +196/-0, #704 +196/-0 |
| `supabase/functions/postona-x-reservation-worker/index.ts` | #703 +10/-0, #697 +10/-0, #704 +10/-0 |
| `supabase/functions/postona-x-reservations/http.ts` | #703 +99/-0, #697 +99/-0, #704 +99/-0 |
| `supabase/functions/postona-x-reservations/http_test.ts` | #703 +77/-0, #697 +77/-0, #704 +77/-0 |
| `supabase/functions/postona-x-reservations/index.ts` | #703 +8/-0, #697 +8/-0, #704 +8/-0 |
| `supabase/functions/postona-x-single-post/http.ts` | #703 +78/-0, #697 +78/-0, #704 +78/-0 |
| `supabase/functions/postona-x-single-post/http_test.ts` | #703 +48/-0, #697 +48/-0, #704 +48/-0 |
| `supabase/functions/postona-x-single-post/index.ts` | #703 +8/-0, #697 +8/-0, #704 +8/-0 |
| `supabase/functions/social-mobile-account-delete/delete_logic.ts` | #703 +63/-4, #697 +63/-4, #704 +63/-4 |
| `supabase/functions/social-mobile-account-delete/delete_logic_test.ts` | #703 +101/-2, #697 +101/-2, #704 +101/-2 |
| `supabase/functions/social-mobile-account-delete/http.ts` | #703 +2/-0, #697 +2/-0, #704 +2/-0 |
| `supabase/functions/social-mobile-account-delete/x_service_end_contract.ts` | #703 +139/-0, #697 +139/-0, #704 +139/-0 |
| `supabase/functions/social-mobile-account-delete/x_service_end_contract_test.ts` | #703 +110/-0, #697 +110/-0, #704 +110/-0 |
| `supabase/functions/social-mobile-threads-disconnect/http.ts` | #703 +31/-0, #697 +31/-0, #709 +31/-0 |
| `supabase/functions/social-mobile-threads-disconnect/http_test.ts` | #703 +22/-0, #697 +22/-0, #709 +22/-0 |
| `supabase/functions/social-mobile-threads-disconnect/index.ts` | #703 +6/-0, #697 +6/-0, #709 +6/-0 |
| `supabase/functions/social-mobile-threads-publish/http.ts` | #703 +256/-0, #697 +256/-0, #709 +256/-0 |
| `supabase/functions/social-mobile-threads-publish/http_test.ts` | #703 +128/-0, #697 +128/-0, #709 +128/-0 |
| `supabase/functions/social-mobile-threads-publish/index.ts` | #703 +6/-0, #697 +6/-0, #709 +6/-0 |
| `supabase/functions/social-mobile-threads-publish/logic.ts` | #703 +344/-0, #697 +344/-0, #709 +344/-0 |
| `supabase/functions/social-mobile-threads-publish/logic_test.ts` | #703 +202/-0, #697 +202/-0, #709 +202/-0 |
| `supabase/functions/threads-meta-callbacks/http.ts` | #703 +51/-0, #697 +51/-0, #709 +51/-0 |
| `supabase/functions/threads-meta-callbacks/index.ts` | #703 +6/-0, #697 +6/-0, #709 +6/-0 |
| `supabase/functions/threads-oauth-connect-user/deno.json` | #703 +6/-0, #697 +6/-0, #709 +6/-0 |
| `supabase/functions/threads-oauth-connect-user/index.ts` | #703 +5/-0, #697 +5/-0, #709 +5/-0 |
| `supabase/functions/x-oauth-connect-user/index.ts` | #703 +7/-0, #697 +7/-0, #709 +7/-0 |
| `supabase/functions/x-oauth-connect-user/oauth_logic.ts` | #703 +127/-2, #697 +127/-2, #709 +127/-2 |
| `supabase/functions/x-oauth-connect-user/oauth_logic_test.ts` | #703 +1/-1, #697 +1/-1, #709 +1/-1 |
| `supabase/functions/x-oauth-connect-user/oauth_refusal_status_test.ts` | #703 +193/-0, #697 +193/-0, #709 +193/-0 |
| `supabase/functions/x-oauth-connect-user/oauth_t13_403_test.ts` | #703 +95/-0, #697 +95/-0, #709 +95/-0 |
| `supabase/functions/x-test-post/vault_account_auth.ts` | #703 +11/-1, #697 +11/-1, #709 +11/-1 |
| `supabase/functions/x-test-post/vault_account_auth_test.ts` | #703 +82/-0, #697 +82/-0, #709 +82/-0 |
| `supabase/migrations/20261017120000_ai_consumer_call_store.sql` | #703 +760/-0, #697 +760/-0 |
| `supabase/migrations/20261017150000_ai_ledger_user_erasure.sql` | #703 +563/-0, #697 +563/-0 |
| `supabase/migrations/20261020154536_ai_calls_owner_held_rc_guard.sql` | #703 +505/-0, #697 +505/-0 |
| `supabase/tests/ai_account_deletion_cleanup_contract.ts` | #703 +169/-0, #697 +169/-0 |
| `supabase/tests/ai_account_deletion_cleanup_contract_pg_test.ts` | #703 +109/-0, #697 +109/-0 |
| `supabase/tests/ai_account_deletion_cleanup_contract_run.sh` | #703 +55/-0, #697 +55/-0 |
| `supabase/tests/ai_account_deletion_cleanup_contract_test.ts` | #703 +169/-0, #697 +169/-0 |
| `supabase/tests/ai_call_store_maintenance_mock.ts` | #703 +88/-0, #697 +88/-0 |
| `supabase/tests/ai_call_store_maintenance_mock_test.ts` | #703 +75/-0, #697 +75/-0 |
| `supabase/tests/ai_calls_owner_held_rc_guard_rollback.sql` | #703 +120/-0, #697 +120/-0 |
| `supabase/tests/ai_consumer_call_store_behavior.sql` | #703 +423/-0, #697 +423/-0 |
| `supabase/tests/ai_consumer_call_store_bridge_e2e_test.ts` | #703 +307/-0, #697 +307/-0 |
| `supabase/tests/ai_consumer_call_store_digest.sql` | #703 +57/-0, #697 +57/-0 |
| `supabase/tests/ai_consumer_call_store_fixture.sql` | #703 +184/-0, #697 +184/-0 |
| `supabase/tests/ai_consumer_call_store_mutations.sh` | #703 +75/-0, #697 +75/-0 |
| `supabase/tests/ai_consumer_call_store_rollback.sql` | #703 +14/-0, #697 +14/-0 |
| `supabase/tests/ai_consumer_call_store_rollback_preflight.sql` | #703 +39/-0, #697 +39/-0 |
| `supabase/tests/ai_consumer_call_store_run.sh` | #703 +428/-0, #697 +428/-0 |
| `supabase/tests/ai_ledger_user_erasure_behavior.sql` | #703 +451/-0, #697 +451/-0 |
| `supabase/tests/ai_ledger_user_erasure_facts.sql` | #703 +59/-0, #697 +59/-0 |
| `supabase/tests/ai_ledger_user_erasure_fixture.sql` | #703 +213/-0, #697 +213/-0 |
| `supabase/tests/ai_ledger_user_erasure_mutations.sh` | #703 +111/-0, #697 +111/-0 |
| `supabase/tests/ai_ledger_user_erasure_policy_pii_repro.sql` | #703 +33/-0, #697 +33/-0 |
| `supabase/tests/ai_ledger_user_erasure_rollback.sql` | #703 +47/-0, #697 +47/-0 |
| `supabase/tests/ai_ledger_user_erasure_run.sh` | #703 +477/-0, #697 +477/-0 |
| `supabase/tests/common_ai_cross_app_gateway_contract_test.ts` | #703 +426/-0, #697 +426/-0 |
| `supabase/tests/common_ai_cross_app_gateway_reference.ts` | #703 +3/-0, #697 +3/-0 |
| `supabase/tests/common_ai_gateway_app_authority_e2e_test.ts` | #703 +380/-0, #697 +380/-0 |
| `supabase/tests/common_ai_gateway_app_authority_pg_run.sh` | #703 +67/-0, #697 +67/-0 |
| `supabase/tests/common_ai_gateway_app_authority_pg_test.ts` | #703 +171/-0, #697 +171/-0 |
| `supabase/tests/common_ai_gateway_busy_aba_offline_test.ts` | #703 +408/-0, #697 +408/-0 |
| `supabase/tests/common_ai_gateway_callstore_pg_run.sh` | #703 +67/-0, #697 +67/-0 |
| `supabase/tests/common_ai_gateway_callstore_pg_test.ts` | #703 +489/-0, #697 +489/-0 |
| `supabase/tests/common_ai_gateway_conformance_test.ts` | #703 +572/-0, #697 +572/-0 |
| `supabase/tests/common_ai_gateway_edge_preflight.ts` | #703 +243/-0, #697 +243/-0 |
| `supabase/tests/common_ai_gateway_fence_review_pg_test.ts` | #703 +255/-0, #697 +255/-0 |
| `supabase/tests/common_ai_gateway_g5_compat_test.ts` | #703 +310/-0, #697 +310/-0 |
| `supabase/tests/common_ai_gateway_legacy_fence_test.ts` | #703 +142/-0, #697 +142/-0 |
| `supabase/tests/common_ai_gateway_lost_reserve_pg_test.ts` | #703 +98/-0, #697 +98/-0 |
| `supabase/tests/common_ai_gateway_owner_held_contract_pg_test.ts` | #703 +308/-0, #697 +308/-0 |
| `supabase/tests/common_ai_gateway_owner_held_fake.ts` | #703 +190/-0, #697 +190/-0 |
| `supabase/tests/common_ai_gateway_owner_held_fixture.ts` | #703 +296/-0, #697 +296/-0 |
| `supabase/tests/common_ai_gateway_owner_held_isolation_baseline_pg_test.ts` | #703 +39/-0, #697 +39/-0 |
| `supabase/tests/common_ai_gateway_owner_held_isolation_fence_pg_test.ts` | #703 +76/-0, #697 +76/-0 |
| `supabase/tests/common_ai_gateway_owner_held_isolation_guard_pg_test.ts` | #703 +68/-0, #697 +68/-0 |
| `supabase/tests/common_ai_gateway_owner_held_ledger_pg_test.ts` | #703 +187/-0, #697 +187/-0 |
| `supabase/tests/common_ai_gateway_owner_held_offline_test.ts` | #703 +192/-0, #697 +192/-0 |
| `supabase/tests/common_ai_gateway_owner_held_rc_guard_migration_pg_test.ts` | #703 +480/-0, #697 +480/-0 |
| `supabase/tests/common_ai_gateway_post_assist_edge_test.ts` | #703 +292/-0, #697 +292/-0 |
| `supabase/tests/common_ai_gateway_post_assist_g5_48_pg_run.sh` | #703 +108/-0, #697 +108/-0 |
| `supabase/tests/common_ai_gateway_post_assist_g5_48_pg_test.ts` | #703 +363/-0, #697 +363/-0 |
| `supabase/tests/common_ai_gateway_post_assist_mvp_test.ts` | #703 +198/-0, #697 +198/-0 |
| `supabase/tests/common_ai_gateway_post_assist_test.ts` | #703 +185/-0, #697 +185/-0 |
| `supabase/tests/common_ai_gateway_postona_consult_pg_run.sh` | #703 +67/-0, #697 +67/-0 |
| `supabase/tests/common_ai_gateway_postona_consult_pg_test.ts` | #703 +184/-0, #697 +184/-0 |
| `supabase/tests/common_ai_gateway_postona_consult_test.ts` | #703 +385/-0, #697 +385/-0 |
| `supabase/tests/common_ai_gateway_r1_r2_corrective_pg_test.ts` | #703 +131/-0, #697 +131/-0 |
| `supabase/tests/common_ai_gateway_r1_v1_consumer_contract_test.ts` | #703 +337/-0, #697 +337/-0 |
| `supabase/tests/common_ai_gateway_r1_v1_failclosed_extension_test.ts` | #703 +272/-0, #697 +272/-0 |
| `supabase/tests/common_ai_gateway_recovery_pg_run.sh` | #703 +70/-0, #697 +70/-0 |
| `supabase/tests/common_ai_gateway_recovery_pg_test.ts` | #703 +218/-0, #697 +218/-0 |
| `supabase/tests/common_ai_gateway_recovery_test.ts` | #703 +175/-0, #697 +175/-0 |
| `supabase/tests/common_ai_gateway_restart_race_pg_run.sh` | #703 +106/-0, #697 +106/-0 |
| `supabase/tests/common_ai_gateway_restart_race_pg_test.ts` | #703 +270/-0, #697 +270/-0 |
| `supabase/tests/common_ai_gateway_restart_race_support.ts` | #703 +159/-0, #697 +159/-0 |
| `supabase/tests/common_ai_gateway_restart_race_worker.ts` | #703 +308/-0, #697 +308/-0 |
| `supabase/tests/common_ai_gateway_runtime_pg_run.sh` | #703 +67/-0, #697 +67/-0 |
| `supabase/tests/common_ai_gateway_runtime_pg_test.ts` | #703 +224/-0, #697 +224/-0 |
| `supabase/tests/common_ai_gateway_runtime_test.ts` | #703 +530/-0, #697 +530/-0 |
| `supabase/tests/fixtures/g5_verdict_v1_rpc_samples.json` | #703 +566/-0, #697 +566/-0 |
| `supabase/tests/fixtures/g6_24_provider_isolation/provider_isolation_g6.patch` | #703 +98/-0, #697 +98/-0 |
| `supabase/tests/fixtures/g6_26_local_edge/postona-post-assist-localtest/index.ts` | #703 +30/-0, #697 +30/-0 |
| `supabase/tests/postona_consult_shared_provider_seam.ts` | #703 +290/-0, #697 +290/-0 |
| `supabase/tests/postona_consult_shared_provider_seam_pg_test.ts` | #703 +190/-0, #697 +190/-0 |
| `supabase/tests/postona_consult_shared_provider_seam_run.sh` | #703 +55/-0, #697 +55/-0 |
| `supabase/tests/postona_consult_shared_provider_seam_test.ts` | #703 +339/-0, #697 +339/-0 |
| `supabase/tests/postona_g4_credential_verdict_x_behavior.sql` | #703 +137/-0, #697 +137/-0, #709 +137/-0 |
| `supabase/tests/postona_g4_oauth_local_stack/g4ls-threads-connect/index.ts` | #703 +54/-0, #697 +54/-0, #709 +54/-0 |
| `supabase/tests/postona_g4_oauth_local_stack/g4ls-threads-disconnect/index.ts` | #703 +14/-0, #697 +14/-0, #709 +14/-0 |
| `supabase/tests/postona_g4_oauth_local_stack/g4ls-x-connect/index.ts` | #703 +15/-0, #697 +15/-0, #709 +15/-0 |
| `supabase/tests/postona_g4_oauth_local_stack/lib.ts` | #703 +64/-0, #697 +64/-0, #709 +64/-0 |
| `supabase/tests/postona_g4_oauth_local_stack/run.sh` | #703 +177/-0, #697 +177/-0, #709 +177/-0 |
| `supabase/tests/postona_g4_oauth_state_replay_offline_qa.mjs` | #703 +145/-0, #697 +145/-0, #709 +145/-0 |
| `supabase/tests/postona_g4_personal_workspace_oauth_offline_qa.mjs` | #703 +236/-0, #697 +236/-0, #709 +236/-0 |
| `supabase/tests/postona_g4_s1f1_callback_boundary_offline_qa.mjs` | #703 +165/-0, #697 +165/-0, #709 +165/-0 |
| `supabase/tests/postona_g4_threads_bridge_flow.smoke.ts` | #703 +354/-0, #697 +354/-0, #709 +354/-0 |
| `supabase/tests/postona_g4_threads_entry_recheck_behavior.sql` | #703 +56/-0, #697 +56/-0, #709 +56/-0 |
| `supabase/tests/postona_g4_threads_entry_recheck_run.sh` | #703 +213/-0, #697 +213/-0, #709 +213/-0 |
| `supabase/tests/postona_g4_threads_person_session_behavior.sql` | #703 +75/-0, #697 +75/-0, #709 +75/-0 |
| `supabase/tests/postona_g4_threads_person_session_claims.sql` | #703 +12/-0, #697 +12/-0, #709 +12/-0 |
| `supabase/tests/postona_g4_x_oauth_app_flow_run.sh` | #703 +177/-0, #697 +177/-0, #709 +177/-0 |
| `supabase/tests/postona_g4_x_oauth_dependency_guard_run.sh` | #703 +203/-0, #697 +203/-0, #709 +203/-0 |
| `supabase/tests/postona_g4_x_oauth_personal_epoch_behavior.sql` | #703 +265/-0, #697 +265/-0, #709 +265/-0 |
| `supabase/tests/postona_g4_x_oauth_personal_epoch_run.sh` | #703 +169/-0, #697 +169/-0, #709 +169/-0 |
| `supabase/tests/postona_g4_x_oauth_personal_epoch_world.sql` | #703 +96/-0, #697 +96/-0, #709 +96/-0 |
| `supabase/tests/postona_g4_x_oauth_personal_mvp_build.py` | #703 +125/-0, #697 +125/-0, #709 +125/-0 |
| `supabase/tests/postona_g4_x_oauth_preexchange_behavior.sql` | #703 +126/-0, #697 +126/-0, #709 +126/-0 |
| `supabase/tests/postona_g4_x_oauth_preexchange_run.sh` | #703 +132/-0, #697 +132/-0, #709 +132/-0 |
| `supabase/tests/postona_g4_x_oauth_product_wiring_behavior.sql` | #703 +176/-0, #697 +176/-0, #709 +176/-0 |
| `supabase/tests/postona_g4_x_oauth_product_wiring_run.sh` | #703 +170/-0, #697 +170/-0, #709 +170/-0 |
| `supabase/tests/postona_g4_x_oauth_product_wiring_shape.sql` | #703 +31/-0, #697 +31/-0, #709 +31/-0 |
| `supabase/tests/postona_g4_x_oauth_t13_run.sh` | #703 +207/-0, #697 +207/-0, #709 +207/-0 |
| `supabase/tests/postona_g4_x_oauth_user_flow_behavior.sql` | #703 +123/-0, #697 +123/-0, #709 +123/-0 |
| `supabase/tests/postona_g4_x_oauth_user_flow_run.sh` | #703 +123/-0, #697 +123/-0, #709 +123/-0 |
| `supabase/tests/postona_personal_auth_bundle_build.py` | #703 +156/-0, #696 +156/-0, #697 +156/-0 |
| `supabase/tests/postona_personal_auth_bundle_entrypoints_pg_test.ts` | #703 +173/-0, #696 +173/-0, #697 +173/-0 |
| `supabase/tests/postona_personal_auth_bundle_pg_run.sh` | #703 +113/-0, #696 +113/-0, #697 +113/-0 |
| `supabase/tests/postona_personal_auth_bundle_pg_test.ts` | #703 +152/-0, #696 +152/-0, #697 +152/-0 |
| `supabase/tests/postona_personal_auth_bundle_verify.py` | #703 +45/-0, #696 +45/-0, #697 +45/-0 |
| `supabase/tests/postona_personal_auth_consumer_alignment_pg_run.sh` | #703 +103/-0, #696 +103/-0, #697 +103/-0 |
| `supabase/tests/postona_personal_auth_consumer_alignment_pg_test.ts` | #703 +271/-0, #696 +271/-0, #697 +271/-0 |
| `supabase/tests/postona_personal_auth_consumer_batch_pg_run.sh` | #703 +109/-0, #696 +109/-0, #697 +109/-0 |
| `supabase/tests/postona_personal_auth_consumer_batch_pg_test.ts` | #703 +198/-0, #696 +198/-0, #697 +198/-0 |
| `supabase/tests/postona_personal_auth_migration_build.py` | #703 +99/-0, #696 +99/-0, #697 +99/-0 |
| `supabase/tests/postona_personal_auth_migration_pg_run.sh` | #703 +78/-0, #696 +78/-0, #697 +78/-0 |
| `supabase/tests/postona_personal_auth_migration_pg_test.ts` | #703 +106/-0, #696 +106/-0, #697 +106/-0 |
| `supabase/tests/postona_personal_media_box_local_test.ts` | #703 +919/-0, #696 +919/-0, #697 +919/-0 |
| `supabase/tests/postona_personal_mvp_auth_build.py` | #703 +222/-0, #696 +222/-0, #697 +222/-0 |
| `supabase/tests/postona_personal_mvp_auth_pg_run.sh` | #703 +93/-0, #696 +93/-0, #697 +93/-0 |
| `supabase/tests/postona_personal_mvp_auth_pg_test.ts` | #703 +463/-0, #696 +463/-0, #697 +463/-0 |
| `supabase/tests/postona_personal_mvp_release_pg_run.sh` | #703 +126/-0, #696 +126/-0, #697 +126/-0 |
| `supabase/tests/postona_personal_mvp_release_pg_test.ts` | #703 +354/-0, #696 +354/-0, #697 +354/-0 |
| `supabase/tests/postona_personal_workspace_local_test.ts` | #703 +1328/-0, #696 +1328/-0, #697 +1328/-0 |
| `supabase/tests/postona_post_assist_client_contract_test.ts` | #703 +198/-0, #697 +198/-0 |
| `supabase/tests/postona_post_assist_client_reference.ts` | #703 +126/-0, #697 +126/-0 |
| `supabase/tests/postona_post_assist_g5_pin_local_run.sh` | #703 +159/-0, #697 +159/-0 |
| `supabase/tests/postona_post_assist_g5_pin_local_test.ts` | #703 +300/-0, #697 +300/-0 |
| `supabase/tests/postona_post_assist_local_edge_run.sh` | #703 +156/-0, #697 +156/-0 |
| `supabase/tests/postona_post_assist_local_edge_test.ts` | #703 +313/-0, #697 +313/-0 |
| `supabase/tests/postona_threads_binding_custody_behavior.sql` | #703 +240/-0, #697 +240/-0, #709 +240/-0 |
| `supabase/tests/postona_threads_binding_epoch_behavior.sql` | #703 +357/-0, #697 +357/-0, #709 +357/-0 |
| `supabase/tests/postona_threads_binding_epoch_collision.mjs` | #703 +196/-0, #697 +196/-0, #709 +196/-0 |
| `supabase/tests/postona_threads_binding_epoch_run.sh` | #703 +502/-0, #697 +502/-0, #709 +502/-0 |
| `supabase/tests/postona_threads_cleanup_behavior.sql` | #703 +224/-0, #697 +224/-0, #709 +224/-0 |
| `supabase/tests/postona_threads_cleanup_fixture.sql` | #703 +94/-0, #697 +94/-0, #709 +94/-0 |
| `supabase/tests/postona_threads_cleanup_run.sh` | #703 +177/-0, #697 +177/-0, #709 +177/-0 |
| `supabase/tests/postona_threads_connect_fingerprint_behavior.sql` | #703 +118/-0, #697 +118/-0, #709 +118/-0 |
| `supabase/tests/postona_threads_connect_fingerprint_run.sh` | #703 +390/-0, #697 +390/-0, #709 +390/-0 |
| `supabase/tests/postona_threads_connect_smoke_run.sh` | #703 +47/-0, #697 +47/-0, #709 +47/-0 |
| `supabase/tests/postona_threads_credential_composition_behavior.sql` | #703 +297/-0, #697 +297/-0, #709 +297/-0 |
| `supabase/tests/postona_threads_credential_composition_run.sh` | #703 +264/-0, #697 +264/-0, #709 +264/-0 |
| `supabase/tests/postona_threads_disconnect_behavior.sql` | #703 +320/-0, #697 +320/-0, #709 +320/-0 |
| `supabase/tests/postona_threads_disconnect_run.sh` | #703 +194/-0, #697 +194/-0, #709 +194/-0 |
| `supabase/tests/postona_threads_integration_run.sh` | #703 +140/-0, #697 +140/-0, #709 +140/-0 |
| `supabase/tests/postona_threads_lease_binding_behavior.sql` | #703 +134/-0, #697 +134/-0, #709 +134/-0 |
| `supabase/tests/postona_threads_lease_binding_run.sh` | #703 +384/-0, #697 +384/-0, #709 +384/-0 |
| `supabase/tests/postona_threads_lease_invalidation_behavior.sql` | #703 +80/-0, #697 +80/-0, #709 +80/-0 |
| `supabase/tests/postona_threads_lease_invalidation_legacy_patch.py` | #703 +82/-0, #697 +82/-0, #709 +82/-0 |
| `supabase/tests/postona_threads_lease_invalidation_run.sh` | #703 +402/-0, #697 +402/-0, #709 +402/-0 |
| `supabase/tests/postona_threads_meta_callback_contract_test.ts` | #703 +290/-0, #697 +290/-0, #709 +290/-0 |
| `supabase/tests/postona_threads_oauth_behavior.sql` | #703 +584/-0, #697 +584/-0, #709 +584/-0 |
| `supabase/tests/postona_threads_oauth_mock_t13_fixture.sql` | #703 +75/-0, #697 +75/-0, #709 +75/-0 |
| `supabase/tests/postona_threads_oauth_run.sh` | #703 +415/-0, #697 +415/-0, #709 +415/-0 |
| `supabase/tests/postona_threads_oauth_test_fixture.sql` | #703 +53/-0, #697 +53/-0, #709 +53/-0 |
| `supabase/tests/postona_threads_publish_behavior.sql` | #703 +442/-0, #697 +442/-0, #709 +442/-0 |
| `supabase/tests/postona_threads_publish_fixture.sql` | #703 +125/-0, #697 +125/-0, #709 +125/-0 |
| `supabase/tests/postona_threads_publish_run.sh` | #703 +219/-0, #697 +219/-0, #709 +219/-0 |
| `supabase/tests/postona_threads_release_behavior.sql` | #703 +335/-0, #697 +335/-0, #709 +335/-0 |
| `supabase/tests/postona_threads_release_fixture.sql` | #703 +183/-0, #697 +183/-0, #709 +183/-0 |
| `supabase/tests/postona_threads_release_run.sh` | #703 +312/-0, #697 +312/-0, #709 +312/-0 |
| `supabase/tests/postona_threads_rotation_behavior.sql` | #703 +263/-0, #697 +263/-0, #709 +263/-0 |
| `supabase/tests/postona_threads_rotation_cas_behavior.sql` | #703 +148/-0, #697 +148/-0, #709 +148/-0 |
| `supabase/tests/postona_threads_rotation_cas_collision.mjs` | #703 +98/-0, #697 +98/-0, #709 +98/-0 |
| `supabase/tests/postona_threads_rotation_cas_run.sh` | #703 +256/-0, #697 +256/-0, #709 +256/-0 |
| `supabase/tests/postona_threads_rotation_fixture.sql` | #703 +106/-0, #697 +106/-0, #709 +106/-0 |
| `supabase/tests/postona_threads_rotation_run.sh` | #703 +423/-0, #697 +423/-0, #709 +423/-0 |
| `supabase/tests/postona_threads_t13_behavior.sql` | #703 +258/-0, #697 +258/-0, #709 +258/-0 |
| `supabase/tests/postona_threads_t13_cleanup_lease.sql` | #703 +133/-0, #697 +133/-0, #709 +133/-0 |
| `supabase/tests/postona_threads_t13_fixture.sql` | #703 +212/-0, #697 +212/-0, #709 +212/-0 |
| `supabase/tests/postona_threads_t13_run.sh` | #703 +360/-0, #697 +360/-0, #709 +360/-0 |
| `supabase/tests/postona_threads_token_digest_behavior.sql` | #703 +128/-0, #697 +128/-0, #709 +128/-0 |
| `supabase/tests/postona_threads_token_digest_run.sh` | #703 +405/-0, #697 +405/-0, #709 +405/-0 |
| `supabase/tests/postona_threads_token_read_toctou_barrier.sql` | #703 +49/-0, #697 +49/-0, #709 +49/-0 |
| `supabase/tests/postona_threads_token_read_toctou_run.sh` | #703 +414/-0, #697 +414/-0, #709 +414/-0 |
| `supabase/tests/postona_workspace_ownership_lock_run.sh` | #703 +80/-0, #696 +80/-0, #697 +80/-0 |
| `supabase/tests/postona_workspace_ownership_lock_test.ts` | #703 +310/-0, #696 +310/-0, #697 +310/-0 |

## main側の変更との重複

各PRのmerge-baseに対するmain側の変更との共通パス。
- #703 0件（なし）
- #696 0件（なし）
- #697 0件（なし）
- #709 0件（なし）
- #704 0件（なし）
