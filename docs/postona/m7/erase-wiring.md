# POSTONA 退会時のAIデータ消去配線調査

TASK登録 2026-12-23 JST、H4 / postona-h4-policy-and-erase-survey-20261223-13。設計50 §2、47、26、26aに基づく読み取り調査。実装・本番確認・実通信は未実施。本番 NO_GO。

## 1. 調査した版と現行の順番

- H4起点 `a22df1895ef9d446fe63bbafcec250ac54a3986b` の `supabase/functions/social-mobile-account-delete/{delete_logic,http}.ts`、`account-delete/{lifecycle_logic,http}.ts`、migration `20260928160000_social_mobile_account_deletion_candidate.sql`、`20261001150000_common_account_lifecycle_foundation.sql`、`20261009120000_common_account_deletion_completion.sql` を確認。ローカルorigin/mainの参照 `6ddb725c47fda021e2648b265d787a9dcd24eeae` も旧来のX先行型。今回の配線先には、下記G5候補の後続連鎖が必要。
- W-G4Rで固定済みのG5コミット `21a5cad4b71de63265db8517da93c6efc60cdde8` のGitオブジェクトを読み取った。別worktreeのcheckoutや変更はしていない。次の3 migrationはW-G4RのSHA256と一致。
  - Phase 6 `20261013120000_common_account_service_deletion_ownership.sql` — `ce10e9736812292630b99da7d2636a1d9d48b11cddbbd1701dd5919c26ad5f68`
  - Phase 8 `20261013140000_common_account_service_reconciliation_facts.sql` — `5745621a188f30ec3ff6c40ca8bebb2b450b0bc2dba53d94a62fc4aebfe3ad9f`
  - Phase 10 `20261015120000_common_account_x_unconfirmed_snapshot_record.sql` — `766e6fce56ef56c2ede40f77b870bcef7600f83701130ba6324dbc0fc2ff0a27`
- 同コミットの `account-delete/lifecycle_logic.ts`（`endPostona`、`handleWithdrawPostona`、`ownedDeletion`）、`http.ts`、`provider_cleanup.ts` の呼出箇所、`provider_registry.ts`、`x_unconfirmed.ts`、`user_notices.ts` を確認。Threads登録は同版では空で、接続済みでadapter未登録なら副作用前に拒否する。G4の `threads_provider_cleanup.ts` と `supabase/candidates/postona_threads_cleanup/threads_provider_cleanup_candidate.sql` を別に確認した。これは候補の挙動であり稼働中の本番構成は未確認。

### G5の退会オーケストレーター

| 順番 | 状態・鍵 | 処理 |
| --- | --- | --- |
| 1 | 未取得 | 本人Bearer照合、最近の再認証、確認文言、scope/版、provider存在、remote未確認同意を読む。共通削除はmanaged deleteのrelease gateも読む。 |
| 2 | G5の共通削除のみ | `begin_common_account_deletion` が確認版を束縛し、accountをdeletingにする。`claim_common_account_deletion` でaccount operation lease（既定600秒、fence）を保有。 |
| 3 | G5サービス終了 | `begin_service_deletion(user,'x_autopost')` がentitlementをdeletingにする。Phase 6の `claim_service_deletion` がservice operation leaseを発行（既定600秒、fence）。共通削除内ではaccount operation ID・leaseの提示も必須。 `owned()` は親とserviceの両leaseを更新・再検査する。 |
| 4 | service lease（共通時は親も） | `endPostona` のprovider snapshot、acknowledge remote-unverified、adapter確認。現候補は非X（Threads等）を先に `runProviderCleanups`。Threadsは自身の資格・行・OAuth stateを消してread-backする。 |
| 5 | service lease + X saga固有lease | Xを `social-mobile-account-delete` に本人tokenで委譲。下表のsagaでXの資格・workspaceを消す。X不明件数とsnapshotをG5のoperationへ記録してから、そのsnapshotだけack。provider結果も記録。 |
| 6 | service lease | `finish_owned_service_deletion` がprovider状態・ack・footprintを再検査し、entitlementをendedにする。leaseはfinallyで解放。POSTONAだけの終了ならここで返す。 |
| 7 | account lease（共通削除のみ） | かぶモリをwithdraw（profile cascade）、全サービス終了を確認。sessionをrevokeしcheckpoint、必要なApple revokeのintent/settlement、Storage APIで消去（再列挙）、owned prepare・再検査、管理Auth削除intent、Admin APIでログイン削除、completeのread-back。 |

