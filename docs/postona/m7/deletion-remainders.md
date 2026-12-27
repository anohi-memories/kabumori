# M7 退会後に残る画像・監査・投稿結果・AI台帳

対象TASK `postona-h2-deletion-remainders-20261224-17`。設計65 v1.0を照合。退会コードの参照先は `ac9e33aa19a8c055edf83119cf731541160b6ce6`。SQL 16とそのmaintenanceだけはH2の `022ca9577cec58d4cea758b9c8953457c5b440ff` を参照した。以下のファイルと行番号はこの2つのコミットのもの。候補のソースを調査し、稼働環境の状態は未確認。

| 論点 | 確認したこと | 推奨する公開条件 |
| --- | --- | --- |
| 画像 | POSTONAだけ利用終了する経路には素材BOXの実体・メタデータの削除がない。共通アカウント削除はStorageの所有者列で実体を探す | 素材BOXと退会の併用公開前に、POSTONA専用の削除と読み戻し |
| Threads予約監査 | 生の利用者UUID付きの監査行は予約と一緒に消えない。期限も未定義。Xの運用監査行には退会時の削除がある | 公開前に本人行を消す。90日証跡の期限後掃除は維持 |
| 即時投稿 | Xは予約行がDBで `uncertain` なら対象。Threadsの即時投稿は別テーブルにあり、未確定があると退会が止まる | 即時投稿公開前に、対象範囲の明示と未確定時の退会手順を決める |
| 共通AI台帳 | 仮名化するRPCは候補にあるが退会から未接続。SQL 16の回復は費用の確定まで | 共通アカウント削除で仮名化と残存0の確認。POSTONAだけ終了する場合はアプリ限定の方針を決める |

## 1. 素材BOXの実体とメタデータ

- 保存先はprivate bucket `postona-media`。DBの `private.postona_media_assets` は利用者UUID・ファイル名・final/stagingキーを持ち、利用者やworkspaceへの外部キーがない。アプリがstagingへuploadし、finalへmoveしてから完了を記録する（`supabase/candidates/postona_personal_media_box/001_media_box.sql:128–156,388–395`、`apps/social-mobile/src/features/media-box/media-box-client.ts:96–113`）。
- 素材を単独削除するときは、本人のアプリが行を `deleted` にし、Storage APIで両方のキーを消し、同じRPCで空を再確認する。通信失敗や遅れて完了したuploadで物が残り得る。運用者向け `postona_media_orphans()` は列挙のみ。この経路での自動削除・期限は確認できない（`001_media_box.sql:496–534,579–614`、`media-box-client.ts:144–162`）。
- POSTONAだけ利用終了するルートはprovider処理とPOSTONAのDB行の消去を確認して終了し、Storage削除は呼ばない。旧ルートもworkspaceと関連DB行のpurgeのみ。予約にも素材BOXへの外部キーはなく、予約の取消・削除には素材を消す契約がない。素材BOXを独立して使う間は予約削除で素材を巻き込まないのが妥当。終了後は利用権ガードで本人からの通常の読み書き・削除が拒否されるため、運用者かサーバーの掃除が必要（`supabase/functions/account-delete/lifecycle_logic.ts:615–649,784–800`、`supabase/migrations/20260928160000_social_mobile_account_deletion_candidate.sql:567–585`、`001_media_box.sql:218–275,538–575`、Xの `001_postona_x_reservations.sql:77–101`、Threadsの `007_postona_threads_reservations.sql:90–117`）。
- 共通アカウント削除は、本人の `storage.objects.owner_id`（あれば旧 `owner` も）で列挙し、EdgeがStorage APIで削除。削除前の再照合とAuth削除後の残存検知・再掃除がある。ただし素材BOXのメタデータ・final/stagingパスで検索する実装ではない。所有者列の値がNULLまたは本人と一致しない物は列挙されない。必須の列自体がなければ処理が止まる。既存Storageで実際にその物が発生しているかは未確認。メタデータに退会で消える経路も対象ソースで確認できなかった（`supabase/migrations/20261009120000_common_account_deletion_completion.sql:608–668`、`supabase/functions/account-delete/http.ts:177–185`、`lifecycle_logic.ts:1040–1071,1104–1128`）。

**推奨案**　SQLで退会リース・本人・専用bucket `postona-media` を照合し、final/stagingとそのworkspaceの孤立キーを狭く列挙。EdgeがStorage APIでバッチ削除し、再列挙で空を確認した後に素材行を消して完了する。未完了uploadが後から着地するケースも試験に入れる。共通アカウント削除ではPOSTONA用を全体清掃と併用する。アプリは必要な場合に掃除中・再開を表示。かぶモリのbucket・素材・予約には触れない。**もう1案**　掃除機能ができるまで素材BOXを非公開に保つ。運用者の孤立列挙と手作業を既定の完了条件にはしない。

**決定事項**　ちゃ・友也さんに、素材BOXの公開時期、退会時の消去完了期限、進行中uploadで遅れた場合の画面と再開責任を決めてほしい。

