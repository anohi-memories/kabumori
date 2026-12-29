# POSTONA M7 本番導入順の調査

**PRODUCTION_NO_GO。** これは適用候補の順序と停止条件の文書。Gitの固定ソースとH2途中報告を照合し、初版は文書調査のみ。設計95の追試は隔離PG17で実施（本番未確認）。前回の [rollout-inventory.md](rollout-inventory.md) は01〜14の出所と試験環境の内訳。設計73 v1.0。第3候補はちゃが承認し、12/24 18:31に `postona/trunk`（`d2cbff0cf2ef0fccfce471f0a283aa6bf4e178c2`）へ統合済み。第4候補は `ca5173a099a56c21a8b9bc2c53d6c13fcb301b01`（[H3への固定通知](https://github.com/anohi-memories/kabumori/issues/330)）。受入・本番許可は別判定。[Mac内の通し試験](../../../supabase/tests/postona_local_journey/README.md)。

| 参照 | 固定値 |
| --- | --- |
| main | `6ddb725c47fda021e2648b265d787a9dcd24eeae` |
| H4の01〜15と入口 | `0d2f89731740b9e1310d5cdaba80f8f55f87f61c`。15の導入コミットは `3d3904bffddf58dfa77b9186e5f1520f7185f1b2` |
| 16 | `022ca9577cec58d4cea758b9c8953457c5b440ff`（H2） |
| G5退会・G6前提SQLの参照（17は下のH1版） | `ac9e33aa19a8c055edf83119cf731541160b6ce6`（H1）。G5の基準 `21a5cad4b71de63265db8517da93c6efc60cdde8` |
| G4/G3、個人MVPの前提 | W-G4R固定 `b6efb9940d51643f486427bffcf9ceeb40ae1c09`、`4c97140a6f1f2e09da387ec66cf234633d9afdd0` |
| 17・退会の前提 | `34b71db80030fb9f10377b0b2e547b0c9602297c`（H1）。16は上の固定版と同一 |
| 18・新account-delete | `ec7d2ca8357a4542844b081a7ae2731c65c6dd7f`（[H2の途中報告](https://github.com/anohi-memories/kabumori/issues/329#issuecomment-8027802030)）。初版 `f4456c2105aca24cf551386a0458f63839d24925` から導入時の返答と復元時の照合値を変更 |
| アプリ | `fad6e26f18101b8194aea13a61eb9ea2e7435cf6`（H5、画面変更は `dfc8984a` まで）。旧版の比較は `ac9e33aa` |
| 設計70 v1.1 | SHA256 `514037fd1d688b299605b3ec7de2acbb2dd8b11eaf63178a4b1aa796b36b46be` |
| 設計65 v1.0 | SHA256 `21427cf28de0a802eb0c4560644bf1f0adf2073213f357465f5bd12aec94191e` |
| 予約の追加（設計95 §2） | `fa0547ef367746d668e478a0e322c32781e7c483`。予約の正本は `candidates/postona_reservations_rollout/MANIFEST.tsv` |

## 1. 順序表

**105段**。実在するSQL 99本（固定mainに同一31本、未収録68本）と、読取り/管理/GAP/切替前提の6段。候補01〜18はすべてmain未収録。ファイルは `supabase/` からの相対パス、末尾の短縮値は上の固定参照のコミット。下る列の `down/` は同じ候補ディレクトリ内。**◆は共有表・関数・権限への変更、または共有変更を管理する段**。◆以外でも共通owner/権限、Vault、台帳の既存契約は照合する。

番号は依存を満たす一案。main収録は本番適用を意味しない。履歴と実定義が一致した段は再実行せず再利用する。履歴のみ一致、定義のみ一致、部分適用、owner・ACL・MD5不一致では停止し、各所有者が正式な前方差分を決める。とくに既存かぶモリのmigrationをこの表の番号順に再適用しない。試験のW-G4R順は本番順ではない。台帳のような独立する列の先行は所有者間で調整可能。切替の互換性で段を分割して公開できない箇所は§3に記す。

| 段 | ファイルと固定commit | main収録 | 先に必要な表・関数・役 | 適用後の確認 | 戻し方 | 戻せなくなる時点 |
| --- | --- | --- | --- | --- | --- | --- |
| 01 | 事前の読取りと記録（§5、友也さん・ちゃ両者の許可待ち） | 適用なし | 固定候補、承認対象、読取り専用の権限 | 第1段で基礎6表と投稿4表の定義を非公開保存・検査。許可済みの件数だけ第2段へ | 照合で終了 | 欠落・不一致・検査停止は担当に戻す |
| 02 ◆ | Supabase管理基盤（正式DDLの代用不可） | 管理 | PG17相当の構文、Auth/Storage/Vault、管理role | auth.users/identities/sessions/uid、Vault API、pgcrypto、pg_cron有無をメタデータで確認 | 既存基盤保持。配置差は管理担当判断 | 拡張移設、Authユーザー削除、資格書換は自動復元不可 |
| 03 ◆ | 本番で共有基礎6表の形を読んで記録してから正式定義を決定 | GAP | 01の記録、管理基盤、正規作成元 | brands / brand_settings / social_accounts / social_account_oauth_states / daily_content_plans / published_content_fingerprints の列・所有者・制約・索引・権限・RLS・トリガー | 既存表を保持し承認済み差分のみ別設計 | 既存帰属変更・接続／設定消失は不可逆 |
| 04 ◆ | `migrations/20260828203000_create_post_scheduler.sql` @ `6ddb725c` | 有・同一 | 管理schema・公開ロール | scheduled_posts、posting_windows、post_execution_logs と既存planner | 正常な既存段は保持。差異は担当の前方修正 | 既存予約・履歴を使う前後 |
| 05 ◆ | `migrations/20260901061217_add_kabumori_mvp_tables.sql` @ `6ddb725c` | 有・同一 | auth.users | profiles・既存かぶモリデータのFK/owner | 正常な既存段は保持。差異は担当の前方修正 | 既存プロフィール作成後 |
| 06 ◆ | `migrations/20260901064201_add_admin_dashboard_access.sql` @ `6ddb725c` | 有・同一 | auth users・かぶモリ基礎 | admin_users・管理権限の既存挙動 | 正常な既存段は保持。差異は担当の前方修正 | 運用中の管理権限を巻き戻さない |
| 07 ◆ | `migrations/20260903120000_add_publish_claims.sql` @ `6ddb725c` | 有・同一 | 投稿scheduler | publish_claimsの既存unique/owner | 正常な既存段は保持。差異は担当の前方修正 | claim・投稿済み履歴がある時点 |
| 08 ◆ | 本番で投稿4表の形を読んで記録してから帰属を決定 | GAP | 01の記録、共有基礎、scheduler、publish_claims | scheduled_posts / posting_windows / publish_claims / post_execution_logs のbrand_id、FK・3本のbrand別一意索引・旧制約・NULL。重複と既存行の帰属は別承認 | 既存列と行を維持。正規追加分のみdown検討 | ブランド別重複許容・帰属変更後は自動復元不可 |
| 09 ◆ | `migrations/20260918120000_social_mobile_brand_memberships.sql` @ `6ddb725c` | 有・同一 | brands、auth.users | brand_membershipsのFK/RLS、ownerの一意性 | 正常な既存段は保持。差異は担当の前方修正 | membership作成後 |
| 10 ◆ | `migrations/20260919120000_social_mobile_x_oauth_onboarding.sql` @ `6ddb725c` | 有・同一 | Auth/Vault、brands・memberships・OAuth状態 | X workspace・OAuth開始/完了の既存契約 | 正常な既存段は保持。差異は担当の前方修正 | OAuth許可/資格の発行・書換後 |
| 11 ◆ | `migrations/20260922003101_social_mobile_x_oauth_reconnect_preserve_verified.sql` @ `6ddb725c` | 有・同一 | X OAuth onboardingとsocial_accounts | 既存verified維持、再接続と状態の整合 | 正常な既存段は保持。差異は担当の前方修正 | 資格/世代更新後 |
| 12 ◆ | `migrations/20260922045046_social_mobile_content_settings_candidate.sql` @ `6ddb725c` | 有・同一 | brands/brand_settingsの正式baseline | social_mobile_content_settingsの初期表とRLS | 正常な既存段は保持。差異は担当の前方修正 | brand設定を書いた後 |
| 13 ◆ | `migrations/20260923102327_x_autopost_phase0_brand_scoped_uniqueness.sql` @ `6ddb725c` | 有・同一 | 3本の有効なbrand-scope unique、共有4列 | 競合キーがbrand単位、旧global UNIQUEと依存を照合 | 正常な既存段は保持。差異は担当の前方修正 | 新旧制約で許容集合が異なる。別brand重複作成後 |
| 14 ◆ | `migrations/20260923120000_social_mobile_history_access_token_reader.sql` @ `6ddb725c` | 有・同一 | X本人workspace/Vault・認証権限 | 履歴用資格読取の本人境界・既存ACL | 正常な既存段は保持。差異は担当の前方修正 | 既存X履歴の利用開始後 |
| 15 ◆ | `migrations/20260924023133_x_autopost_phase1b_account_bound_queue.sql` @ `6ddb725c` | 有・同一 | brand別queue、X social account、scheduled_posts | Phase 1B account-bound claim・従来queue互換 | 正常な既存段は保持。差異は担当の前方修正 | 既存claim/投稿進行中 |
| 16 ◆ | `migrations/20260924100000_ensure_my_profile.sql` @ `6ddb725c` | 有・同一 | profiles、認証済みrole | ensure_my_profileの本人性・戻り型 | 正常な既存段は保持。差異は担当の前方修正 | 新規profile・関連データ作成後 |
| 17 ◆ | `migrations/20260924160000_x_autopost_phase1d_claim_domain_partition.sql` @ `6ddb725c` | 有・同一 | Phase 1B・共有post queue | 旧/新claim領域と二重取得防止 | 正常な既存段は保持。差異は担当の前方修正 | claim/処理受付後 |
| 18 ◆ | `migrations/20260924170000_x_autopost_phase1e_claim_bound_credential_reader.sql` @ `6ddb725c` | 有・同一 | 1B/1Dのclaim・Vault | 1Eのclaim-bound credential reader、旧X境界 | 正常な既存段は保持。差異は担当の前方修正 | 資格発行・送信開始後 |
| 19 ◆ | `migrations/20260924180000_x_autopost_phase1f_atomic_completion.sql` @ `6ddb725c` | 有・同一 | 旧worker、claim、fingerprint表 | 原子的完了とread-back、既存冪等性 | 正常な既存段は保持。差異は担当の前方修正 | 投稿完了・記録済み |
| 20 ◆ | `migrations/20260925090000_x_autopost_phase1g_multistep_completion.sql` @ `6ddb725c` | 有・同一 | 1F・provider steps/attempt | 複数stepの記録、二重送信なし | 正常な既存段は保持。差異は担当の前方修正 | provider step発行後 |
| 21 ◆ | `migrations/20260925120000_x_autopost_phase1h_dispatch_resume.sql` @ `6ddb725c` | 有・同一 | 1G・attempt/stepの状態 | dispatch resume、結果不明の再送防止 | 正常な既存段は保持。差異は担当の前方修正 | provider送信または復旧受付済み |
| 22 ◆ | `migrations/20260925140000_x_account_credential_refresh_core.sql` @ `6ddb725c` | 有・同一 | social_accounts/Vault・確認済みX | X refresh state、owner/lease shape | 正常な既存段は保持。差異は担当の前方修正 | 既存refresh受付・資格置換後 |
| 23 ◆ | `migrations/20260925150000_x_autopost_phase1i_account_refresh.sql` @ `6ddb725c` | 有・同一 | 1H・refresh core・credential reader | X account refreshとclaim再確認、旧worker回帰 | 正常な既存段は保持。差異は担当の前方修正 | refresh/投稿実行後 |
| 24 ◆ | `migrations/20260926032054_x_account_refresh_rollout_authority.sql` @ `6ddb725c` | 有・同一 | X refresh coreと管理判定 | rollout authority、off・pilot・旧worker | 正常な既存段は保持。差異は担当の前方修正 | rollout状態更新・資格置換後 |
| 25 ◆ | `migrations/20260928160000_social_mobile_account_deletion_candidate.sql` @ `6ddb725c` | 有・同一 | 共通基礎、Workspace、Vault、X refresh二表 | 旧sagaのscope/acquire/hold/purge/finalize、元のdelete lease | 正常な既存段は保持。差異は担当の前方修正 | 資格revoke・workspace/ログイン削除後 |
| 26 ◆ | `migrations/20261001150000_common_account_lifecycle_foundation.sql` @ `6ddb725c` | 有・同一 | 旧sagaのsubject、Auth/Storage、profiles | common_accounts、entitlements、lifecycle operation、lock、backfill前提 | 正常な既存段は保持。差異は担当の前方修正 | 状態・履歴作成／ログイン等の実消去後 |
| 27 ◆ | `migrations/20261003090000_social_mobile_publish_permission_boundary.sql` @ `6ddb725c` | 有・同一 | 旧X workspace・投稿共有列 | POSTONA publish permissionの範囲・既存株モリ経路 | 正常な既存段は保持。差異は担当の前方修正 | 既存の権限判断/送信が切替済み |
| 28 ◆ | `migrations/20261003120000_social_mobile_content_settings_hardening.sql` @ `6ddb725c` | 有・同一 | social_mobile_content_settings初期表 | G4/Stage3Bに必要な設定ACL・型 | 正常な既存段は保持。差異は担当の前方修正 | 既存が新制約・設定を利用後 |
| 29 ◆ | `migrations/20261006160000_vault_account_brand_post_completion.sql` @ `6ddb725c` | 有・同一 | X queue/claim・公開fingerprint・共有列 | Vault-backedブランド投稿の原子的完了 | 正常な既存段は保持。差異は担当の前方修正 | 既送信結果・履歴の書込後 |
| 30 ◆ | `migrations/20261006160100_social_mobile_publish_settings_reader.sql` @ `6ddb725c` | 有・同一 | content settingsと既存Stage3の本人判定 | 設定読取RPC、旧Xのbrand経路と範囲 | 正常な既存段は保持。差異は担当の前方修正 | 実利用の互換性が失われた時点 |
| 31 ◆ | `migrations/20261006160200_x_account_publish_authority.sql` @ `6ddb725c` | 有・同一 | 06160000・06160100、brand_settings、refresh rollout | 本物のStage3B authorityとcheck/set、株モリ/AI Lab既存分岐 | 正常な既存段は保持。差異は担当の前方修正 | 権限開閉・実送信後 |
| 32 ◆ | `migrations/20261006230000_common_account_service_start_intent.sql` @ `6ddb725c` | 有・同一 | G5 Phase 1、profilesとAuth | start/reactivate の意図、旧caller互換 | 正常な既存段は保持。差異は担当の前方修正 | 利用権の開設/再開後 |
| 33 ◆ | `migrations/20261007150000_postona_social_accounts_multi_provider.sql` @ `6ddb725c` | 有・同一 | 管理catalogの既存X限定 social_accounts、型/default/ACL | X互換とThreads/Instagramの拘束、owner guard | 正常な既存段は保持。差異は担当の前方修正 | X以外の行・資格を作った後 |
| 34 ◆ | `migrations/20261009120000_common_account_deletion_completion.sql` @ `6ddb725c` | 有・同一 | G5 Phase 1/2、Auth/Storage、旧RPC owner/ACL | common lease/intent/prepare、旧unowned writer失効、managed Auth gate blocked | 正常な既存段は保持。差異は担当の前方修正 | 外部intent・Storage purge・managed delete後 |
| 35 ◆ | `migrations/20261010051938_common_account_service_write_guard.sql` @ `ac9e33aa` | 無 | Phase 3a、live auth.sessions、auth.uid | サービスwriter fence・失効済みsession拒否 | `tests/common_account_write_guard_rollback.sql` は隔離用候補 | 新gateでの操作・退会開始後 |
| 36 ◆ | `migrations/20261012130000_common_account_core_service_fence.sql` @ `ac9e33aa` | 無 | Phase 3b、account・entitlementとwriter lock | T13 serializer、サービス/ロック中の書込拒否 | `tests/common_account_core_fence_rollback.sql` は隔離用候補 | 稼働中のfenceを除去すると未完了書込の競合 |
| 37 ◆ | `migrations/20261012230000_common_account_service_brand_state.sql` @ `ac9e33aa` | 無 | Phase 4、brands/brand_memberships | brand_owner、common_account_brand_service_state、locking assert | `tests/common_account_brand_state_rollback.sql` は隔離用候補 | brand gateでの権限・worker判断切替後 |
| 38 ◆ | `migrations/20261013120000_common_account_service_deletion_ownership.sql` @ `ac9e33aa` | 無 | Phase 1/2/3a/3b/4/5、社内所有者ロール | service lease・cleanup_authorized・owned finish、旧x_autopost finish拒否 | `tests/common_account_service_deletion_rollback.sql` は隔離用候補。呼出元を同時に隔離 | 既存service lease、provider結果/同意、資格やworkspaceを消した後 |
| 39 ◆ | `migrations/20261013140000_common_account_service_reconciliation_facts.sql` @ `ac9e33aa` | 無 | Phase 6 owned operation/provider outcomes | 再照合記録、common_account_service_end_result | `tests/common_account_service_reconciliation_rollback.sql` は隔離用候補 | 結果不明やremote未確認を永続化後 |
| 40 ◆ | `migrations/20261015090000_common_account_enrollment_session_fence.sql` @ `ac9e33aa` | 無 | Phase 8、auth.sessions、start/reactivate関数owner/MD5 | enrollment fence、旧JWT・匿名拒否 | `tests/common_account_enrollment_fence_rollback.sql` は隔離用候補 | 再開済み状態を旧関数に落とせない |
| 41 ◆ | `migrations/20261015120000_common_account_x_unconfirmed_snapshot_record.sql` @ `ac9e33aa` | 無 | Phase 8/9、owned service operation、reconciliation列 | X count+snapshot永続、同数別集合、ACKはF3実装で照合 | `tests/common_account_x_unconfirmed_snapshot_rollback.sql`。証跡がある環境では保持 | ACK後は旧証跡の集合を再構成不可 |
| 42 ◆ | G5/G3 L1 membership ACL 正式化（W33は代用） | GAP | brand_memberships、owner・writer権限表 | TRIGGER/TRUNCATE/REFERENCESの不要な到達をclose、既存権限差分 | 担当承認済みの個別ACL復元のみ | 運用中に旧writer bypassやRLS破壊となる復元は禁止 |
| 43 ◆ | `candidates/postona_personal_mvp_auth/MVP_INSTALL.sql` @ `4c97140a` | 無 | G5 Phase 10、Auth live session、L1 ACL、brands | S2-2/T13/S2-3、worker verdict、R1/W1、G5個人profileを一系統だけ選ぶ | `candidates/postona_personal_mvp_auth/MVP_ROLLBACK.sql` を空データ/後続解除で照合 | reconnect・新規workspace・owner epoch発行後 |
| 44 ◆ | `candidates/postona_threads_oauth_workspace_candidate.sql` @ `b6efb994` | 無 | multi-provider、公式Auth/Vault、personal workspace | Threads OAuth workspaceの本人/owner・Vault境界 | 所有者の前方修正（専用downの組合せ未確認） | Threads接続の作成/回転後 |
| 45 ◆ | `candidates/postona_threads_publish/threads_credential_custody_candidate.sql` @ `b6efb994` | 無 | W36、social_accounts、Vault | custody・期限の保持、他人credential不可 | 所有者の前方修正（専用downの組合せ未確認） | custodyの資格確定後 |
| 46 ◆ | `candidates/postona_g4_threads_personal_mvp/001_threads_binding_g5pv.sql` @ `b6efb994` | 無 | W36/37、MVP session・T13・workspace | Threads bindingとpersonal profile/owner epoch | `candidates/postona_g4_threads_personal_mvp/001_threads_binding_g5pv_rollback.sql` を照合して逆順 | bindingの作成・再接続後 |
| 47 ◆ | `candidates/postona_threads_binding_epoch/002_custody_connect_proof.sql` @ `b6efb994` | 無 | W37/38、custody、connect proof | 同一credential lineageの判定・古いproof拒否 | `candidates/postona_threads_binding_epoch/002_custody_connect_proof_rollback.sql` を照合して逆順 | 資格の再接続で新区分に切替後 |
| 48 ◆ | `candidates/postona_threads_auth_runtime/claim_candidate.sql` @ `b6efb994` | 無 | W36–39、OAuth states・live personal session | claimの一意性、state replay・切替拒否 | 所有者の前方修正（専用downの組合せ未確認） | OAuth state消費・接続後 |
| 49 ◆ | `candidates/postona_threads_publish/threads_manual_publish_candidate.sql` @ `b6efb994` | 無 | W37–40、service entitlement・TTL | 即時手動attempt/nonces/permission、共有X不変 | 所有者の前方修正（専用downの組合せ未確認） | provider送信・証跡発行後 |
| 50 ◆ | `candidates/postona_threads_publish/threads_publish_release_candidate.sql` @ `b6efb994` | 無 | W41、multi-provider CHECKとowner | Threads publish releaseの対象・X既存制約 | 所有者の前方修正（専用downの組合せ未確認） | Threads publish許可・実投稿後 |
| 51 ◆ | `candidates/postona_threads_cleanup/threads_provider_cleanup_candidate.sql` @ `b6efb994` | 無 | W37/41/42、Phase 6 cleanup predicate | Threads cleanupはownerのみ、lease/remote未確認・原子的read-back | 所有者の前方修正（専用downの組合せ未確認） | Vault/接続/custody削除後 |
| 52 ◆ | `candidates/postona_threads_disconnect/threads_disconnect_candidate.sql` @ `b6efb994` | 無 | W43、G5 lifecycle、workspace lease | 通常disconnectと退会cleanupの境界、in-flight拒否 | 所有者の前方修正（専用downの組合せ未確認） | 接続/Vault削除後 |
| 53 ◆ | `candidates/postona_g4_x_oauth_personal_mvp/001_x_oauth_g5pv.sql` @ `b6efb994` | 無 | G5 MVP、X OAuth onboarding / reconnect | X personal connectionとscope/本人判定 | 所有者の前方修正（専用downの組合せ未確認） | X認可・接続作成後 |
| 54 ◆ | `candidates/postona_g4_x_oauth_personal_epoch/002_x_oauth_product_wiring.sql` @ `b6efb994` | 無 | W45、X connect binding / epoch | 製品用X OAuth RPCのowner/epoch一貫性 | `candidates/postona_g4_x_oauth_personal_epoch/002_x_oauth_product_wiring_rollback.sql` を照合して逆順 | credentialやepoch更新後 |
| 55 ◆ | `candidates/postona_g4_x_oauth_personal_epoch/003_x_disconnect_user_rpc.sql` @ `b6efb994` | 無 | W46、verified X account、G5 writer gate | 本人disconnect、他brandとin-flightの拒否 | `candidates/postona_g4_x_oauth_personal_epoch/003_x_disconnect_user_rpc_rollback.sql` を照合して逆順 | X grant/接続の削除後 |
| 56 ◆ | `candidates/postona_g4_x_oauth_personal_epoch/004_x_consume_preexchange_recheck.sql` @ `b6efb994` | 無 | W46/47、OAuth states、nonce・epoch | X交換直前のbinding再検査・consume readback | `candidates/postona_g4_x_oauth_personal_epoch/004_x_consume_preexchange_recheck_rollback.sql` を照合して逆順 | state消費または外部token交換後 |
| 57 ◆ | `candidates/postona_g4_x_oauth_personal_mvp/005_x_connect_lifecycle_t13_g5pv.sql` @ `b6efb994` | 無 | W45–48、G5 T13 / personal writer | X connectのサービス停止・並行再接続を拒否 | 所有者の前方修正（専用downの組合せ未確認） | 接続/資格の置換後 |
| 58 ◆ | `candidates/postona_g4_x_oauth_personal_mvp/006_x_connect_profile_fence.sql` @ `b6efb994` | 無 | W49、personal profile/session | X connect profile fence、旧state拒否 | `candidates/postona_g4_x_oauth_personal_mvp/006_x_connect_profile_fence_rollback.sql` を照合して逆順 | 交換・接続確定後 |
| 59 | `candidates/postona_x_reservations/001_postona_x_reservations.sql` @ `b6efb994` | 無 | brands/social_accounts、G5/G4基礎、共有owner | X予約/batch/audit、RLS、remote操作なし | `candidates/postona_x_reservations/001_postona_x_reservations_rollback.sql` を照合して逆順 | 予約本文や投稿状態を持った後 |
| 60 | `candidates/postona_x_reservations/002_postona_x_resv_api_role.sql` @ `b6efb994` | 無 | W51、管理role graph | postona_resv_apiのNOLOGIN・最小EXECUTE、直接表不可 | `candidates/postona_x_reservations/002_postona_x_resv_api_role_rollback.sql` を照合して逆順 | callerがroleを使用中 |
| 61 | `candidates/postona_x_reservations/003_postona_x_resv_g5_binding.sql` @ `b6efb994` | 無 | W51/52、G5 owner/entitlement | X予約G5 binding、共有brand・他人を拒否 | `candidates/postona_x_reservations/003_postona_x_resv_g5_binding_rollback.sql` を照合して逆順 | owner fenceをつけた予約がある後 |
| 62 | `candidates/postona_x_reservations/004_postona_x_resv_dispatch.sql` @ `b6efb994` | 無 | W51–53、X dispatch・G4契約 | postona_resv_worker最小grant、lease・claim・sweep | `candidates/postona_x_reservations/004_postona_x_resv_dispatch_rollback.sql` を照合して逆順 | 予約claim・実送信後 |
| 63 | `candidates/postona_x_reservations/005_postona_x_single_post.sql` @ `b6efb994` | 無 | W51–54、X API/worker/credential | post_now lease・結果保存・read-back | `candidates/postona_x_reservations/005_postona_x_single_post_rollback.sql` を照合して逆順 | 即時投稿を送った後 |
| 64 | `candidates/postona_x_reservations/006_postona_x_single_post_live_fence.sql` @ `b6efb994` | 無 | W55、credential generation、X binding | single_post_bindings、live fence・pin、古い世代拒否 | `candidates/postona_x_reservations/006_postona_x_single_post_live_fence_rollback.sql` を照合して逆順 | 派生binding・既送信後 |
| 65 | `candidates/postona_x_reservations/008_postona_x_resv_personal_mvp.sql` @ `b6efb994` | 無 | W35/51–56、G5 R1/W1/lifecycle | 個人X予約のowner/version fenceと旧予約 | `candidates/postona_x_reservations/008_postona_x_resv_personal_mvp_rollback.sql` を照合して逆順 | 異なる世代のレコード混在後 |
| 66 | `candidates/postona_x_reservations/010_postona_x_resv_owner_cancel.sql` @ `b6efb994` | 無 | W58、x reservation owner境界 | X cancelを本人に限定、旧履歴保持 | `candidates/postona_x_reservations/010_postona_x_resv_owner_cancel_rollback.sql` を照合して逆順 | cancelを確定した後 |
| 67 | `candidates/postona_x_reservations/012_postona_x_resv_owner_read.sql` @ `b6efb994` | 無 | W58/61、本人owner verdict | X本人予約読取り・ACL、他人操作0 | `candidates/postona_x_reservations/012_postona_x_resv_owner_read_rollback.sql` を照合して逆順 | アプリの利用契約切替後 |
| 68 | `candidates/postona_threads_reservations/007_postona_threads_reservations.sql` @ `64772054` | 無 | W37–42、W52/54、G5 workspace / R1役 | Threads manual予約/audit・claim/preflight、Xと分離 | `candidates/postona_threads_reservations/007_postona_threads_reservations_rollback.sql` を照合して逆順 | Threads予約作成・送信後 |
| 69 | `candidates/postona_threads_reservations/009_postona_threads_resv_personal_mvp.sql` @ `b6efb994` | 無 | W35/59、G5 personal owner verdict | Threads個人条件・保存/workerのowner epoch | `candidates/postona_threads_reservations/009_postona_threads_resv_personal_mvp_rollback.sql` を照合して逆順 | personal予約やclaimを作った後 |
| 70 | `candidates/postona_threads_reservations/011_postona_threads_resv_uncertain_audit.sql` @ `b6efb994` | 無 | W59/60、Threads audit/worker | Threads uncertain audit保持、再送なし | `candidates/postona_threads_reservations/011_postona_threads_resv_uncertain_audit_rollback.sql` を照合して逆順 | 結果不明証跡作成後 |
| 71 ◆ | `candidates/postona_g4_credential_verdict/001_threads_publish_credential_verdict.sql` @ `b6efb994` | 無 | W37–42、Threads custody/binding/世代 | Threads G4 credential verdict MD5/owner/ACL | `candidates/postona_g4_credential_verdict/001_threads_publish_credential_verdict_rollback.sql` を照合して逆順 | credential判定・既送信後 |
| 72 ◆ | `candidates/postona_g4_credential_verdict/002_x_publish_credential_verdict.sql` @ `b6efb994` | 無 | W45–50、X generation/epoch | X G4 credential verdict MD5/owner/ACL | `candidates/postona_g4_credential_verdict/002_x_publish_credential_verdict_rollback.sql` を照合して逆順 | credential判定・既送信後 |
| 73 ◆ | `candidates/postona_g4_x_oauth_personal_mvp/007_x_refresh_precheck.sql` @ `b6efb994` | 無 | W65、X refresh core/rollout・G5 lifecycle | X refresh precheck signature・旧lease拒否 | `candidates/postona_g4_x_oauth_personal_mvp/007_x_refresh_precheck_rollback.sql` を照合して逆順 | refresh受付や資格回転後 |
| 74 | `candidates/postona_threads_reservations/013_postona_threads_resv_g4_verdict.sql` @ `b6efb994` | 無 | W59/60/64、Threads予約owner | Threads G4予約verdict、期限切れ・ownerが拒否 | `candidates/postona_threads_reservations/013_postona_threads_resv_g4_verdict_rollback.sql` を照合して逆順 | claim・provider送信済み |
| 75 | `candidates/postona_x_reservations/014_postona_x_resv_g4_verdict.sql` @ `b6efb994` | 無 | W58/65、X予約・pin trigger | X G4予約verdict / row_publishable MD5とpin有効 | `candidates/postona_x_reservations/014_postona_x_resv_g4_verdict_rollback.sql` を照合して逆順 | claim・provider送信済み |
| 76 | `candidates/postona_x_reservations/015_postona_x_resv_bound_pre_publish.sql` @ `fa0547ef` | 無 | X予約014、ownerとworker権限 | 送信直前の pre_publish_check_bound が接続世代と判定を同時に返す。欠落時は送信0で予約を戻す | `candidates/postona_x_reservations/015_postona_x_resv_bound_pre_publish_rollback.sql` を下記の順で照合 | 処理中の送信・結果不明あり |
| 77 | `candidates/postona_x_reservations/017_postona_x_resv_connection_generation.sql` @ `fa0547ef` | 無 | X予約012・014・015、既存読取権限 | list_reservations / get_reservation の返却列 connection_generation と権限維持を確認 | `candidates/postona_x_reservations/017_postona_x_resv_connection_generation_rollback.sql` を下記の順で照合 | 新しい返却型を使う画面の公開後 |
| 78 | `candidates/postona_x_reservations/018_postona_x_resv_approvals.sql` @ `fa0547ef` | 無 | X予約017、個人所有者と接続世代 | 承認候補の作成・承認、予約への紐付け、通知・利用終了時の消去を確認 | `candidates/postona_x_reservations/018_postona_x_resv_approvals_rollback.sql` を下記の順で照合 | 承認候補・通知・未処理イベントの発生後 |
| 79 ◆ | `candidates/postona_g4_credential_verdict/003_x_send_credential_read.sql` @ `b6efb994` | 無 | W65/68、公式VaultとX claim | X send credential readの限定ACL・世代一致 | `candidates/postona_g4_credential_verdict/003_x_send_credential_read_rollback.sql` を照合して逆順 | 資格返却・provider送信済み |
| 80 ◆ | `candidates/postona_g4_threads_manual_publish_verdict/001_manual_publish_requires_credential_verdict.sql` @ `b6efb994` | 無 | W41/42/64、Threads即時投稿 | manual publish authorizeのcredential verdict/旧経路回帰 | `candidates/postona_g4_threads_manual_publish_verdict/001_manual_publish_requires_credential_verdict_rollback.sql` を照合して逆順 | 即時送信開始後 |
| 81 ◆ | `candidates/postona_g4_threads_manual_publish_verdict/002_manual_publish_attempt_credential_generation.sql` @ `b6efb994` | 無 | W70、Threads credential generation | Threads publish attemptの資格世代・失効時拒否 | `candidates/postona_g4_threads_manual_publish_verdict/002_manual_publish_attempt_credential_generation_rollback.sql` を照合して逆順 | attempt保存または実送信後 |
| 82 ◆ | `candidates/postona_x_publish_entitlement/001_x_publish_entitlement_guard.sql` @ `ac9e33aa` | 無 | 本物Stage3B、G5 Phase 5、X予約/既存dispatcher | G5 entitlementと停止、株モリ/AI Labの非対象分岐 | `candidates/postona_x_publish_entitlement/001_x_publish_entitlement_guard_rollback.sql` を照合して逆順 | 権限停止・予約取消・送信後 |
| 83 ◆ | `candidates/postona_x_publish_entitlement/002_x_service_end_saga_stop.sql` @ `ac9e33aa` | 無 | F3 guard 001、旧saga、X予約、G5 Phase 10記録側 | stop_x / precheck、旧X ACKはsnapshotのみ、lease再確認 | `candidates/postona_x_publish_entitlement/002_x_service_end_saga_stop_rollback.sql` を照合して逆順 | 停止・取消/証跡作成/ACK後（downの証跡guard） |
| 84 ◆ | `migrations/20261010050613_ai_provider_budget_ledger.sql` @ `6ddb725c` | 有・同一 | 管理role・共有AI owner・PG17 | ai_ledger、scope/集計、共通台帳実績保持 | 正常な既存段は保持。差異は担当の前方修正 | 他サービスが予約/精算を記録した時点 |
| 85 ◆ | `migrations/20261017120000_ai_consumer_call_store.sql` @ `ac9e33aa` | 無 | 共通ledger reservations/usage_events、所要owner | ai_calls.consumer_calls、5 RPCのservice_role限定、in-flight/replay | `tests/ai_consumer_call_store_rollback.sql` は隔離用候補。実採用では保全/前方修正 | 保存済み結果/監査がある時点 |
| 86 ◆ | `migrations/20261017150000_ai_ledger_user_erasure.sql` @ `ac9e33aa` | 無 | call store＋ledger同一owner、READ COMMITTED | 削除/仮名化/footprint/recovery、既存台帳の金額保持 | `tests/ai_ledger_user_erasure_rollback.sql` は隔離用候補。仮名化・削除を戻さない | 本人識別子置換・call store消去を実行後 |
| 87 | `candidates/postona_ai_v2/01_schema_roles.sql` @ `0d2f8973` | 無 | G5 personal/R1、予約表owner、common_accounts・entitlements | WORLD_OWNER条件、NOLOGIN owner4、daily role、schema/L1 | `down/01_schema_roles_down.sql` を後続停止・逆順で照合 | 後続role/schemaや業務行を作った後 |
| 88 | `candidates/postona_ai_v2/02_stop.sql` @ `0d2f8973` | 無 | 01 STOP owner、Auth.uid、L1とbrand owner | STOP controls全体/X/Threadsの最小権限・fail closed | `down/02_stop_down.sql` を後続停止・逆順で照合 | 停止状態が実運用の根拠になった後 |
| 89 | `candidates/postona_ai_v2/03_g5.sql` @ `0d2f8973` | 無 | 01/02、サービス個体、G3/G4契約 | settings/consents/plans/receipts/runs、世代・他人拒否 | `down/03_g5_down.sql` を後続停止・逆順で照合 | 同意、設定、下書き、run作成後 |
| 90 | `candidates/postona_ai_v2/04_g3.sql` @ `0d2f8973` | 無 | 03、X/Threads予約&worker role | ai_run_idと手動claim_dueを分離、start/quota・旧予約互換 | `down/04_g3_down.sql` を後続停止・逆順で照合 | 手動/AI予約取得・投稿記録後 |
| 91 | `candidates/postona_ai_v2/05_g4.sql` @ `0d2f8973` | 無 | 04、G4 source/holder、claim | 資格readのgate、未接続が拒否、owner/ACL | `down/05_g4_down.sql` を後続停止・逆順で照合 | 資格返却・結果確定後 |
| 92 | `candidates/postona_ai_v2/06_grants.sql` @ `0d2f8973` | 無 | 01–05、API/worker role、auth.uid | 最小EXECUTE、no public/service_role表アクセス | `down/06_grants_down.sql` を後続停止・逆順で照合 | API/workerが権限を使用中 |
| 93 | `candidates/postona_ai_v2/07_m2e_manual_quota.sql` @ `0d2f8973` | 無 | 04/05/06、X single_post_bindings・auditと前提MD5 | X手動/AI共通quota、pre_publish_check/post_now_begin、旧X回帰 | `down/07_m2e_manual_quota_down.sql` を後続停止・逆順で照合 | quota消費・手動投稿開始後 |
| 94 | `candidates/postona_ai_v2/08_m2f_credential_source.sql` @ `0d2f8973` | 無 | 05/07、G4 9関数MD5、X pin trigger、Vault/refresh列 | 実credential source限定、role権限・旧provider回帰 | `down/08_m2f_credential_source_down.sql` を後続停止・逆順で照合 | 資格送信/使用済み |
| 95 ◆ | `candidates/postona_ai_v2/09_m2g_x_refresh.sql` @ `0d2f8973` | 無 | 08、共有X refresh state、G4 precheck・Vault update | lease_operation_id / postona kind、旧X lease互換、runner最小権限 | `down/09_m2g_x_refresh_down.sql` を後続停止・逆順で照合 | active POSTONA leaseでdown拒否。新資格に回転すると旧値は戻らない |
| 96 ◆ | `candidates/postona_ai_v2/10_m3a_service_end.sql` @ `0d2f8973` | 無 | 09、G5 cleanup_authorized、F3/Threads cleanup、退会Edge切替窓 | 共通ended/DELETE guard、90日uncertain証跡、in-flight rollback | `down/10_m3a_service_end_down.sql` を後続停止・逆順で照合 | 証跡が1件でもあればdown拒否。実消去/purge後の復元不可 |
| 97 | `candidates/postona_ai_v2/11_m3b_runtime.sql` @ `0d2f8973` | 無 | 10、03–06と役、同意・credential | generation claims / claim/save/fail/sweep、due/send前置 | `down/11_m3b_runtime_down.sql` を後続停止・逆順で照合 | 受付・run/送信・記録確定後 |
| 98 | `candidates/postona_ai_v2/12_m4b_readers.sql` @ `0d2f8973` | 無 | 11、G5 personal session/owner、G4 credential | AI overview/history、fn owner/grant・本人一致 | `down/12_m4b_readers_down.sql` を後続停止・逆順で照合 | APIが新読取仕様を利用中 |
| 99 | `candidates/postona_ai_v2/13_m5_generation_context.sql` @ `0d2f8973` | 無 | 12、claim/receipt/run/consent、G5 owner | 有効受付の材料だけ、role/API/他人の拒否 | `down/13_m5_generation_context_down.sql` を後続停止・逆順で照合 | 材料を既にproviderに渡した後 |
| 100 ◆ | `candidates/postona_ai_v2/14_m5_ai_ledger.sql` @ `0d2f8973` | 無 | 13、ledger/call store同一WORLD_OWNER・既存4 RPC | claim-bound wrapper、READ COMMITTEDと共通消去lock、正確なACL | `down/14_m5_ai_ledger_down.sql` を後続停止・逆順で照合 | 予約・精算・課金後。旧scopeの予約があれば16停止 |
| 101 ◆ | `candidates/postona_ai_v2/15_m6_threads_refresh.sql` @ `0d2f8973` | 無 | 10/11/12、G4/Threads手動・予約関数のMD5 9件、Vault | Threads refresh専用役/ops・gate、G4判定不変・reconnectSoon/退会回帰 | `down/15_m6_threads_refresh_down.sql` を後続停止・逆順で照合 | 延長lease/確定資格・結果証跡、downはops/runnerを削除 |
| 102 ◆ | `candidates/postona_ai_v2/16_m7_generation_ledger.sql` @ `022ca957` | 無 | 14のinternal MD5、共通ledger/erasure、旧scope行0 | 新scope autopilot_generation、2 essential policy必須、recoverはdailyのみ・既存他scope不変 | `down/16_m7_generation_ledger_down.sql` を後続停止・逆順で照合 | 予約/送信前まで。open reserved/sentでdown拒否。精算・課金は戻せない |
| 103 ◆ | `candidates/postona_ai_v2/17_m7_service_end.sql` @ `34b71db8` | 無 | 10/15、G5 Phase 6/8/10、Threads owner-only cleanup、旧処理を隔離 | common accountもsocial_only、Threads件数と2権限、G5の許可のない新規・再取得を拒否、返却可 | 18を先に戻し、入口停止下で `down/17_m7_service_end_down.sql` を照合 | 防御解除で旧直行復活。資格・Auth削除後に復元不可 |
| 104 ◆ | `candidates/postona_ai_v2/18_m7_deletion_remainders.sql` @ `ec7d2ca8` | 無 | 17、既存3関数の本文・所有者・設定、両SNSのaudit、手動投稿履歴、10/15 | 監査・更新の残件、90日証跡、15分境界のblockedと再試行、他人・共有台帳の保持 | `down/18_m7_deletion_remainders_down.sql` で照合後に旧3関数へ。既存証跡は保持 | 消去済み行は戻らない。古いdownや処理中の巻戻し禁止 |
| 105 ◆ | 退会の入口とアプリを同じ期間内に切替（§3） | 適用なし | 受付を閉じて旧処理を排出、SQL 17・18・19適用確認 | 内側X → account-delete → アプリ。本人・別人、旧直行の並行試験、終了と共通削除の区別 | 新規受付停止、操作の進行地点と証跡を照合 | 外部連携の解除・データ消去・配布済みアプリは一括で戻せない |
<!-- rows=105 SQL=99 main=31 absent=68 shared=76 -->

### 予約の導入・復旧（設計95 §2）

**障害時の決定（設計98 §2・H5 第22件）**　新規受付と送信を[公開スイッチの停止手順](../m10/release-switches.md#stop)で止め、共有の `social_accounts` と接続の保護を保ったまま修正を追加する。接続前までの全段巻き戻しは行わない。

段59〜70・74〜78は `candidates/postona_reservations_rollout/MANIFEST.tsv` の install 17本を上から照合し、各ファイルを個別に適用する。段71〜73は013・014の判定に必要な前提。旧段66〜70を X 010 → X 012 → Threads 007 → 009 → 011 に並べ替えた。W番号は旧試験の識別子として読む。W-G4Rだけでは014で止まる。014 → 015 → 017 → 018 を確認するまで、送信・承認画面の切替を止める。

戻す時は受付・worker・後続の依存を止める。段65を戻す前に管理者がAPI・worker専用のロールを利用するログインを照合し、停止したログインへのロール付与を解除する。002は利用者が残ると拒否する。**予約は表の単純な逆順にしない**。MANIFEST の rollback 行のハッシュと順序を使用する。018 → 017 → 015 → 014 → Threads 013、段73〜71の依存を照合して逆に戻し、Threads 009 → 011 → 007 → X 008 → 006 → 005 → 004 → 003 → 012 → 002 → 010 → 001。008を先に外し、012の読取関数を戻す。018は候補・通知・保留イベントの実数照合と破棄の個別判断が必要。空の隔離試験だけが `0:0:0` を使える。実データの破棄は承認範囲外。

#### 送信開始直前だけの別承認（標準の105段には含めない）

- 016本体を個別承認後に `candidates/postona_x_reservations/016_postona_x_resv_worker_tick.sql` で導入する。015、pg_net、pgcrypto（extensions）、Vault の鍵名 `postona_resv_worker_secret`（32文字以上）、同じ鍵で署名を確認する worker が前提。値は転記しない。所有者が `postona_x_resv.worker_target.project_ref` に対象プロジェクトの ref（英小文字と数字で20文字）を一度だけ固定。宛先は `https://<ref>.supabase.co/functions/v1/postona-x-reservation-worker` に限定。URLの外部入力は禁止。署名・時刻（120秒以内）・ref と `consume_worker_tick` の一度限りの受理を確認するまでは停止。
- 自動起動はさらに別承認。pg_cron、016と同じ所有者、同名ジョブの不存在、送信許可を確認してから `candidates/postona_x_reservations/016_postona_x_resv_worker_tick_schedule.sql` で毎分の呼出しを登録する。停止は `016_postona_x_resv_worker_tick_schedule_rollback.sql` → 処理中・結果不明の確認 → 全ジョブを確認できる管理者の `016_postona_x_resv_worker_tick_rollback_admin_check.sql`（確認記録は15分有効）→ `016_postona_x_resv_worker_tick_rollback.sql` の順。今回の候補では両段とも保留。

### サーバーが使う関数の追加条件（設計95 §2）

標準表は旧候補01〜18と予約の土台。以下は表の外の依存で、該当経路の公開前に別途照合する。初期状態は送信停止。共有部品の採用・実DBの状態・実行権限は未確認。所有者の承認と前提が欠けていれば該当経路を開けない。

<!-- rpc-supplements -->
| 経路 | 順序とSQL（supabase/ 起点） |
| --- | --- |
| Threads個人版 | 段43・46と `owner_bridge.ts` の personal 分岐を合わせる。既定値は full なので、個人版の指定を確認できなければ接続を止める。`lifecycle_version` を使う。full 用の世代関数があると段46が `THREADS_BINDING_G5PV_PRECONDITION_FULL_PROFILE` で止まる。 |
| 共通AIの標準 owner_held 経路 | 段84〜86の後、G6が `migrations/20261020154536_ai_calls_owner_held_rc_guard.sql` → `candidates/common_ai_g6/001_ai_calls_owner_held_ledger.sql` の順で所有者と権限を確認する。claim の検査に加えて reserve / mark_sent / release の3 RPCが必要。実送信は別承認。 |
| 接続先の保護・AI 19〜22 | 次節の適用時点を守る。18の後に `candidates/postona_ai_v2/19_m8_common_account_ledger.sql` → `candidates/postona_ai_v2/20_m8_x_manual_credential.sql` → `candidates/postona_ai_v2/21_m9_manual_quota_release.sql` → `candidates/postona_ai_v2/22_m9_ledger_note_words.sql`。22は21と独立。 |
| 手動Threadsの予約配信・退会の担当確認（AI 23・24） | 22の後に `candidates/postona_ai_v2/23_m10_threads_manual_credential.sql` → `candidates/postona_ai_v2/24_m10_owned_cleanup.sql`。23と24は互いに独立。24は次節の5を守る。 |
| AI送信の媒体選択（AI 25） | 23・24の次。22を前提に `candidates/postona_ai_v2/25_m10_provider_queue.sql` を適用。23・24・26への依存なし。不一致で中断。新入口より先に導入し、撤収後に `down/25_m10_provider_queue_down.sql` で戻す。 |
| Metaの連携解除・データ削除の受付（AI 26） | 24の後に `candidates/postona_ai_v2/26_m10_meta_callback_store.sql` を適用。25への依存なし。適用時に本人の連携解除の公開停止と関数本文のハッシュを照合し、違えば中断。専用の接続役に `postona_meta_callback` を割り当てるのは別承認。受付記録が1件でもあれば `down/26_m10_meta_callback_store_down.sql` は拒否するため、戻さず入口を閉じて前方修正する。 |
| Meta受付完了・保守と状態ページ（AI 27） | 26の後に `candidates/postona_ai_v2/27_m11_meta_callback_finish.sql`。25・28に依存せず、26の関数本文を照合。不一致で中断。専用保守役・保存期限の承認は別。S19は閉鎖。受付0件時に限り `down/27_m11_meta_callback_finish_down.sql` → 26の順で戻す。 |
| `postona-meta-maintenance`（S29） | 26 → 27（上記の未適用候補を直接修正）。`postona_meta.retry_pending(integer)` の3列 completed/pending/failed と `purge(integer)`、`pending_summary()` を確認。旧1列版なら停止。S06とは別の非ログイン保守役。担当付与・定期起動・公開は別承認。撤収時は入口を先に止める。 |
| AI設定・有効化・再開の利用権確認（AI 28） | 24の後に `candidates/postona_ai_v2/28_m11_active_service.sql`。25〜27に依存しない。3関数と利用開始時刻関数の本文・所有者を照合し、不一致で中断。恒久の確認なので、全員に公開した後も残す。 |
| 最初に使える人の限定（AI 29） | 28の後に `candidates/postona_ai_v2/29_m11_first_release_start.sql`。導入直後は誰も利用を開始・再開できない。本人の許可行の登録は別承認。許可の記録が1件でもあれば `down/29_m11_first_release_start_down.sql` は拒否する。全員公開では戻さず、許可表を残したまま入口2つの確認だけを外す前進のSQLを別に用意する。 |
<!-- /rpc-supplements -->

**今回の対象外の分岐**。同じブリッジの full 分岐だけが `private.account_lifecycle_brand_owner_epoch` を呼ぶ。定義元は `candidates/common_account_brand_owner_epoch/001_brand_owner_epoch.sql`。個人版と排他のため同時に導入できない。full 版の導入順は別の設計・承認が必要。

照合はリポジトリのルートで `node docs/postona/m7/check-rollout-order.cjs`（アプリに導入済みの TypeScript を使用）。Edge の入口と共有処理から固定SQL・RPC名を抽出し、導入SQLの関数定義と照合する。016の消費関数だけは別承認の段で検査する。削除処理の短いキーはHTTPの RPC_NAMES が関数名へ変換するため、キーの文字列そのものは数えない。コメント・型名・テスト専用コードも実呼出しに含めない。動的な組立て、引数の全型・権限や、その後の置換の正しさは別途DBで調べる。

隔離PG17の個人版では標準・追加経路155件をカタログで照合した。予約前と復旧後の比較には接続の前提を残す。接続前までの逆行は設計98の判断で対象外。G6追加2本の適用確認は別の試験DBで行った。自動送信と本番導入の判断は保留。


### SQL 19〜22の追加条件（設計84 §1・§2）

上の105段は01〜18までの固定版。19〜22は別途、承認された本文とdownを照合する。本番の読取りには個別の許可が必要。確認できない項目があれば切替を止める。

#### 第7候補の適用・復旧（設計94 §2）

| 作業 | 順序と確認 |
|---|---|
| 接続先の保護 | 段33（`20261007150000`）の直後、接続・予約SQLの前に表所有者で `candidates/postona_account_identity_guard/001_account_identity_guard.sql` を適用する。X・Threadsで既存の外部IDを消す更新と別のIDに替える更新が拒否され、同じIDでの再接続が通ることを確認する。 |
| 初期予算 | 初期設定を使う場合、台帳導入後、SQL 22の前に `tests/ai_provider_budget_ledger_initial_policies.sql` を実行する。22を先に入れると初期設定の自由記述を拒否する。既存の予算行に重ねて投入しない。 |
| 追加 | 接続と予約の前提が揃った後、`candidates/postona_ai_v2/` の01〜20を番号順に適用し、21、22と進める。22は21から独立している。各段で所有者・権限・適用結果を照合する。 |
| 復旧 | 受付と送信を閉じ、22 → 21 → 20の順で各downを実行する。さらに戻す場合は依存先の逆順で外す。**接続方式を旧版に戻すときも外部ID保護は残す。** 接続・予約をすべて撤去した後だけ `candidates/postona_account_identity_guard/001_account_identity_guard_rollback.sql` を使える。 |

導入前の別承認の読取りでは、本人確認済みで外部IDがNULL・空・空白のみの行を媒体ごとに数える。手順2のX全行の確認も必要。導入前の付け替えの有無は判定できない。旧接続方式を経た予約には手順3の確認を続ける。

1. **退会の切替**。段105と§3の受付を閉じたまま、18の後にSQL 19を適用し、適用結果を確認してから対応する `account-delete` を出す。順番が逆だと共通アカウント削除が毎回500で止まり、ログインが残る。本人と別人の確認が済むまで受付を閉じておく。
2. **Xの接続の事前確認**。導入前に `public.social_accounts` の `platform = 'x'` の全行で、`platform_user_id IS NULL OR btrim(platform_user_id) = ''` に当たる件数を確認する。記録は件数のみ。1件でもあれば導入を止め、接続の所有者と解消方法を確認し、再照合で0件を確認する。SQL 20の適用前には `public.postona_x_connect_profile_v1()` が `personal` を返し、`send_credential_read_v2` と `postona_x_refresh_precheck_v1` の関数本文のmd5がそれぞれSQL 20の固定値と一致することも確認する。
3. **Xの接続を古い版へ戻す時**。予約の受付と送信を閉じ、処理中の送信の結果を確定する。外部ID保護を残す。22・21が入っている場合は22、21の順に戻してからSQL 20のdownを適用し、確認してから08以前の関数や接続の関数を戻す。外部ID保護の導入前に古い版を経由した場合、接続の世代が進まず、以前の予約が別のXへ送られ得る。**新しい版を入れ直す前に、順番待ちの予約を全部取り消すか、予約時と同じXのIDであることを1件ずつ確認する。** 世代の一致だけで再開しない。未確認の予約が残れば再導入と送信を止める。再導入時も手順2を再確認する。
4. **手動Xの枠返却（設計89 §2）**。SQL 20の後に `candidates/postona_ai_v2/21_m9_manual_quota_release.sql` を適用。戻す時は22を適用済みなら先に22を外し、20の前に `down/21_m9_manual_quota_release_down.sql` を実行し、返却済みの枠は維持する。
5. **退会の担当確認（設計103）**。SQL 24は、ThreadsとAIの本人番号だけの古い消去関数を `service_role` から閉じる。退会の受付を閉じたままSQL 24を適用し、対応する `account-delete` を出してから、本人と別人で確認する。SQL 24がないまま新しいサーバーを出すと、利用終了と共通削除は途中で止まる。順番が逆でも古いサーバーが止まる。戻す時は受付を閉じ、サーバーとSQL 24を同じ世代に揃える。
6. **手動Threadsの予約配信（設計105）**。SQL 23は資格を渡す関数と予約1行ごとの発行済みの印を足す。`postona-threads-reservation-worker` は S12 が閉じている間は503のまま。戻す時は受付と配信を止め、処理中の手動Threads予約が0件になってから `down/23_m10_threads_manual_credential_down.sql` を実行する。

### 01〜18の切替境界

- 06→01、18→17→16と依存をたどる逆順は、先に後続caller・job・grantを止め、実績・未処理・証跡と既存依存を照合できる隔離環境の候補。空データのup/down証跡は、実処理後の可逆性を示さない。各transaction内の未commit失敗だけがそのtransactionのrollback対象。旧独立機能から消すことはしない。
- 10は worker の印に関係なく、共通account削除とPOSTONA entitlement終了にguardを足す。成果データが作られる前から退会経路を同じ窓で整合させる。10の消去は **Threads→Xの後片付け→AI消去→終了記録**。設計62に従い、旧調査文書のpre-provider推薦は採用しない。
- 15のG4 credential verdict本体は差し替えず、送信/refreshの別gate、Threads証跡、`reconnectSoon` を照合。旧Threads手動投稿や予約に影響するため、印でM6のネット入口を停止するだけではDDLの影響を止められない。
- 16の旧scopeは `post_generation / postona.post.generate`。該当するPOSTONA自動生成の旧台帳行が1件でもあればupは拒否する。新scopeは `autopilot_generation / postona.autopilot.generate`。新scopeのopen reservationはdownで拒否される。勝手に旧行を消さずG6と回復・互換方針を決める。保留・精算・課金、既存の他consumerの台帳は維持。
- 17はscope変更、Threads件数RPCと2本のcleanup権限に加え、`social_mobile_deletion_lifecycle_required` を導入する。既存の2関数がまだservice_roleから到達不能かを確認するため、単独の `threads_cleanup_execute_grant_candidate.sql` を重ねない。共通ログインのある人は `social_only`。旧sagaの処理権の新規・再取得はG5の有効な消去権が必要。処理権の返却は可能。既存処理の失効・同一利用者の競合は§3で別に確認する。
- 18はSQL 10・15等から引き継ぐ3関数の本文と権限条件を検査する。X・Threadsの予約監査と更新記録を残件に加え、送信中・更新中は消去を止める。Threads即時投稿の結果不明分は削除時に90日保管する。`publish_returned`・`uncertain`・15分を超えた `publishing` が対象。X即時投稿の新しい証跡は18に含めない。Xの既存の証跡と共有AI台帳の仮名化、素材BOX、Apple、共通削除の公開は個別判定。期限や合計を一括で推定しない。
- 共通AI gateway の標準設定は `owner_held`。上の追加条件どおり、RC guard と G6 の保持者用台帳を両方確認する。14/16の生成処理は別の権限で実行する。

## 2. 足りないものと所有者

| 不足・代用品 | 埋める担当と前提 |
| --- | --- |
| 正規の共有基礎6表 | G5・共有DB/旧X所有者が `brands`、`brand_settings`、`social_accounts`、`social_account_oauth_states`、`daily_content_plans`、`published_content_fingerprints` の正式作成元または署名済みbaselineを用意。固定main/H4/H2/H1の製品SQLでCREATEを確認できず、W01やX予約/Threads試験用の代用定義は見つかった。本番の存在・型・既存値は未確認。 |
| brand_idの4列とbrand scope unique 3本 | G3・共有dispatcher/DB所有者が `scheduled_posts`、`posting_windows`、`publish_claims`、`post_execution_logs` の正式追加元と既存行の帰属確認手順を用意。20260923102327は既存のbrand scopeを要求する。W05の補助indexは代用品。旧global UNIQUEを戻すため重複や行を消さない。 |
| G5の7 migration、管理Auth、L1 ACL | G5が表35〜41の正規連鎖と本人session、ブランド/サービスの所有、共通削除leaseを採用。代用Auth/Storage/Vaultを提供するW01/08/09/10/28/34とW33のrevokeを本番に流さない。G5/G3が `brand_memberships` の不要なTRIGGER/TRUNCATE/REFERENCESを抑える正式SQL/既存ACL証拠を提示。個人MVP/full profileは排他。managed Auth deleteはidentity-change fenceとrelease gate承認まで閉じる。 |
| G4のprovider shapeとVault、拡張 | G4・管理DBがW17/18のprovider前提（default/CHECK/FK/RLS/unique）、W27の `extensions` 内pgcrypto、Vaultのschema/owner/signatureの本番定義を確認。SQLハーネスのAuth/Vaultダミーやextension移設を用いない。W72のStage3B authority抜粋の代わりに本物の20261006160000/60100/60200を照合。 |
| 実行LOGINと前提role | 管理DB・G3/G5/H1が既存非superuserのWORLD_OWNERと、API(SET ROLE authenticated)、daily、send、X refresh、Threads refreshの接続を個別承認。W57の世界ownerへのgrantはテスト専用。候補が作るNOLOGIN roleと接続用LOGINを混同しない。管理権限や表の直接許可をアプリへ渡さない。 |
| 共通AI 2 migrationと16の運用値 | G6が `20261017120000`・`20261017150000` の正規採用、共通ledger/call-store/WORLD_OWNER整合、消去・回復・既存かぶモリ枠を決定。16でpolicy行は作られない。G6が新scopeの2件を別承認し、両方なしなら送信しない。G5/G6の共通アカウント消去での台帳仮名化callerは別途確認。 |
| 退会入口・アプリ・公開条件 | H1/G5・F3が17の権限と旧入口遮断、H2が18の本文と復元の組、H5が2操作を確認。同一ユーザーの並行直行も試す。素材BOX、共通台帳の仮名化、Apple、かぶモリ側の影響と共通削除の公開条件をG5/G6/G3/G4が確定する。 |

W-G4Rの13試験段（W01/05/08/09/10/17/18/27/28/33/34/57/72）は適用から外した。前提が実catalogにあるか、別の承認された正規提供元が必要かを確認する。欠落した行にテスト用のdefaultやbrand IDを補う手順は置かない。

## 3. Edge Functionの順番と止める組

### 退会の切替窓（段103〜105）

対象サービスの新規退会・再開と投稿の開始を閉じ、取得済みの処理権、結果待ち、古い処理の再開を調べる。他製品の利用中の操作を止める判断は各所有者に戻す。完了が分からない場合は切替を中断。SQL 10の影響が始まる前から、古い呼出しが消去まで進めないようにする。

| 順 | 導入・確認するもの | 古いアプリで退会を押すとどうなるか |
| --- | --- | --- |
| 準備 | 未配布を確認し、切替中は退会の受付を閉じる。新旧とも本人確認を維持 | 設定が閉じた旧版では「アプリ内でのアカウント削除は、現在準備中です。」と出て操作できない。以下の旧版は検証用の比較対象。 |
| 1 | SQL 17。旧入口の開始・再取得と返却を別々に確認 | G5の退会処理が始まっていない旧版からの直接依頼は、削除を始める権限の取得時に拒否。該当箇所まで到達すると旧画面は「アカウントを削除できませんでした。時間をおいてもう一度お試しください。」と表示。 |
| 2 | SQL 18。両SNSの監査・残件、即時投稿の境界と再試行を検査 | 旧入口は手順1と同じ条件で拒否。18の再試行案内は旧版に届かない。 |
| 3 | SQL 19の適用を確認してから、G5内側用の `social-mobile-account-delete` → 新 `account-delete`。正しい本人、操作の種類、再認証、権限、証跡を確認 | 旧版の呼出先は内側Xのまま。旧版からの直接実行を閉じ続ける。新入口へ操作なし・旧 `delete` を送ると400 `ACTION_REQUIRED`。H5版の案内は「操作を確認できませんでした。アプリを最新版にしてからお試しください。」。旧版は別の入口を使うため、更新の案内は出ない。 |
| 4 | H5アプリ。本人の `preview` → 再認証 → `withdraw_postona`。`delete_common_account` は別操作。新アプリは最後に有効化する | 更新前の端末は手順1の条件で拒否を継続。新画面は閉鎖時に両方「準備中」。開放後のPOSTONA終了はログインとかぶモリを残す。共通削除の公開条件が閉じていると画面で停止。サーバーに届いても前提を満たした要求は409 `COMMON_ACCOUNT_DELETION_UNAVAILABLE` で「共通アカウントの削除は、現在準備中です。」と表示。 |

旧版の根拠は `ac9e33aa` の `apps/social-mobile/src/{app/account-deletion.tsx,domain/account-deletion.ts,providers/auth-provider.tsx}` と `34b71db8` の `supabase/functions/social-mobile-account-delete/{http,delete_logic}.ts`。旧版は `preview` の後に `delete` を送り、SQL 17の `DELETION_LIFECYCLE_REQUIRED` は `acquire` の失敗として500 `FAILED` から上記の一般文に進む。旧版で見える結果には次の分岐もある。

| 拒否の場所 | 旧版への応答と表示 |
| --- | --- |
| SQL 17の前 | 旧版単独での安全な拒否は保証できない。旧入口を切替前から隔離し、未切替の間は削除の受付を再開しない。 |
| 確認時から削除範囲が変わった | 409 `SCOPE_CHANGED`。「削除される内容が変わりました。内容を確認し直してください。」 |
| X以外の連携が残る | 処理権を取る前に409 `DELETION_BLOCKED_NON_X_ACCOUNT_PRESENT`。「このアカウントは、ここでは削除できません。お問い合わせください。」 |
| 旧処理権が有効で期限内 | 409 `DELETION_IN_PROGRESS`。「削除の処理中です。しばらく待ってから、もう一度お試しください。」 |

旧版もG5内部も `social-mobile-account-delete` に `preview`・`delete` を送る。G5の `account-delete/http.ts` は本人のトークンで呼ぶ。新入口の `preview` で POSTONAが利用中なら内側の `preview` が `social_only` を返すことを照合する。再認証後にThreadsの外部権限が残る可能性があれば本人が内容を確認してから進める。設計73 §2で未配布を確認。内側の呼出しを見分ける追加機構は設けず、退会受付を閉じた一つの切替時間帯に17 → 修正版18 → 両入口 → アプリの順で入れ替え、確認後に受付を再開する。

確認や監査記録は処理権の取得前にもあり得る。17が見る `private.account_lifecycle_cleanup_authorized`（段38）は共通削除の後片付け中か、`x_autopost` の利用終了中で、対象者の有効期限内の処理権があるかを確認する。呼出元との一致は引数で検査しない。同じ人の対象となる別の処理が有効な場合や発行済みの旧処理権まで一律に拒否できるとは断定できない。H3が同じ人の新しい退会中に内側を直接呼び、他人への影響、送信中の消去、ログインの消失を個別確認。いずれかが起きれば受付を止めたまま追加の保護策を検討する。

18の初版 `f4456c21` はThreads即時投稿中に運営確認を求めた。[H2の修正版](https://github.com/anohi-memories/kabumori/issues/329#issuecomment-8027802030)では `creating_container` / `publishing` の最終更新から15分以内（ちょうど15分を含む）は消去前に `blocked / PUBLISH_IN_FLIGHT`。他の不明結果がなければ、`threads_provider_cleanup.ts` → `lifecycle_logic.ts` の409 `PROVIDER_CLEANUP_BLOCKED` → H5の案内「連携しているSNS（Threadsなど）のデータをまだ削除できていません。時間をおいてもう一度お試しください。」。15分を超えたら状態を読み直す。`SECRET_SHARED` と `CLEANUP_FAILED` は引き続き `reconciliation_required`（運営確認）。予約送信中の `POSTONA_POST_IN_FLIGHT` とは表示が異なる。応答と文言は固定ソースで照合した。画面を動かした結果は未取得。downの本文照合値もH2修正版でそろえる。

撤回時は受付を閉じたまま、実行中の処理と本人への結果を確認してからアプリ、両Edge、18、17の依存を逆にたどる。旧入口や共通削除の自動再開を避ける。外部への操作や消去済みデータは前方修正と個別回復の対象。

### 各入口の依存関係

| 入口 | SQL・設定の前提 | SQL/Edgeの片側だけ先に出したとき |
| --- | --- | --- |
| `social-mobile-account-delete`（G5からの内側X saga） | 20260928160000、F3の001/002、Threadsの後片付け済み、17のscope・旧直行ガード、18のThreads清掃 | **新Edge先**ではstop_x/precheck/ACKが未成立。**旧EdgeのままSQL先**では停止/証跡を呼ばない版が残り、資格・workspace消去の順違い、または旧経路直行が残る。既存開始/再開を隔離し、新。受付を止めて新旧を同時に切替。H3が同一人の並行操作を試す。 |
| `account-delete`（G5 shared） | Phase 1/2/3a/3b/4/5/6/8/9/10、F3 002、Threads cleanup、10/15/17/18、内側X新Edge | **新Edge先**では `claim_service_deletion`、Threads cleanup、erase/countなどが欠け、途中で止まり得る。**SQL先・旧Edge継続**では3aの旧unowned書込/Phase 6の旧POSTONA finish拒否、10の終了guardに対応できない。両退会Edge・必須SQLの整合まで退会の当該操作枠を閉じる。managed Auth release gateのblockedは別。かぶモリ単独終了、共通削除の既存利用があればG5の窓承認が必要。 |
| `postona-autopilot-generate` | 11/13/14/16、共通AI登録、専用DAILY接続、16の両policy、生成機能設定とworker認証 | **ONのEdge先**ではclaim/context/ledger不足。**新16＋旧生成ON**ではscope/必須上限の対応が確認できない。16切替時は旧scope残存を照合し、H2の対応コードを同版にする。事前の静的OFF配備は業務用には動かない。 |
| `postona-autopilot-send` | 04–09/11/15、専用SEND接続、X/Threads資格・送信契約、real-send承認 | **ONのEdge先**では開始・資格RPC不足。**SQL先・旧X/Threads caller稼働**では04/07/09/15が旧claim/手動/資格lease境界も変更。停止中の新workerだけに依存せず既存作業の保留確認・回帰が必要。 |
| `postona-autopilot-x-refresh` | 08/09、X refresh runner、専用URL、既存X OAuth resolver | **ONのEdge先**では専用RPC/roleがない。**09適用後に古いrefreshを混在**させる場合はshared lease_kindの実際の扱いを先に検証。動いているrefreshまたは資格回転中なら切替・downを止める。 |
| `postona-autopilot-threads-refresh` | 15、Threads runner専用URL、公式HTTPS、Threads資格/送信 gate | **ONのEdge先**ではRPC/roleがない。**15先・旧送信との組合せ**はmanual/Threads claimsと延長の排他を要確認。15を戻す前に延長lease/uncertainの回復を済ませ、既に回転した資格を旧値に戻さない。 |
| `postona-autopilot-maintenance` | 10/11の証跡/生成/送信sweep、H2の16 scoped recovery、DAILY/SENDの分離 | **新maintenance ON先**では16 recoveryが未定義。**16先・旧maintenance ON**では専用回復がなく台帳holdが滞留する。H2配線を同版にし、16の回復portはdailyだけ。共有G6回復jobは変更しない。 |
| `postona-autopilot-api` | 02/03/06/12/15、G5本人session/brand、SET LOCAL ROLE authenticatedの接続 | **ONのAPI先**では設定・停止・overview/history RPCが不足。**SQL先でも**新旧の `reconnectSoon`・文言・term同意互換を確認するまでUIから呼ばない。静的API印はfalse。 |

配備前の設定台帳には名前のみ記録する。APIは `POSTONA_AUTOPILOT_DATABASE_URL`、生成/掃除の日次は `POSTONA_AUTOPILOT_DAILY_DATABASE_URL`、送信/掃除は `POSTONA_AUTOPILOT_SEND_DATABASE_URL`、専用延長は `POSTONA_AUTOPILOT_X_REFRESH_DATABASE_URL` / `POSTONA_AUTOPILOT_THREADS_REFRESH_DATABASE_URL`。workerの `POSTONA_AUTOPILOT_WORKER_SECRET`、生成設定 `POSTONA_AUTOPILOT_GENERATION_FEATURE` と `OPENAI_API_KEY`、X既存OAuth resolverの設定は当該scopeの所有者が確認する。値や接続先を文書に置かない。

リリース手順の案。第3候補はちゃが承認済み（12/24 18:31、統合済み）。第4候補（17・18修正版・新account-delete・H5アプリ）のH3独立試験とちゃの承認→本番読取りの個別許可→正式DDL/既存定義の照合→G5/F3の退会窓を予約→対象SQLと両Edgeを互換版で切替、同一主体と別主体でread-back→5worker/APIは静的OFFのまま配備検討→確認が済んだ入口と対象だけ個別に有効化。既存サービスの作業中leaseがある場合は中止条件を決める。静的印の変更、実送信、provider資格回転、料金、Cron、秘密/LOGIN、release gate開放は各担当の別承認。

## 4. かぶモリと共有境界

- ◆の76段は保守側で印を付けた。特に共有投稿表のbrand scope、既存X queue・スケジュール・refreshの制約、Stage3Bのpermission、社内ブランドやAI Labの例外、既存dispatcherと新workerの同時claimを確認する。共通Cron #1/#9、X/Push dispatcherは既存の維持対象で、新しい回路の停止実験に流用しない。
- G5のshared lease/owner・RLS・Auth/Storage、10の `common_accounts` のDELETE guard、17のlegacy scope、2つのcleanup grant、18のThreads手動投稿削除時の記録は共通に及ぶ。かぶモリのみの終了でPOSTONAの権限/予約/接続が保持されること、共通削除のPOSTONA cleanup→かぶモリ終了→最終Authの順を別々に試す。
- G6の台帳/保存・消去は共通。14/16はPOSTONA用に閉じるが、既存共有advisory lockと予算バケットに触れる。16の回復・新scope capを他consumerへ拡大しない。共通call store/台帳を削除するdownはこの切替の回復手段にしない。
- ◆の数は影響の大きさを表す数ではない。資料だけでは実稼働環境における共存は未確認。実カタログ・既存trafficの照合と独立非本番での再現を各所有者が承認する。

## 5. 本番での読取り確認案（全て未実行）

**実行候補は [readonly-check](readonly-check/README.md) の13本だけ。** 友也さんとちゃが対象・時間・担当・許可表を合意するまで停止。§5.1〜5.6は前回の設計メモで、実行用の一覧から外す。旧例は対象が欠けると失敗し得る。13本では既存データの移行可否・全トリガーや稼働中の全ジョブ・全権限の一致まで判断できない。足りない確認は別途承認を取る。

**実施方法の案は友也さん本人のMacでの `psql` に統一する。** 接続先・本人だけの読取り用アカウント・接続の値は友也さんだけが手元で扱う。接続先の証明書を検証し、読取り専用の最小権限を確認する。パスワードは端末の非表示入力だけ。接続文字列をコマンド履歴・引数・文書・チャット・ファイルに置かない。承認された接続情報が手元で安全に渡せなければ実施を止める。

1. 画面共有と記録を切り、同期外・本人だけの新規保存先（ディレクトリ700、ファイル600、上書き禁止）を用意する。先にローカルの合成出力で画面に結果もエラーも出ないことを確認。結果とエラーを別の非公開ファイルに直接送る。書式は `psql -X -qAt -W -v ON_ERROR_STOP=1 -f <承認済みSQL> > <専用JSON> 2> <専用エラー記録>`。対象DB名、ホスト名、利用者名は本人が用意した非公開の接続指定を使い、既定の接続先には任せない。専用端末にパスワードの非表示入力が出ない場合は止める。実際の値は記録しない。各回一接続で、読取り専用、処理5秒、ロック待ち1秒、最後に取消。
2. `stage1-catalog.sql` だけを先に実施。終了異常、空出力、想定外の標準エラーは開かず保留。本人が `./check-output < 結果ファイル` で検査し、終了値0のときだけ本人が承認範囲を確認する。1は要確認、2は形式等の不備。検査停止時は位置だけを伝え、再実行・転送を止める。合成環境でも表の初期値がURL形式で検査を止めた。検出を無視して先へ進めない。
3. 段03・08の計10表は定義と権限を本人管理下に記録し、元の作成者、復元差分、既存行の帰属を別々に照合する。無い表を試験用の形で補わない。定義だけで既存行の正しい帰属は分からない。`absent`、`unavailable`、不一致の対象は保留。投稿表の3本の一意索引の有効性は承認済み定義と照らし、別承認の行の重複検査も終えてから段13の可否を決める。読取り結果そのものはGitやIssueに置かない。
4. 存在と形が合い、個別に許可された表だけ `stage2-counts/` の該当ファイルを一つずつ同じ方法で保存・検査する。最大12本。最初の段で止まったら残りは実行しない。読めた件数と止まった理由だけを承認範囲で報告し、導入は別判定とする。

### 5.1 管理基盤の存在と版（以下5.6まで旧検討資料・実行対象外）

```sql
SELECT current_setting('server_version_num')::integer AS server_version_num,
       current_setting('transaction_isolation') AS current_isolation;

SELECT e.extname, e.extversion, n.nspname AS extension_schema
FROM pg_catalog.pg_extension AS e
JOIN pg_catalog.pg_namespace AS n ON n.oid = e.extnamespace
WHERE e.extname IN ('pgcrypto', 'supabase_vault', 'pg_cron')
ORDER BY e.extname;

SELECT name, to_regclass(name) IS NOT NULL AS exists_in_catalog
FROM (VALUES ('auth.users'), ('auth.identities'), ('auth.sessions'),
             ('storage.objects'), ('storage.buckets'), ('vault.secrets'),
             ('vault.decrypted_secrets'), ('supabase_migrations.schema_migrations'),
             ('cron.job')) AS w(name);
```

### 5.2 migration履歴、6表、4列と3 index

```sql
-- schemaやversion列が存在する場合のみ。migration本文・statement列は選ばない。
SELECT w.version, EXISTS (
  SELECT 1 FROM supabase_migrations.schema_migrations AS m
  WHERE m.version = w.version
) AS recorded
FROM unnest(ARRAY[
 '20260828203000','20260901061217','20260901064201','20260903120000',
 '20260918120000','20260919120000','20260922003101','20260922045046',
 '20260923102327','20260923120000','20260924023133','20260924100000',
 '20260924160000','20260924170000','20260924180000','20260925090000',
 '20260925120000','20260925140000','20260925150000','20260926032054',
 '20260928160000','20261001150000','20261003090000','20261003120000',
 '20261006160000','20261006160100','20261006160200','20261006230000',
 '20261007150000','20261009120000','20261010050613','20261010051938',
 '20261012130000','20261012230000','20261013120000','20261013140000',
 '20261015090000','20261015120000','20261017120000','20261017150000','20261020154536'
]) AS w(version)
ORDER BY w.version;

WITH wanted(ns, rel, col) AS (VALUES
 ('public','brands','id'), ('public','brand_settings','brand_id'),
 ('public','social_accounts','id'), ('public','social_accounts','platform'),
 ('public','social_account_oauth_states','brand_id'),
 ('public','daily_content_plans','brand_id'), ('public','published_content_fingerprints','brand_id'),
 ('public','scheduled_posts','brand_id'), ('public','posting_windows','brand_id'),
 ('public','publish_claims','brand_id'), ('public','post_execution_logs','brand_id'),
 ('public','x_account_refresh_state_v2','lease_kind'),
 ('public','x_account_refresh_state_v2','lease_operation_id'),
 ('public','x_account_refresh_state_v2','access_expires_at'),
 ('private','account_lifecycle_operations','owner_lease_expires_at'),
 ('private','account_lifecycle_operations','provider_results'),
 ('private','account_lifecycle_operations','reconciliation'),
 ('auth','sessions','user_id'), ('auth','sessions','not_after'),
 ('vault','secrets','name'), ('storage','objects','owner_id')
)
SELECT w.*, c.oid IS NOT NULL AS relation_present, a.attnum IS NOT NULL AS column_present,
       pg_catalog.format_type(a.atttypid,a.atttypmod) AS data_type,
       a.attnotnull AS required, a.atthasdef AS has_default,
       c.relrowsecurity AS rls_enabled, c.relforcerowsecurity AS rls_forced
FROM wanted AS w
LEFT JOIN pg_catalog.pg_namespace AS n ON n.nspname = w.ns
LEFT JOIN pg_catalog.pg_class AS c ON c.relnamespace=n.oid AND c.relname=w.rel
LEFT JOIN pg_catalog.pg_attribute AS a
  ON a.attrelid=c.oid AND a.attname=w.col AND a.attnum>0 AND NOT a.attisdropped
ORDER BY w.ns,w.rel,w.col;

WITH wanted(idx) AS (VALUES
 ('posting_windows_brand_post_type_slot_key'),
 ('scheduled_posts_brand_schedule_slot_key'),
 ('publish_claims_brand_post_type_date_key')
)
SELECT w.idx, c.oid IS NOT NULL AS present,
       i.indisunique AS is_unique, i.indisvalid AS valid, i.indisready AS ready,
       i.indpred IS NOT NULL AS is_partial,
       md5(pg_catalog.pg_get_indexdef(c.oid)) AS definition_md5
FROM wanted AS w
LEFT JOIN pg_catalog.pg_class AS c ON c.oid=to_regclass('public.' || w.idx)
LEFT JOIN pg_catalog.pg_index AS i ON i.indexrelid=c.oid;

-- 共有表の各制約を名前、形、検証状況と指紋だけで対照。式・定義本体を返さない。
SELECT n.nspname, r.relname, c.conname, c.contype, c.convalidated, c.confdeltype,
       md5(pg_catalog.pg_get_constraintdef(c.oid)) AS definition_md5
FROM pg_catalog.pg_constraint AS c
JOIN pg_catalog.pg_class AS r ON r.oid=c.conrelid
JOIN pg_catalog.pg_namespace AS n ON n.oid=r.relnamespace
WHERE n.nspname='public'
  AND r.relname IN ('brands','brand_memberships','social_accounts','scheduled_posts',
                    'posting_windows','publish_claims','post_execution_logs',
                    'x_account_refresh_state_v2','social_mobile_account_deletions')
ORDER BY r.relname,c.conname;
```

### 5.3 owner・役・共有ACL

```sql
WITH expected(rolname) AS (VALUES ('anon'),('authenticated'),('service_role'),('authenticator'),
 ('postona_resv_api'),('postona_resv_worker'),('postona_ai_daily_runner'),
 ('postona_x_refresh_runner'),('postona_threads_refresh_runner'),
 ('postona_ai_g3_owner'),('postona_ai_g4_owner'),('postona_ai_g5_owner'),('postona_ai_stop_owner')
)
SELECT e.rolname, r.oid IS NOT NULL AS present, r.rolcanlogin, r.rolsuper,
       r.rolinherit, r.rolbypassrls, r.rolcreaterole, r.rolcreatedb
FROM expected AS e
LEFT JOIN pg_catalog.pg_roles AS r USING (rolname)
ORDER BY e.rolname;

WITH wanted(name) AS (VALUES
 ('public.social_accounts'),('public.common_accounts'),('public.service_entitlements'),
 ('public.x_account_refresh_state_v2'),('postona_x_resv.reservations'),
 ('postona_threads_resv.reservations'),('ai_ledger.reservations'),('ai_ledger.usage_events')
), world AS (
 SELECT relowner AS oid FROM pg_catalog.pg_class
 WHERE oid=to_regclass('postona_x_resv.reservations')
)
SELECT w.name, c.oid IS NOT NULL AS present,
       c.relowner=(SELECT oid FROM world) AS same_owner_as_x_reservations,
       o.rolsuper AS owner_is_superuser
FROM wanted AS w
LEFT JOIN pg_catalog.pg_class AS c ON c.oid=to_regclass(w.name)
LEFT JOIN pg_catalog.pg_roles AS o ON o.oid=c.relowner;

SELECT count(*)=2 AND count(DISTINCT nspowner)=1 AS same_ai_schema_owner
FROM pg_catalog.pg_namespace WHERE nspname IN ('ai_ledger','ai_calls');

-- PG17形を条件に、実LOGIN名を出さず設定済みmembershipの数とオプションのみ。
SELECT r.rolname AS target_role,
       count(*) FILTER (WHERE member.rolcanlogin AND m.set_option
                        AND NOT m.inherit_option AND NOT m.admin_option) AS set_only_login_members,
       count(*) FILTER (WHERE member.rolcanlogin AND
                        (m.inherit_option OR m.admin_option)) AS login_members_to_review
FROM pg_catalog.pg_auth_members AS m
JOIN pg_catalog.pg_roles AS r ON r.oid=m.roleid
JOIN pg_catalog.pg_roles AS member ON member.oid=m.member
WHERE r.rolname IN ('authenticated','postona_resv_worker','postona_ai_daily_runner',
                    'postona_x_refresh_runner','postona_threads_refresh_runner')
GROUP BY r.rolname ORDER BY r.rolname;

-- W33に相当する既存ACLの確認。任意のユーザーやLOGIN名を列挙しない。
SELECT r.rolname,
       pg_catalog.has_table_privilege(r.oid,to_regclass('public.brand_memberships'),'TRIGGER') AS trigger_priv,
       pg_catalog.has_table_privilege(r.oid,to_regclass('public.brand_memberships'),'TRUNCATE') AS truncate_priv,
       pg_catalog.has_table_privilege(r.oid,to_regclass('public.brand_memberships'),'REFERENCES') AS references_priv
FROM pg_catalog.pg_roles AS r
WHERE r.rolname IN ('anon','authenticated','service_role')
ORDER BY r.rolname;
```

### 5.4 定義・権限の指紋

```sql
-- catalogだけを使用し、SECURITY DEFINERのRPCは呼ばない。
-- 07/08/15/16/17の各preflightの全signature/owner/volatilityは、
-- ここに列挙した代表だけで済ませず、対応する固定SQLの期待セットと比較する。
WITH wanted(sig) AS (VALUES
 ('private.account_lifecycle_cleanup_authorized(uuid)'),
 ('private.postona_personal_session()'),
 ('private.postona_personal_worker_verdict(uuid,text,text,bigint)'),
 ('public.claim_service_deletion(uuid,text,uuid,uuid,uuid,integer)'),
 ('public.finish_owned_service_deletion(uuid,text,uuid,uuid)'),
 ('public.social_mobile_account_deletion_scope(uuid)'),
 ('public.social_mobile_account_deletion_stop_x(uuid,uuid)'),
 ('public.social_mobile_account_deletion_x_unconfirmed_ack(uuid,text)'),
 ('public.cleanup_threads_provider_footprint(uuid)'),
 ('public.threads_provider_connection_state(uuid)'),
 ('public.threads_cleanup_authorized(uuid)'),
 ('public.postona_ai_service_end_erase(uuid)'),
 ('public.postona_ai_unconfirmed_threads_v2(uuid)'),
 ('public.ai_ledger_reserve(jsonb)'),
 ('public.ai_ledger_erase_user(jsonb)'),
 ('public.ai_calls_claim(jsonb)'),
 ('public.ai_calls_recovery_candidates(jsonb)'),
 ('postona_g4_credential.threads_publish_credential_verdict(uuid,text)'),
 ('postona_x_resv.pin_claim_credential()'),
 ('postona_ai.start_v2(uuid,uuid)'),
 ('postona_ai.ai_overview_v2(text)'),
 ('postona_ai.service_end_remains_v2(uuid)'),
 ('postona_ai.threads_refresh_begin_v2(text,uuid)'),
 ('postona_ai.generation_ai_ledger_internal_v2(text,uuid,integer,uuid,timestamptz,text,numeric,jsonb)'),
 ('postona_ai.generation_ledger_recover_v2(integer)')
)
SELECT w.sig, p.oid IS NOT NULL AS present, p.prosecdef, p.provolatile,
       p.proconfig @> ARRAY['search_path=""'] AS has_empty_path,
       p.proconfig @> ARRAY['lock_timeout=3s'] AS has_short_lock_timeout,
       md5(p.prosrc) AS body_md5,
       encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') AS body_sha256,
       pg_catalog.has_function_privilege('anon',p.oid,'EXECUTE') AS anon_exec,
       pg_catalog.has_function_privilege('authenticated',p.oid,'EXECUTE') AS user_exec,
       pg_catalog.has_function_privilege('service_role',p.oid,'EXECUTE') AS service_exec
FROM wanted AS w
LEFT JOIN pg_catalog.pg_proc AS p ON p.oid=to_regprocedure(w.sig)
ORDER BY w.sig;

SELECT n.nspname, c.relname, t.tgname, t.tgenabled,
       md5(pg_catalog.pg_get_triggerdef(t.oid)) AS definition_md5
FROM pg_catalog.pg_trigger AS t
JOIN pg_catalog.pg_class AS c ON c.oid=t.tgrelid
JOIN pg_catalog.pg_namespace AS n ON n.oid=c.relnamespace
WHERE NOT t.tgisinternal AND (t.tgname LIKE 'postona_ai_v2_%' OR
      t.tgname='reservations_claim_credential_pin' OR
      (n.nspname='public' AND c.relname='social_mobile_account_deletions'))
ORDER BY n.nspname,c.relname,t.tgname;

-- 管理サービスの関数名と署名だけ。関数本体、Vault行やsecretは読まない。
SELECT n.nspname,p.proname,
       pg_catalog.pg_get_function_identity_arguments(p.oid) AS identity_args,
       p.prosecdef,p.provolatile
FROM pg_catalog.pg_proc AS p JOIN pg_catalog.pg_namespace AS n ON n.oid=p.pronamespace
WHERE (n.nspname='auth' AND p.proname='uid')
   OR (n.nspname='vault' AND p.proname IN ('create_secret','update_secret'))
ORDER BY n.nspname,p.proname,identity_args;
```

08の期待9関数とpin trigger、15の期待9関数、16の候補14本文MD5 `a0213c51e77e8bb54db09364095b6f62`、17の旧scope本文SHA256 `41736ade68f66f045b516a7bf919014a42d286ebf9126c261b71a4b46dd2cb05` を読み取った段に対応させる。適用前と適用後は比較先が異なる。実Auth/Vaultの署名は `pg_proc` / `pg_attribute` に限定し、`vault.decrypted_secrets` の行は参照しない。

### 5.5 brand帰属と稼働中のlease（各表が存在する場合の集計例）

```sql
-- 対象4表のbrand_id列が存在するときだけ。brand名やIDは出さない。
SELECT 'scheduled_posts' AS relation, count(*) FILTER (WHERE brand_id IS NULL) AS null_scope
FROM public.scheduled_posts
UNION ALL SELECT 'posting_windows', count(*) FILTER (WHERE brand_id IS NULL)
FROM public.posting_windows
UNION ALL SELECT 'publish_claims', count(*) FILTER (WHERE brand_id IS NULL)
FROM public.publish_claims
UNION ALL SELECT 'post_execution_logs', count(*) FILTER (WHERE brand_id IS NULL)
FROM public.post_execution_logs;

SELECT count(*) FILTER (WHERE status='running') AS shared_queue_running
FROM public.scheduled_posts;
SELECT count(*) FILTER (WHERE status='refreshing') AS x_refreshing
FROM public.x_account_refresh_state_v2;
SELECT count(*) FILTER (WHERE lease_expires_at>statement_timestamp()) AS x_deletion_live_leases
FROM public.social_mobile_account_deletions;
SELECT count(*) FILTER (WHERE status='in_progress') AS lifecycle_in_progress,
       count(*) FILTER (WHERE status='in_progress' AND owner_lease_expires_at>statement_timestamp()) AS lifecycle_live_leases
FROM private.account_lifecycle_operations;
SELECT count(*) FILTER (WHERE outcome='started' AND lease_expires_at>statement_timestamp()) AS threads_refresh_live_leases
FROM postona_ai.threads_refresh_ops_v2;
SELECT count(*) FILTER (WHERE state='blocked') AS blocked_gate_rows,
       count(*) FILTER (WHERE state='open') AS open_gate_rows
FROM private.account_lifecycle_release_gates WHERE gate='managed_auth_delete';
```

既存行のworkspace帰属の根拠、6表/4列の実データに必要な移行、重複確認の正しいキーは共有DB担当が承認した定義から作る。全表の件数やIDを無条件に取得しない。共有queueの全体件数を見て、個別の送信完了や静止を断定しない。

### 5.6 台帳新旧scope、回復、予定実行

```sql
-- 16のpreflightと同じ旧scope filter。ID/amount/timestampは返さない。
SELECT count(*) AS old_autopilot_rows
FROM ai_ledger.reservations
WHERE request_id LIKE 'postona-auto:%' AND application='postona'
  AND feature='post_generation' AND logical_role='postona.post.generate';

SELECT count(*) FILTER (WHERE status='reserved') AS open_reserved,
       count(*) FILTER (WHERE status='sent') AS open_sent
FROM ai_ledger.reservations
WHERE request_id LIKE 'postona-auto:%' AND application='postona'
  AND feature='autopilot_generation' AND logical_role='postona.autopilot.generate';

SELECT count(*) FILTER (WHERE policy_key='postona.autopilot.all.day' AND NOT per_user) AS all_policy,
       count(*) FILTER (WHERE policy_key='postona.autopilot.user.day' AND per_user) AS user_policy
FROM ai_ledger.budget_policies
WHERE scope_provider='openai' AND scope_application='postona'
  AND scope_feature='autopilot_generation' AND scope_logical_role='postona.autopilot.generate'
  AND scope_subject_kind='user' AND scope_model IS NULL
  AND scope_brand_id IS NULL AND scope_user_id IS NULL AND NOT per_brand
  AND period='day' AND enabled
  AND max_estimated_usd>0 AND max_calls>0 AND max_usd_per_call>0;

-- cron.job投入の許可を意味しない。command/URL/headers/jobid/実名は返さない。
SELECT count(*) FILTER (WHERE active) AS matching_active,
       count(*) FILTER (WHERE NOT active) AS matching_inactive
FROM cron.job
WHERE jobname ILIKE '%postona%' OR jobname ILIKE '%ledger%' OR jobname ILIKE '%recover%';
```

2つのscope対象policyを合計2件と照合する。実scopeに適用される共通cap・競合はG6の範囲で確認。別名のjobは集計されないため、名前の一致だけで実行中/不在を断定しない。Cron/Secretsは担当と対象別承認が必要。

## 6. 確定してほしいこと

1. くろちゃん・G5/G3/G4・共有DB担当で、GAPの正式DDLとG4/G3候補群を採用した1本の前方チェーンを選び、管理環境の版、同一owner条件、個人profile、正式LOGINとmembershipを確定する。
2. H1/G5/F3・H2・H5で、17の旧直行対策、18の退会結果、両退会Edgeとアプリの切替同時性、旧処理再開、managed Authのidentity fenceと公開条件を決める。かぶモリ単独/共通削除を含む合成回帰を必須とする。
3. G6・H2で、共有台帳/保存/消去の採用版、新scopeの2policy、旧行の回復、専用・共通回復の役割分担、他サービスの上限と既存行保全を決める。
4. H1がH2修正版を含む第4候補を固定済み。H3が独立試験。第3候補の共通AI登録と旧試験の差分も確認する。順序、partial rollout、up/downと失敗・再試行を隔離環境で再現した上で、ちゃが候補ごとに受入を判断する。
5. 友也さんとちゃが本番読取りを許可する場合、対象project、許可するカタログと集計、実施担当、時間窓を指定する。読取り承認は書込み承認とは別。各◆の共存、復旧手段、影響、ゲート開放条件を確認するまで本番NO_GO。

**初版調査時の NOT_RUN。** 使い捨てPG17の起動、SQLの構文/適用/rollback実行、本番/共有DBの読取り、migration履歴・実DDL・実role/ACLの確認、Edge deploy、Cron、Secrets、実OAuth/SNS/有料AI、push/PR/merge、製品試験は文書限定のため未実施。本番の存在・実適用・実行中状態はすべて未確認。文書と固定Gitオブジェクトの照合のみ。

返却先は くろちゃん（POSTONA設計責任者・Claude Code）、完了コード C4。