Phase 6の `private.account_lifecycle_cleanup_authorized(user)` は共通削除のcleanup段またはx_autopostのservice deletionがin_progressで、所有leaseがwall clock上有効な場合だけtrue。引数はuserのみで、個々の呼出元leaseそのものを照合する関数ではない。G5の `owned()` とSQL側の再照合の両方が必要。

### X sagaの独立した鍵と削除

| 順番 | 状態・鍵 | 処理 |
| --- | --- | --- |
| 1 | 未取得 | social_only/social_and_loginをpreview、X前置検査でnon-Xがあれば409、本人再認証。 |
| 2 | X deletion lease（既定300秒） | `social_mobile_account_deletion_acquire` は本人削除のadvisory lock、決定的workspace lock、削除行を取る。ブランド停止、全social accountのpublish_enabled=false、X refresh rollout off、pending scheduled_postsをfailedにする。資格集合を束縛。 |
| 3 | X lease | `stop_x` がX publish authority revoked、planned予約をcancel、期限切れclaimedをuncertainにして証跡をcheckpoint。実行中なら停止状態を保ったまま拒否する。 |
| 4 | X lease | startedのときだけ資格読取、X revoke、資格fingerprint照合、`mark_x_revoked`（x_revoked）。social_and_loginで対象のApple revokeとcheckpoint。 |
| 5 | X lease | 再度 `stop_x`、x_revokedでpublish authorityとX予約auditを除去。 `purge` は資格集合と指紋を再照合後、X refresh state/rollout、OAuth state、publish関連、scheduled_posts、social_accounts・Vault秘密・brands等を削除。予約はaccount/brandのFK cascade。state=purged。 |
| 6 | X lease | `finalize` はworkspace残存を確認。旧social_and_loginではauth.users SQL DELETEに進み得る。G5の新経路はsocial_onlyを要求し、ログイン削除は最終の共通管理Authに限定する。 |

F3 `002_x_service_end_saga_stop.sql` はleaseをlock待ち後・書込後にwall clockで再検査し、Xのuncertain集合を永続化する。non-Xがあると拒否するため、Threadsがいる状態で `stop_x` を単純に先行実行することはできない。

G4 Threads cleanupはworkspace lock→account row→G5 predicate再検査。即時投稿のcreating_container/publishing/publish_returned/uncertainや共有secretがあればreconciliation_required。OK時はThreads OAuth state・Vault access secret・SNSアカウントを除去し、manual publish permissions/attempts/nonces/custodyがcascade。Threads予約もsocial account FKによりcascade。Meta側grantの解除は確認不能で `local_removed_remote_unverified` を返す。G5 adapterは結果不明を安全側に扱う。

## 2. 消去を呼ぶ位置の比較と推薦

現状の `supabase/candidates/postona_ai_v2/10_m3a_service_end.sql`（50 §2の対象）は、利用者自身のaccount lockとG5 cleanup predicateの下で、STOP行、日次開始・quota、claims/runs/receipts/consent/settings/plans、X refresh ops/requests等を削除し、残存0を確認する。一連の失敗は例外ブロックでロールバックする。生きた開始、AIのX claimed、Threads claimed、刷新中を拒否する。**両予約表に1行でも残っていれば `POSTONA_RESERVATIONS_REMAIN`。** 終端/cancelledの予約も対象。既存 `stop_x` は予約を削除しない。

`service_end_guard_v2` はx_autopost entitlementのended遷移とcommon_accounts DELETEを妨げる。製品entryにはerase呼出なし。現在の合成結合試験 `supabase/functions/_shared/postona_autopilot/m4_integration.ts:188-204` はThreads/X接続・workspace削除後にeraseを呼んでからfinishする。残存0の確認にはなるが、設計50の「接続情報と本人の場所を消す前」を満たさない。