## 2. Threads予約の運用監査と90日の証跡

- `postona_threads_resv.audit` は時刻・生の `user_id`・予約ID・操作・JSON詳細。確認したwriterは、本人取消の `cancel`（旧状態等）とlease期限切れの `lease_expired_uncertain`（worker名と期限）。本文・トークンはこれらのwriterに含まれない。RLSと直アクセス禁止はあるが予約・利用者への外部キーもTTLもない。Threads provider cleanupがアカウント行を消すと予約はcascadeするが、この監査行は残る。現行G5/M7の退会から監査行を消す経路は確認できなかった（`supabase/candidates/postona_threads_reservations/007_postona_threads_reservations.sql:90–94,121–133,292–301`、`011_postona_threads_resv_uncertain_audit.sql:35–49`、`supabase/candidates/postona_threads_cleanup/threads_provider_cleanup_candidate.sql:148–169`、`supabase/candidates/postona_ai_v2/15_m6_threads_refresh.sql:450–488,517–545`）。
- Xの運用監査 `postona_x_resv.audit` は同系統でbatch IDも保持する。本人の行をX sagaの `x_revoked` 段階でpurge前に明示削除する（`supabase/candidates/postona_x_reservations/001_postona_x_reservations.sql:124–138`、`supabase/candidates/postona_x_publish_entitlement/002_x_service_end_saga_stop.sql:205–212`）。
- X/Threads共通の `postona_ai.unconfirmed_posts_v2` は別枠。DBで `uncertain` の予約が消えるときだけ、予約ID・provider・本人UUIDのSHA256・origin・時刻・コードを90日保存する。既知のUUIDから照合できる仮名であり、匿名データとは扱わない。期限後は件数読取から即除外され、実体はworkerのmaintenanceによる掃除で消える。X sagaには別途、Xの件数とsnapshotの照合・ACKを経て削除するチェックポイントがあり、SQL10の90日証跡とは寿命も件数経路も異なる（`10_m3a_service_end.sql:39–95`、`17_m7_service_end.sql:34–45`、`supabase/migrations/20260928160000_social_mobile_account_deletion_candidate.sql:94–96`、`supabase/functions/_shared/postona_autopilot/db.ts:83–87`、X saga `002_x_service_end_saga_stop.sql:82–101,183–190,258–276`）。

**推奨案**　公開前にThreads provider cleanupのSQLで本人の運用監査行を消し、残存0を確認する。既にアカウントが消えた再開経路にも適用し、90日証跡は維持する。Edgeは既存の失敗・再開経路を使い、アプリ変更は不要。かぶモリには影響させない。**もう1案**　運用監査に明示的な保持期限が必要なら、本人識別子と予約への結び付きを外して期限掃除を追加する。保持の必要性が決まるまで生UUID付きの無期限保持は公開条件にしない。

**決定事項**　ちゃ・友也さんに、通常の運用監査を退会時に消す方針、90日の目的・満了後の削除責任、再照合可能な仮名としての扱いを確認してほしい。

## 3. 即時投稿の結果不明と退会時表示

- **X即時投稿**は `post_now_begin` が同じ `postona_x_resv.reservations` に `draft_id=single:…` の行を作る。送信結果不明・lease切れでDBが `uncertain` なら、予約と同じ削除トリガーで90日証跡に入り、X sagaのsnapshotにも入る。今の証跡は `origin=manual` であり即時と手動予約の内訳は残さない。HTTPだけが結果不明（read-back失敗等）でDB側は `published` や未確定の `claimed` である場合、HTTPの件数と証跡件数は同義ではない。X退会sagaは期限切れを確定し、残る送信中は止める（`supabase/candidates/postona_ai_v2/07_m2e_manual_quota.sql:128–159,170–182`、`supabase/functions/_shared/postona_reservations/single_post.ts:214–228,276–287`、`10_m3a_service_end.sql:54–81`、`002_x_service_end_saga_stop.sql:166–197`、`lifecycle_logic.ts:592–608,643–649`）。
- **Threads即時投稿**は `public.threads_manual_publish_attempts`。アカウント削除でcascadeするが90日証跡のトリガー対象ではない。 `creating_container` / `publishing` / `publish_returned` / `uncertain` があればprovider cleanupが `PUBLISH_IN_FLIGHT` で停止するため、現行の通常退会で未解決行を黙って消す挙動ではない。照合で `published_unidentified` になったものは投稿の存在自体は確認済みで個別投稿の特定ができない。これも90日の予約件数には含まれない。退会後の `threadsPostsUnconfirmed` は90日以内のThreads予約だけを数え、読取不能は `null`。したがって即時投稿を含む正確な総数はこの値では返せない（`supabase/candidates/postona_threads_publish/threads_manual_publish_candidate.sql:116–153`、`threads_provider_cleanup_candidate.sql:123–169`、`supabase/functions/_shared/social/threads_manual_publish.ts:312–354,413–449`、`17_m7_service_end.sql:34–45`、`lifecycle_logic.ts:357–364`、`supabase/functions/account-delete/user_notices.ts:164–169`）。