| 候補位置 | 評価 |
| --- | --- |
| X sagaの最初のstop_x〜credentialsの間 | Xの送信停止後だが、現G5ではThreads情報は既に消えている。non-X拒否、G5サービスleaseを持たない旧直行経路、POSTONAだけ/共通削除の分岐も問題。 |
| X saga完了後、G5 finish_owned_service_deletion直前 | 現合成試験と同じ。10の予約残存条件を満たしやすくleaseはあるが、接続・workspaceが先に消え、refresh/本人帰属の確認順も失う。 |
| G5 endPostonaのprovider削除前（事前チェック/同意記録/lease確保の後、停止・予約清掃を明示してからerase） | **推薦。** POSTONAだけと共通削除で同じ入口を使え、後続provider削除・終了記録への進行を制御できる。既存のままでは予約残存条件に当たるため、持ち主の承認による補助処理が必要。 |

推薦する具体的な一本道は以下。

1. G5 `endPostona` の非X adapter呼出の直前、provider snapshot・事前同意・service lease（共通時は親lease）を確認した位置に、専用の停止/予約消去/AI消去stageを設ける。この段を通らずprovider削除へ進めない。entitlement=deletingとG5 lifecycle/owner epoch gateを保持し、既存のAI開始・保存・送信・X/Threads予約・即時送信・refreshの入口が新規処理を拒否することを全経路で確認する。
2. 既存X/Threadsの停止手段を共用する所有者専用のpre-provider処理が必要。全経路の送信を止めて生きた送信・不明な即時投稿・資格延長は待機/照合。期限切れのreservation leaseは既存sweepでuncertainにする。設計47 §1のM6 Threads延長の残存/待機も合流後に含める。10分超の即時処理を延長受付が待たない規定を、退会時の不明投稿消去に流用しない。
3. 停止下の安全な予約について、持ち主のSQLが手動・AIのX/Threads予約を明示的に消す。先にX旧checkpointへ同じ不明予約IDを保存し、新しいuncertain BEFORE DELETEトリガーで90日証跡を同じtransactionに残す。既存X stop_xのnon-X拒否を緩める方法は取らず、F3/G3/G4がcheckpoint/停止の安全な内部関数を共用できる設計を決める。接続情報・workspaceはまだ残す。DELETE中はFKとトリガー保持、他人/共有workspaceの除外、予約/即時処理/refresh実行中の再検査を行う。
4. G5がowner wrapperで操作ID・user・両lease・scopeを同じaccount lock下で再検査し、`postona_ai_service_end_erase` を呼び、残存と結果をG5の当該operationへ永続記録する。既存RPCはuserのみを受けるため、Edgeでの単発stillOwnedだけに依存しない。失効・takeoverのときは止め、DB側でもwall clock判定を行う。既存のaccount lockとX saga deletion→workspace→row lockの順の統合を各所有者が設計・試験する。消去段は再実行しても他人を触らず、同じ証跡を増やさない。
5. 確認済みok後、現行Threads→X saga→G5 finishの順を継続。finishでもprovider・予約・AI残存と消去checkpointを確認。本段に成功した後の応答消失も下記の操作記録/再読取で回復する。

G5共通削除の `already_ended/not_registered` 分岐では、provider残存の掃除がaccount leaseだけで動くため、旧版データのAI残存が0と確認できない場合にも、同じ安全な消去段をaccount scopeで通す必要がある。POSTONAが未登録で実際のfootprintが無いときは無作用。誤って別サービス内のデータを消さない。

## 3. 消去結果の扱い（提案する固定UI文言）

| RPC結果 | 画面・状態 | やり直し |
| --- | --- | --- |
| ok + 正しいunknownと消去記録 | その消去段を完了し次段へ。不明件数があれば「結果を確認できていない投稿がN件あります。SNSで確認してください。」全退会完了はfinish/read-back後。 | 同じoperationの再読取は可。 |
| BUSY | 「処理が混み合っています。少し待ってから、もう一度お試しください。」409。停止・既存lease処理を維持。 | owner確認後、時間をおいて再試行。 |
| POSTONA_POST_IN_FLIGHT | 「投稿処理が進行中です。投稿結果が確定するまでお待ちください。」409。削除を進めない。 | 完了/安全なsweep確認後。結果不明は照合対象。 |
| CREDENTIAL_REFRESH_IN_PROGRESS | 「SNSの接続情報の更新中です。時間をおいてもう一度お試しください。」409。 | 有効lease終了・必要なsweep読取後。 |
| POSTONA_RESERVATIONS_REMAIN | 「予約の削除が完了していません。少し待ってからお試しください。」409。 | 予約清掃の必要条件を再確認し、継続する場合は運営。未処理を強制DELETEしない。 |
| POSTONA_AI_DATA_REMAINS | 「自動投稿データの削除を確認できませんでした。運営で確認します。」不完全/照合扱い。 | 問題解消・安全確認後だけ。未知例外もこのcodeになるため無限retryしない。 |
| DELETION_NOT_IN_PROGRESS | 「手続きの確認期限が切れました。もう一度手続きを確認してください。」409。 | 通常のG5 preview/begin/claimから権限を取り直す。旧leaseで再実行不可。 |
| 応答消失、形不正、HTTP/RPCエラー | 「削除結果を確認中です。少し待ってから手続き状況を確認してください。」完了扱い不可。 | 同じoperationのcheckpoint/残存/ownerをread-backし、未確定なら停止下で再取得しidempotent SQL段だけを再試行。外部SNS・Apple等の再送を意味しない。 |

DBのP0001等の原文、ユーザーID、予約ID、資格・本文は画面/logへ出さない。G5 `user_notices.ts` の固定noticeとreason allowlistを正式に追加する。コードの未知値やunknownの型不正は失敗扱い。10の例外は削除を巻き戻すが、G5の退会中・送信停止自体は解除しない。

## 4. 不明件数を二重計上しない契約

- F3旧証跡 `public.social_mobile_account_deletion_x_unconfirmed` は `subject_sha256,reservation_id` の集合。stop_xが読み、G5 Phase 10の `record_owned_service_deletion_x_unconfirmed(...,p_count,p_snapshot)` が記録した後、その正確なsnapshotだけackで消える。G5の件数は最大値を保持し、snapshotは最大16。件数単独では同じ集合か別集合か判定できない。
- 26a/10の新証跡 `postona_ai.unconfirmed_posts_v2` はprovider、reservation_id、subject_sha256、origin、時刻、固定codeを90日残す。uncertainのX/Threads予約（手動・AIとも）を消す全経路のBEFORE DELETEで原子的に保存する。期限内のX・Threads countを10のunknownとして返す。G5のackで新証跡を消さない。匿名化ではなく仮名化であり本文・資格は保存しない。
- 同じX予約が旧新両方に存在する。単純加算は重複、maxも相異なる集合を取りこぼす（旧{A,B}、新{B,C}なら正解3、和4、max2）。過去のACK済み件数と現在の件数からも復元不能。推奨は、停止と全送信settleが確認された同一stageで、旧表のX ID集合と新表の期限内ID集合を、subject一致で `(provider,reservation_id)` の和集合にするSQLを所有者が実装すること。Threadsの件数は新表のThreads集合から計算。旧表だけに残る未ACKのXも含む。
- G5 operationにX/Threads別の統合件数と集合の固定snapshotを、旧ACK前に永続記録する。再読取・同じoperationの再実行は固定結果を返し、期限経過やACKによって減らさない。集合変化時は未ACKの新しい集合を読み直してから記録する。すでにACKした旧集合のIDが消えた後に別集合が増えた場合は件数からの復元を禁止し、G5が証跡を照合する。必要なら当該操作の安全な集合識別子（保存期間含む）をG5が別承認で設計する。単純な足し算・最大値の流用で代用しない。
- F3手続きの既存snapshot compare-and-clearは維持し、統合集計のdigestで旧ACKを代用しない。新証跡を90日保持するため新たな退会（別operation）にも過去の期限内のものが出得る。本人には「X N件／Threads M件、SNSで確認」と表示し、投稿結果不明は退会したことと区別する。完了時・再試行・already_ended・共通削除の応答で同じ件数が返る契約を決める。既に消えたログインの事後確認はG5管理記録で扱う。