**推奨案**　公開前に、Threads即時の未確定は現行の停止を維持し、再送なしの照合・運用者引き継ぎと、画面が数える範囲を明記する。Xの既存表示は「予約」から「投稿」に見直す。即時機能が無効の間はDB拡張を後にできる。**もう1案**　照合不能でも本人の退会を終えられる仕様を採る場合、SQLで稼働中を除き、投稿の可能性が残る即時試行だけを削除前に種類と期限付きの最小証跡へ移し、Edge/アプリで予約と即時を識別する。生の本文・利用者UUID・tokenは証跡に移さない。container作成だけの不明や投稿済みだがID未特定は別扱い。かぶモリ投稿記録には触れない。

**決定事項**　ちゃ・友也さんに、照合不能のとき利用終了を止めるか証跡へ退避して認めるか、利用者へ現在の未確認件数と退会時点の件数のどちらを返すか決めてほしい。

## 4. 共通AI台帳の仮名化と回復順

- `ai_ledger_erase_user` は既存候補SQLに定義されている。本人の予約・usage event・予算bucket・本人ポリシーのIDを新しい仮名へ置換し、本人ポリシーは停止・改名・note消去。費用と件数を保持する。未処理のcall rowがあれば `CALL_STORE_NOT_FORGOTTEN`、`reserved` / `sent` があれば `LEDGER_IN_FLIGHT`。他のポリシーが本人を記述している場合や改名衝突でも拒否し、末尾で本人IDの残存を検査する。EXECUTEは所有者とservice_role。照合した `origin/main` には台帳本体があり、消去SQLとcall store SQLは対象候補HEADにのみある。適用状況は未確認（`supabase/migrations/20261017150000_ai_ledger_user_erasure.sql:185–268,276–311,395–408`）。
- 対象コミットの製品Edge呼出し・退会候補SQLではこのRPCの呼び出しが見つからなかった。参照した実呼出しは隔離試験（`docs/postona/m5/ledger/ledger-functional.sql:179–190`）。 `withdraw_postona` と共通アカウント削除の両方が通る `endPostona` は `erase_postona` からfinishへ進む。既に終了／未登録の場合も仮名化へ進まない。旧ルートやかぶモリだけの利用終了にも配線は見つからなかった。POSTONAの設定・同意・生成claimを消しても、`ai_ledger` に元のIDが残り得る（`supabase/functions/account-delete/http.ts:43–65`、`lifecycle_logic.ts:403–416,615–649,784–800,942–969,1040–1074`、`10_m3a_service_end.sql:135–159`、`15_m6_threads_refresh.sql:450–457,532–545`）。
- SQL 14は本人のlifecycle lockを取ってclaimと利用権を照合してからreserve/markし、SQL 16はユーザー単位の共有ロックを使う。16のdaily recoveryはclaimが消えても自動生成用ledgerを直接回復する。期限切れの未送信はrelease、sentは15分後に上限計上で確定。利用者仮名化は行わず、手動・かぶモリ・別scopeにも及ばない。予約を早期に消したり送信済みを未送信扱いしたりすると費用が欠ける（`14_m5_ai_ledger.sql:146–165,188–210`、`16_m7_generation_ledger.sql:45–60,153–200`）。

**推奨案**　共通アカウント削除は公開前にG5/G6がEdgeとSQLを配線し、本人の新規AI処理を先に止め、未確定の処理をsettle/releaseまたは正規回復させ、call storeを忘却し、台帳仮名化、残存0の読み戻し、完了確認の順にする。未確定があれば再開可能な停止とし、SQL 16は既存daily権限の定期処理に任せる。16だけでは別scopeは回復しないため、それぞれの権限と回復契約をG6と確認する。別サービスのデータを残すPOSTONAだけの利用終了には、全アプリから当人を消す既存RPCをそのまま呼ばない。**もう1案**　POSTONAだけの利用終了にも仮名化が必要なら、G6承認のアプリ限定仮名化と件数照合を別途設計する。全体bucket・他サービスの会計値は変更しない。アプリ対応は「処理待ち／再開」表示に限定できる。

**決定事項**　ちゃ・友也さんに、POSTONAだけ終了する場合の費用データの保持範囲・期間、共通アカウント削除時のかぶモリを含む全体仮名化、回復待ちの運用担当と完了期限を決めてほしい。

## 検証範囲

- 設計65、固定HEADのSQL・Edge・アプリの関連箇所、SQL 16のローカル候補を読み合わせた。Threads cleanup、即時投稿、X sagaの参照SQLは隔離世界manifestのpinと対象HEADでblobが一致した。
- NOT_RUN　DB起動・apply、製品テスト、Storage実体・実SNSの確認。本TASKはソース調査と文書のみ。上記の条件付き判定を稼働環境の観測結果として扱わない。