## 5. 3種類の終了・削除

| 操作 | 消す/止める対象 | 保持する対象 |
| --- | --- | --- |
| POSTONAだけ終了（x_autopost） | 上記AIデータ、X/Threadsの手動・AI予約と接続Workspace/資格、所属するPOSTONA投稿データ、entitlement ended。X revoke、Threads remote未確認同意。 | 共通ログイン・かぶモリprofileとデータ・他サービス。90日不明証跡および必要な手続き監査。画像は現候補で不可視のまま残る（§6）。 |
| かぶモリだけ終了（kabumori） | 既存 `withdraw_kabumori_service` の対象profile cascade、kabumori entitlement ended。 | 共通ログイン、POSTONA entitlement、設定・同意・予約・投稿・画像・X/Threads接続・POSTONA証跡。POSTONA消去RPC/停止/adapterを呼ばない。 |
| 共通アカウント削除 | G5 account leaseのもとでPOSTONA終了→かぶモリ終了→セッション/必要Apple→本人Storage→管理Auth削除・read-back。 | 仮名化された90日投稿証跡、必要な法令/会計の記録のみ（期間とscopeは所有者が決める）。他人・共有のデータ/資格は消さない。 |

旧X saga scopeは `profiles` の存在でsocial_only/social_and_loginを決める（20260928160000 migrationのscope関数）。G5のPOSTONA-only及び共通削除の前置検査はsocial_onlyしか受けない。したがってPOSTONAだけ登録した人/既にかぶモリを終了した人は現候補では拒否され得る。旧social_and_loginがauth.usersを直接消す経路に逃がすことは不可。G5・F3が「POSTONA終了は常にログインを保持、共通削除のAuthはG5最終だけ」となるscope契約を別途直し、POSTONAのみ、かぶモリ両方、かぶモリ終了済みの各状態を試験する。

## 6. 消し忘れ・画像・手動投稿の調査

| 対象 | 現コードで確認した挙動／残るもの |
| --- | --- |
| X予約・batch・single_post_bindings、承認/通知 | X account/brand FK cascade。X stop_xがauditを明示削除。予約のuncertainは10のトリガーで証跡を残す。送信前の停止確認と、新しいpre-provider段のFK順が必要。 |
| Threads手動/AI予約、手動即時投稿attempts | account cascadeのため現provider cleanupで消える。送信未確定attemptはcleanupがreconciliation_requiredを返すので安易な解除は不可。 `postona_threads_resv.audit`（007、user_id/reservation_idの独立表、FKなし）は10にもG4 cleanupにも明示削除なし。保持/仮名化は007のコメントで未決。G3/G5が決定して明示処理する。 |
| legacy即時/共有queue | X stopでscheduled_postsのbrand_post running/pendingを検出し、purgeが当該workspaceのscheduled_posts、publish_claims、post_execution_logs、fingerprintsを消す。共有queue全体は対象外。Threads manual attempts/nonceはprovider専用cascade。予約外の結果不明な即時投稿の証跡を予約のcountに混ぜる契約は見当たらず、必要ならG3/G4/G5が照合手段と重複IDを決定する。 |
| POSTONA画像/動画 | `supabase/candidates/postona_personal_media_box/001_media_box.sql` の `private.postona_media_assets` はowner_user_id・workspace_id・final/staging pathを持つ独立表でAuth/brand FKなし。 `postona-media` private bucketの本人オブジェクトを持つ。G5 media contract（`docs/common-account/g5-02-05-personal-media-box-contract.md` Lifecycle節）はPOSTONAだけ終了では到達不能になるがbytesは残す方針。10/X purge/Threads cleanupはこのmetadata/bytesを消さない。 |
| 共通削除のStorage | `account_lifecycle_storage_inventory` → Storage API（SQL DELETE不可）でownerのobjectsを再列挙、owned bucketなら停止。遅れてstaging uploadが着地する場合の再読取必須。現G5候補に独立media metadataを明示消去する配線が見当たらない。Auth削除で自動cascadeする前提は誤り。対象owner/workspaceのstaging/final、孤児、purged metadataの完全消去をG5が決める。POSTONA-onlyでbytesを消す方針に変更する場合は、専用scopeのowner判定・Storage API・late upload再検査を追加し他サービスの画像を保持する。 |
| 共通AI費用台帳 | 14のclaim-bound ledgerは退会/claim削除後の既送信精算も扱う。10はPOSTONA専用の状態を消すが共有台帳を包括消去しない。 `20261017150000_ai_ledger_user_erasure.sql` の主体全体の仮名化は独立した境界で、G5/G6が共通アカウントの削除時の接続を要確認。POSTONA-onlyで他サービスの台帳まで消去しない。 |

本番schema/permissions/オブジェクト現存の事実は未確認。上記は候補SQLとソースに対する結果。

## 7. 変更候補・持ち主・必要な試験（別TASK）

- **G5** — `account-delete/lifecycle_logic.ts` の `endPostona`、`ownedDeletion` の旧データ分岐、`http.ts` のRPC登録、`user_notices.ts`、fakeと試験。Phase 6/8/10を前提とするowner専用の新stage・操作結果記録/read-back、finish gate、二重計上防止（X/Threads区分）、UI notice・scope契約を決める。G5の現行登記版がH4起点に無いことを統合前に確認する。
- **G3/F3・G4** — X/Threadsの停止/sweep/pre-provider予約cleanup、F3旧証跡checkpointと正確snapshot ACK互換、G4即時送信/refreshの終了確認、Threads auditの保持方針。G4のprovider registry/権限はG5承認と一体。G4のremote grant未確認の合意を維持。
- **POSTONA AI設計担当（くろちゃん）** — 10の呼出と予約残存条件の契約、50 §2のpre-provider順、47 §1 M6のrefresh残存、10の再検査・rollback、未確認証跡90日とプライバシー説明。既存合成試験の「provider削除後にerase」を新しい順に移す。
- **G5/G6、G5媒体担当** — 共通台帳のアカウント消去とPOSTONA-onlyのscope、media metadata/bytes、遅延upload、正当な保持期間。ユーザー画面にX/Threads別の件数、待機/照合/remote未確認を明記。

合成試験の最低範囲。

1. 3操作 × POSTONAのみ/両登録/かぶモリ終了済み/既退会/未登録、他人や共有workspaceあり。かぶモリのみではPOSTONAの行、credential、media、予約が完全不変。G5他サービスも保持。
2. pre-providerの前置停止がX/ThreadsのAI・手動予約・即時・refresh全入口で効く。停止前の既送信・claimed・uncertain/expired、M6延長、10の各code、lease待ち・自動失効（wall clock）、2端末競合とtakeover、lock順、他workspaceの同時操作を確認。
3. 予約行が残っていると拒否し、事前cleanup後に10が残存0を返す。providerの書込や資格/Vault/brands DELETEが消去checkpoint前には0。失敗時は削除rollbackと停止維持。RPC成功の返事消失・record失敗・finish失敗・provider失敗・ACKの返事消失からの再開で二重消去/二重計上/外部再送なし。
4. X旧集合と新X集合の完全重複/部分交差/非交差、legacy-only、ACK後、同じ件数の集合入替、Threads manual/AI unknown、期限前後、過去の退会・再登録。件数/固定snapshotのread-back、同じoperation結果不変、90日証跡は旧ACKで消えない。API roleから生の証跡読書き不可。他人のunknown混入0。
5. service_role直行、期限切れ/誤parent lease、匿名/ユーザー呼出、旧social_and_login直行（G5契約上は拒否）、rollbackと権限表、media final/staging/孤児/late upload、共通台帳と他サービス保護。全て偽物/使い捨て環境で独立検証。

判定。**G5の所有lease内の非X provider削除前に停止・予約清掃・AI消去を1段として配線する案を推薦する。** 現状の製品呼出0、既存10は全予約残存を拒否するため単純なRPC追加だけでは成立しない。上記を所有者間で確定し、別TASK・安全レビューで実装するまで未接続、本番NO_GO。
