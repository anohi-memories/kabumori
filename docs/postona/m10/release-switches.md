# POSTONA 公開スイッチと停止手順

**公開判定は NO_GO。** 第7候補 `647720546ce95d8d925c6ee631c6506a760c582a` を基準に、ソースの34定義はすべて閉じている。実際に配布されたアプリ、稼働中のサーバー、設定、DB、起動予定はこの照合の対象外。各段は個別承認後に、担当者が限定対象で実施するための手順。

## 1　何をいつ公開するか

先に「止める・解除する・退会する」を確保する。新規操作はサーバーを限定公開してからアプリを配る。投稿を保存する権限、保存した投稿を送る権限、定時に処理を起こす権限を分けて確認する。**現行版には利用者単位の公開対象を決める機能がない。** 対象を限定できなければその段を止める。

| 順 | 公開するもの | 最初の合格条件 | 現時点の判断 |
|---|---|---|---|
| 0 | 共通の本人確認、操作停止、利用終了・退会 | 別人拒否、途中からの再開、既存利用者の保護 | 共通担当の確認待ち |
| 1 | 結果照合、保守、Metaからの削除受付 | 結果不明を再送せず、削除要求を永続化できる | Metaの記録先が未接続 |
| 2X・2T | XとThreadsの接続・解除、資格の延長 | 接続しただけでは投稿できず、離脱できる | OAuthは媒体別。X更新と送信を分離できるまで保留 |
| 3X・3T | 1件ずつ本人が確認して即時投稿 | 同じ依頼を繰り返しても外部に1件 | 実SNSごとに別承認 |
| 4X・4T | 手動予約の保存、次に配信、最後に定期起動 | 取消・世代変更・期限超過・結果不明を照合 | Xの016とscheduleは別承認。Threadsは配線不足 |
| 5 | Xの承認候補・通知 | 承認1回で予約1件。却下・重複で増えない | 既存の配信処理が拾う点に注意 |
| 6補・6 | 素材BOX、AI設定と同意・停止 | 本人限定、既存の同意・停止状態を照合 | 一時規約とAPIの書込範囲を要確認 |
| 7 | 生成のみ | 残高と使用記録が合い、生成物は公開されない | 有料AIの別承認が必要 |
| 8 | AIによる実送信 | 送信先と1回の結果を検証し、停止が効く | XとThreadsの同時有効化に注意 |

**先に解決する3点**

1. **S04＋S05はX資格の更新とX・Threads送信で共通。** 古いキューや定期起動が残れば、更新だけを試すつもりでも送信が始まり得る。資格は接続を維持するためのトークンを指す。更新は投稿開始前に必要だが、旧設定を使った更新単独の公開は保留する。
2. **Threadsの手動送信、予約送信、AI送信は別経路。** S20・S21を止めても、S25の直接投稿やS05のAI送信を止められない。S12の本番入口も未接続。
3. **ボタンを隠しても、配信は止まらない。** サーバーの受付を止めても既存の予約、実行中の処理、端末に残る旧版は存続する。事故時は次の順に対処する。

---

<a id="stop"></a>

## 2　事故時の最初の操作

| 優先 | 閉じる順番 | 閉じた後に確認すること |
|---|---|---|
| 直ちに | 新しい配信の定期起動と直接呼出しを停止し、対象の投稿許可とAIの送信権限を止める。XのS24、即時S09・S25、AI送信S05、独立したThreads予約の入口を同時に遮断 | 反映済みの全版と呼出し元を照合。HTTP入口の停止だけでは実行中の処理が残る。送信直前のDB判定も確認 |
| 続けて | 課金生成の起動とS02を止める。S04を閉じて3入口の受付を止め、S03は更新の必要性を確認して別に停止 | 既発行の送信許可、更新中の資格、課金の確保・確定・返却を件別に照合。生成と送信の予定を別々に止める |
| 新規を止める | S01の承認、S08・S10の予約作成、S07の再開、S15の新規接続を制限する。アプリは対応するAを閉じて再配布 | 先に本人用の取消、停止、解除、未確定結果の確認経路を確保。同一入口の全停止でこれらも失う場合は、管理担当が既存依頼を引き受ける。追跡先がなければ受付を広げない |
| 収束させる | 安全に使える照会、削除、通知、利用終了、保守を残し、残件を照合してから縮小 | 対象・媒体・実行世代別に、処理中、未送信、結果不明、未決済、退会保留の数と期限を記録。再開は別承認 |

- **引受前と送信途中を分ける。** leaseは他の処理との二重取得を防ぐ期限付きの担当権。未送信を証明できたら担当権の解放を確認する。外部に渡った可能性があれば完了記録を優先する。タイムアウト、結果保存失敗、Threadsの作成済み容器は失敗確定と扱わない。重複を防ぐ要求IDと媒体側の投稿IDを照合し、同じ投稿の手動やり直しを止める。
- **予約済み。** スイッチを閉じてもDBの予約は残る。停止中の期限到来分を媒体別に取り出し、取消・再確認・処理中を区別する。旧接続を経た予約は本人の外部IDと接続世代を再照合する。滞留した一覧の一斉送信は禁止。承認待ちと承認から作られた予約は別々に確認する。
- **終了途中。** 新規投稿を止め、既存の利用終了処理を元の操作IDで再開する。資格更新中、送信中、結果不明では消去を急がず、照合・保全を続ける。POSTONAだけの終了で共通ログインを消さない。共通退会は各サービスと台帳の残件を確認後に認証削除へ進める。共有 `social_accounts` は維持して修正版を前方適用する。
- **旧版。** 端末の画面は即時には変わらない。旧API、DB関数の直呼び、既存セッションでも権利判定が拒否することを確認する。受付拒否を確認できない場合は対象の書込・送信入口を遮断したままにする。端末上の未確定表示や再ログインを送信結果の証拠に使わない。

### サーバーとアプリが揃わない場合

| 組合せ | 利用者から見える状態 | 判定 |
|---|---|---|
| Aだけ公開 | 接続・即時投稿は準備中／利用不可に戻る。X・Threadsの予約と承認は読込や保存に失敗。AI画面は通信できず停止も確認できない | ⚠ 通信断と拒否を分ける。古い受付の成否は元の要求IDで確認 |
| Sだけ公開 | 画面は非表示・準備中・端末の無効ストアのまま。旧版や直接の呼出しは認証・権限が通れば処理される | **危険**。予約配信、資格更新、AIはアプリなしで動く |
| 予約受付だけ公開 | 保存は成功しても期日に送られない。承認でも同じ危険がある | **危険**。試験利用者以外の受付を止める |
| 配信だけ再開 | 変更・取消できない古い予約が実行され得る | **危険**。期限超過・対象変更・停止中の行を先に確認 |
| A06だけ公開 | 素材画面からDBを直接呼ぶ。権限がなければ利用不可、権限があればデータ操作が可能 | **危険**。Edgeを閉じてもDB権限が残る |
| A05・S07停止、AI worker稼働 | 設定や停止が届かないまま過去の同意で処理が続き得る | **危険**。利用者の停止経路を先に確保 |

---

**反映を待つ間の手順**　固定値の変更は配布が終わるまで効かない。先に呼出し権限と実行予定を入口単位で止め、停止要求の時刻・最終取得時刻・外部呼出しの有無・結果保存の時刻を記録する。コードを戻しても媒体への投稿、費用、既に返した枠は元に戻らない。資格そのものを記録に含めない。

### 停止前に照合する入口

| 画面とサーバー | 片方だけ止めると失う操作 | 確認する経路 |
|---|---|---|
| A01・A02とS15・S18 | 接続はできても解除できない。旧端末は既存セッションで呼べる | 解除を残し、新規OAuthの受付を先に止める。進行中の認証は状態票の期限と完了先を確認 |
| A03とS25 | Threadsの投稿許可の変更と結果の追跡も止まる | 新規作成を止めた後も受付済みIDを照会できる担当を置く |
| A09とS09、A04とS01 | 即時の結果照会、申請・承認履歴の参照が失敗し得る | 失敗表示から送信し直さず、同じ要求の受付・外部IDを確認。承認後は予約側で取消 |
| A08とS08、A07とS10 | Xは一覧・取消、Threadsは取消・受付票の照合を失う | 未処理、期限経過、利用終了中、接続差替えを区別し、それぞれの配信処理を先に止める |
| A05とS07 | AI停止・一時停止の要求や残件照会も失う | 既存予定の再開と生成・送信を別途拒否し、同意ごとの停止結果を照合 |

## 3　公開スイッチの一覧

**アプリ9・サーバー25、名前は33種類。** 表の「段」は次節の公開順、導入順の番号は各段の本文に記す。スイッチはビルドに入る固定の判定なので、設定画面から即時に切替できるという意味ではない。

A/ は `apps/social-mobile/src/`、S/ は `supabase/functions/`。行番号は第7候補の定義位置。PはPOSTONA、共は共通の入口・部品、共Xは他サービスも使うX判定や更新基盤、共AIは共有台帳・予算。部品は単独で有効にしても公開されないもの、表示は状態の宣言を表す。OFFはソースの固定値。各変更には対象版の配布と反映確認が要る。

| ID | 定義元と行 | 定数 | 現在 | 段 | 影響 | 開けると何が変わるか |
|---|---|---|---|---|---|---|
| A01 | `A/domain/threads-connect.ts:9` | `THREADS_CONNECT_UI_ENABLED` | OFF | 2T | P | Threads接続カードで認証を開始。プレビューでは開始しない |
| A02 | `A/domain/threads-disconnect.ts:8` | `THREADS_DISCONNECT_UI_ENABLED` | OFF | 2T | P | Threadsの連携解除を確認して申請。終了処理とは別 |
| A03 | `A/domain/threads-manual-publish.ts:8` | `THREADS_MANUAL_PUBLISH_UI_ENABLED` | OFF | 3T | P | Threadsの即時投稿・結果照会・許可設定の操作を表示 |
| A04 | `A/features/approvals/approval-gate.ts:7` | `POSTONA_APPROVAL_UI_ENABLED` | OFF | 5 | P | 承認候補と通知、終了済みの履歴の読取りを許可 |
| A05 | `A/features/autopilot/app-entry.ts:4` | `POSTONA_AUTOPILOT_APP_ENABLED` | OFF | 6 | P | ホームの入口と直接URLから自動投稿の設定画面へ |
| A06 | `A/features/media-box/media-box-gate.ts:5` | `POSTONA_MEDIA_BOX_ENABLED` | OFF | 6補 | P | 素材BOXの読取・登録。アプリからDBへの直接操作 |
| A07 | `A/features/schedule/remote-threads-reservation-store.ts:16` | `POSTONA_THREADS_RESERVATION_PERSISTENCE_ENABLED` | OFF | 4T | P | Threads予約を端末の無効ストアから実APIに切替 |
| A08 | `A/features/schedule/reservation-store.ts:13` | `POSTONA_RESERVATION_PERSISTENCE_ENABLED` | OFF | 4X | P | X予約をサーバーに保存・読取・変更・取消 |
| A09 | `A/lib/x-single-post.ts:12` | `POSTONA_X_SINGLE_POST_APP_ENABLED` | OFF | 3X | P | X即時投稿のセッション・対象確認と送信入口を許可 |
| S01 | `S/_shared/postona_approvals/api.ts:11` | `POSTONA_APPROVAL_API_ENABLED` | OFF | 5 | P | X候補の申請・改稿・承認・却下・通知。承認で実予約ができる |
| S02 | `S/_shared/postona_autopilot/generator.ts:32` | `POSTONA_AUTOPILOT_GENERATION_ENABLED` | OFF | 7 | P＋共AI | 生成器と実行時の生成経路を許可。有料の文章生成が可能 |
| S03 | `S/_shared/postona_autopilot/threads_refresh_http.ts:3` | `POSTONA_AUTOPILOT_THREADS_REFRESH_ENABLED` | OFF | 2T | P | 専用のThreads資格延長を実行。発行元へ通信する |
| S04 | `S/_shared/postona_autopilot/worker_http.ts:12` | `POSTONA_AUTOPILOT_ENABLED` | OFF | 2X・7・8 | P | 生成・送信・X資格更新の3入口でジョブ受付を許可 |
| S05 | `S/_shared/postona_autopilot/worker_http.ts:13` | `POSTONA_AUTOPILOT_REAL_SEND_ENABLED` | OFF | 2X・8 | P＋共X | 実送信先をX・Threadsの両方に構成。X資格の実更新も許可 |
| S06 | `S/_shared/postona_autopilot/worker_http.ts:14` | `POSTONA_AUTOPILOT_MAINTENANCE_ENABLED` | OFF | 1 | P＋共AI | 証跡の期限処理、滞留作業の整理、生成台帳の回復 |
| S07 | `S/_shared/postona_autopilot_api/api.ts:20` | `POSTONA_AUTOPILOT_API_ENABLED` | OFF | 6 | P | 状態・予定の読取、同意付き設定、媒体別の開始・停止と一時停止・再開 |
| S08 | `S/_shared/postona_reservations/api.ts:26` | `POSTONA_RESERVATION_API_ENABLED` | OFF | 4X | P | Xの予約作成・一覧・単件・日時変更・再確認・取消 |
| S09 | `S/_shared/postona_reservations/single_post.ts:38` | `POSTONA_X_SINGLE_POST_ENABLED` | OFF | 3X | P＋共X | X即時の受付・事前検査・送信と結果記録 |
| S10 | `S/_shared/postona_reservations/threads_api.ts:25` | `POSTONA_THREADS_RESERVATION_API_ENABLED` | OFF | 4T | P | Threads予約を作成・取消し、同じ要求IDの受付結果を確認。送信は別 |
| S11 | `S/_shared/postona_reservations/threads_dispatch.ts:40` | `THREADS_DISPATCH_ENABLED` | OFF | 4T | P・部品 | 予約の取得と送信処理を表す定数。実行時は引数を参照 |
| S12 | `S/_shared/postona_reservations/threads_worker_http.ts:28` | `THREADS_RESERVATION_WORKER_ENABLED` | OFF | 4T | P・未配線 | Threads予約を取得し送信処理を呼ぶHTTP入口の候補 |
| S13 | `S/_shared/social/threads_account_binding.ts:34` | `THREADS_ACCOUNT_BINDING_ENABLED` | OFF | 3T | 共・部品 | 本人、接続完了の証明と投稿対象の対応を確認 |
| S14 | `S/_shared/social/threads_connect_contract.ts:60` | `THREADS_CONNECT_PREREQUISITES_MET` | OFF | 2T | 共 | 接続契約の事前条件判定。閉じた入口の拒否理由にも使用 |
| S15 | `S/_shared/social/threads_connect_edge.ts:25` | `THREADS_CONNECT_EDGE_WIRED` | OFF | 2T | 共 | Threads OAuth入口を実処理へ配線。実行時設定も別途必要 |
| S16 | `S/_shared/social/threads_connect_rpc_contract.ts:188` | `THREADS_REMOTE_REVOKE_AVAILABLE` | OFF | 2T | 共・表示 | 外部取消の確認済み／未確認という応答の選択。取消処理を行う機能は持たない |
| S17 | `S/_shared/social/threads_connect_to_send.ts:46` | `THREADS_VERTICAL_PATH_ENABLED` | OFF | 3T | 共・部品 | 接続から実投稿までを結ぶ経路。本人照合・資格・送信の全条件が必要 |
| S18 | `S/_shared/social/threads_disconnect.ts:28` | `THREADS_DISCONNECT_SERVER_ENABLED` | OFF | 2T | 共 | Threadsの通常解除。ローカル資格を消しても外部失効は未確認 |
| S19 | `S/_shared/social/threads_meta_callback.ts:39` | `THREADS_META_CALLBACKS_ENABLED` | OFF | 1 | 共 | Metaからの連携解除・削除受付等。永続記録の実装が前提 |
| S20 | `S/_shared/social/threads_send_port.ts:49` | `THREADS_CREDENTIAL_PORT_ENABLED` | OFF | 3T | 共・部品 | Threads資格を限定して取得する経路。別途取得手段が必要 |
| S21 | `S/_shared/social/threads_send_port.ts:50` | `THREADS_SEND_PORT_ENABLED` | OFF | 3T | 共・部品 | Threads外部送信の部品を有効にする |
| S22 | `S/_shared/social/threads_token_refresh.ts:14` | `THREADS_TOKEN_REFRESH_ENABLED` | OFF | 2T | 共・部品 | 共通の更新処理で長期資格の延長を許可 |
| S23 | `S/postona-autopilot/index.ts:2` | `POSTONA_AUTOPILOT_ENABLED` | OFF | 保留 | P・表示 | 旧一体型の宣言。入口は常に503を返し、実行部は未接続 |
| S24 | `S/postona-x-reservation-worker/http.ts:36` | `POSTONA_RESERVATION_WORKER_ENABLED` | OFF | 4X | P＋共X | 期限の来た手動X予約を取得し、接続世代・権利を再確認して送信 |
| S25 | `S/social-mobile-threads-publish/logic.ts:45` | `THREADS_MANUAL_PUBLISH_PREREQUISITES_MET` | OFF | 3T | 共 | Threads即時投稿の受付、権限設定、記録と照会を同時に許可 |

### 共有部品を誰が使うか

- `_shared/social` の10定義はID S13〜S22。接続は `threads-oauth-connect-user/index.ts` → `threads_connect_entry.ts`、解除は `social-mobile-threads-disconnect/http.ts`、Metaは `threads-meta-callbacks/http.ts`。S14は閉鎖応答と契約上の事前判定に使われる。実入口はS15と実行時設定を確認し、`_shared/postona_threads_connect/runtime.ts` が接続用設定を組み立てる。S14単独の変更は公開手順にならない。
- 手動の `social-mobile-threads-publish/http.ts` はS25から直接、所有者証明付きのDB関数と送信処理を呼ぶ。S13・S17・S20・S21は別の縦通し試作用。4条件に加えて `THREADS_POSTING_SERVICE_KEY` の配線が未決定。現行の共通ログイン用権限を流用しない。S16を変えるだけで外部失効済みと返す恐れがあるため保留する。
- カブモリの通常の売買・ニュース・投稿画面から上記のThreadsスイッチを直接参照する経路は、リポジトリ内の本体コード・Edgeのimport照合では検出0。`account-delete/provider_registry.ts:35` は共通の退会入口から `_shared/social/threads_provider_cleanup.ts` を使い、外部取消は未対応と明示する。S18とS16からは独立。カブモリの利用者にも関係するので共通Auth、共有の投稿表、共通AIの台帳、Xの既存配信・更新、退会の入口や役割を一括停止しない。
- `_shared/postona_autopilot/threads_refresh_lane.ts` は共通更新モジュールのURL組立てと応答処理を使い、S22の判定箇所を経由しない。`worker_http.ts` は実送信時にXとThreadsの両方を組み立てる。S23は旧入口で、S04と同名でも独立。S11は呼出側の引数で有効性を判定し、試作のHTTP経路では有効な引数を渡す。S11だけを閉じても停止の保証がない。

### 判断が必要な部品

| 部品 | 入れる前に解決すること | 開いた後の合格条件と止め方 |
|---|---|---|
| S13・S17・S20・S21 | 段43〜52・71・80〜81、3Tの設定と専用の取得権限。実際の手動入口と経路を一本に決める。現候補では別経路のまま保留 | 別人・接続の差替え・許可の撤回で取得と公開の両方を拒否。二つの入口が同じ依頼を扱うならどちらも受付停止 |
| 保留 S16 | 段51〜52と終了契約。外部失効の実処理と事後確認を別に実装・承認するまで保留。専用設定は未確定 | 発行元で失効を確認できなければ「外部未確認」を維持。利用者の外部側での解除と相談先を案内 |
| 保留 S22 | 資格保管・接続世代と段101。共通の資格管理者、対象運用先と設定は未確定。S03に二重登録しない | 取得者が1人、期限と保存世代が正しく進み、更新が重複しないこと。競合時は呼出し元を止めて確定結果を照合 |
| 保留 S23 | SQL・設定の追加だけで稼働させる手順はない。旧入口への定期呼出しを追加しない | 旧URLは503のまま。成功扱いや費用計上があれば、旧入口の起動元と対象版を再調査 |

**影響を再照合する方法**　各Edgeの `index.ts` から相対importをたどり、定数名の実参照とテスト用注入を分ける。アプリでは関数名による直接呼出しも調べる。更新処理は生成を除く複数のAI入口から同じランタイムを読み込む。importがあっても、実際の呼出しは各ジョブに渡された処理で決まる。

| 変更を考えているもの | 共通担当に求める確認 |
|---|---|
| S14・S15・S18・S19・S25 | POSTONAの利用契約、個人の所有確認、媒体ごとの許可。カブモリだけを契約した本人が直に呼んでも新規接続・投稿できず、共通アカウントの削除は続けられること。Metaからの正当な通知はアプリのログインに依存させない |
| S13・S16・S17・S20〜S22 | 動作未接続の部品や表示フラグだけを公開判定に使わない。カブモリと共通の資格・外部許可の有効性を消したり、確認できない取消を完了と案内したりしない |
| S02・S06・S09・S24、共通の送信資格 | 共通台帳の他サービスの予算と、既存Xの取得対象・上限・重複防止を公開前後で比較する。POSTONA停止中でもカブモリが既存の操作を継続できること。差があればPOSTONA側の新規受付を保留する |

## 4　各段の開始条件と中止判断

[SQLの導入順](../m7/rollout-order.md)の番号を使う。以下は特に確認する段の抜粋。前の段の認証・所有者・実行権・停止条件も引き継ぐ。外部IDの保護は段33の直後に入れる。AIは段87〜104が01〜18、追加条件の19〜22まで順に照合する。SQL候補、Edgeの関数（HTTPの受付）、実際に動く版を区別して証跡を残す。文書にある送信、外部通信、自動起動、共通部品の変更にはそれぞれ担当者の承認が必要。

### 設定名の早見表

各段の「認証」「予約」「ジョブ」は次の名前を指す。値は記載しない。同じ名前でも入口ごとの役割・対象・権限を照合する。

| 呼び方 | 必要な設定名と用途 |
|---|---|
| 認証 | `SUPABASE_URL`、`SUPABASE_ANON_KEY`。アプリは `EXPO_PUBLIC_SUPABASE_URL`、`EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`、`EXPO_PUBLIC_DATA_SOURCE`。本人の実セッションと個人用の投稿先を確認し、プレビューと匿名操作を除く |
| 終了 | 認証に加えて専用サーバーの `SUPABASE_SERVICE_ROLE_KEY`。X失効に `X_CLIENT_ID`、`X_CLIENT_SECRET`。Apple該当時は `APPLE_TEAM_ID`、`APPLE_KEY_ID`、`APPLE_CLIENT_ID`、`APPLE_PRIVATE_KEY` |
| 予約 | 認証と `POSTONA_RESV_DATABASE_URL`。X手動・両媒体予約・承認のAPIで共用する名前。利用者権限、所有者、投稿先の境界を分ける |
| 配信 | `POSTONA_RESV_WORKER_DATABASE_URL`、`POSTONA_RESV_WORKER_SECRET`。Xの定期呼出しはさらに `SUPABASE_URL` からプロジェクト識別子を検証。利用者API用の接続と区別する |
| ジョブ | 個別の実行入口に `POSTONA_AUTOPILOT_WORKER_SECRET` と各段の専用接続名。呼出し認証が通っても媒体ごとの権限と停止状態を再判定する |
| X更新 | `POSTONA_AUTOPILOT_X_REFRESH_DATABASE_URL`、`X_CLIENT_ID`、`X_CLIENT_SECRET`。別のOAuthクライアントを使う場合だけ `X_OAUTH_CLIENT_<REF>_ID`、`X_OAUTH_CLIENT_<REF>_SECRET`。未登録の識別子は拒否 |
| AI台帳 | `POSTONA_AUTOPILOT_DAILY_DATABASE_URL` は生成・台帳、`POSTONA_AUTOPILOT_SEND_DATABASE_URL` は送信。保守は両方必要。保守には証跡の期限消去もある |

### 0　まず既存利用者を守る

既存の利用者に表示した手順と連絡窓口、停止を受け付ける担当者を確認する。申込日と投稿予定を分けて記録する。

段01〜43で基礎・ログイン・権限を確認し、両媒体と利用終了には段51〜52・82〜83、96・101・103〜104、追加19と段105の切替窓を照合する。後続のSQL依存もたどり、受付の前に必要なSQLを揃える。単体のSQLを飛び飛びに適用する手順ではない。

- 認証と終了の設定、公開アプリの `EXPO_PUBLIC_AUTH_PROVIDERS`・`EXPO_PUBLIC_ACCOUNT_DELETION_ENABLED`、DBの `common_account_deletion_release_gate` を共通担当と確認する。アプリ側の退会入口と管理Auth削除の許可は別。`account-delete` → 内側の `social-mobile-account-delete`、Threads後始末、台帳消去を照合する。SQL 19より先に退会入口を切り替えない。
- POSTONA終了、共通退会、通常の接続解除で残すデータが違う。処理の途中で停止させ、同じ操作で続行でき、他サービスが利用でき、終了後に予約候補・通知・送信権が残らないことを確認する。認証や退会の途中再開が未確認、匿名や別人で成功、旧入口を直に呼べる場合はここで止める。

### 1　先に結果照合と削除受付を整える

- **S06 保守**。段84〜86、87〜104のうち特に96・97・102・104、AI 19・21・22と共通AIの追加条件。ジョブ＋AI台帳、`postona-autopilot-maintenance` の個別承認。生成・実送信を閉じて期限切れ、処理途中、回復待ちを区別し、費用が二度戻らず保留記録が消えないと確認する。実行先、保全期限、費用の帰属に差があれば保守も開始しない。送信を止めたまま、実行可能な回復・照会を先に確保する。
- **S19 Meta受付**。段44〜52と38〜41、`THREADS_APP_SECRET`、`THREADS_META_DELETION_STATUS_URL`。Meta側の登録と永続記録を個別確認。`threads-meta-callbacks/index.ts` は標準で保存先を渡さず、`http.ts` の既定は空。現在は有効化しても処理できない。再通知が二重処理されず、署名不正を拒否し、有効な要求だけを後で状態照会できるまでThreadsの新規接続を保留する。

### 2X　Xの接続と解除

段09〜11・22〜24・27・31・33・43・53〜58・72〜73・82〜83。本人専用のOAuth開始と戻り先、解除、更新資格の世代を確認する。`x-oauth-connect-user/index.ts:25` は `POSTONA_X_AUTH_PROFILE`、認証、`X_CLIENT_ID`、`X_CLIENT_SECRET` を確認する。公開定数の対はない。OAuth利用、登録済み戻り先、実アカウントは個別承認。接続し直しても自動で投稿許可を与えず、本人以外の接続や古い認証の応答が通らないことを確かめる。共有のX更新・配信をPOSTONAの試験用に起動しない。

**X更新は先に検証し、実行は分離確認まで保留。** 段94〜95、ジョブ＋X更新。`postona-autopilot-x-refresh` はS04・S05が必要。外部更新後の保存失敗を新しい更新で上書きしない。旧資格の再利用、他製品の対象取得、更新中の退会が起きるなら進めない。送信入口と予定が確実に隔離できない時は、短時間の接続確認で止める。

### 2T　Threadsの接続・解除と延長

段33直後の保護、43〜48・51〜52・71・74。認証＋ `THREADS_CONNECT_ENABLED`、`POSTONA_THREADS_G4_AUTH_PROFILE`。`POSTONA_THREADS_` に `PROJECT_URL`、`PROJECT_REF`、`PUBLISHABLE_KEY`、`DB_HOST`、`DB_PORT`、`DB_NAME`、`DB_OWNER`、`DB_PASSWORD`、`DB_CA_PEM`、`APP_ID`、`APP_SECRET`、`CALLBACK`、`ATTESTATION_KEY` を続ける。別名 `THREADS_APP_ID`、`THREADS_APP_SECRET`、`THREADS_REDIRECT_URI` と正規名の矛盾は拒否される。

1. 個人版の指定、Metaの審査・OAuth・戻り先、S19を確認する。段46とfull版の所有世代関数は同居できない。S18とA02の解除を先に用意する。アプリ側だけ開けても解除は準備中またはサーバー拒否。外部側の許可が残ることを伝える。
2. S14の前提を審査しS15の入口を限定、最後にA01。接続と解除を一巡させ、同じ人物への再接続、別人拒否、投稿許可が初期状態で閉じていることを確認する。資格の世代と所有者の不一致、外部ID消失、解除手段の欠落で停止する。
3. S03は段101（AI 15）の資格契約、ジョブ＋ `POSTONA_AUTOPILOT_THREADS_REFRESH_DATABASE_URL`。更新の承認と呼出し予定を別に取る。送信を閉じて更新前後の世代、失効、衝突、再接続要求を照合する。S22を停止手段に数えない。終了・解除と更新が競合したら更新を止めて確定を待つ。

### 3X・3T　1件だけ、本人が送る

- **X**。段59〜65、71〜73、75〜76、79、82〜83、87〜96、AI 20・21。予約設定で `postona-x-single-post` のS09を先に限定し、A09を後に配る。段27・30・31の本人による投稿許可と媒体の承認が必要。接続世代が変わると拒否し、同じ要求IDは再送しないこと、送信直前の再判定と手動・AIの共通上限を確認。古い接続、送信結果不明、枠の二重返却なら停止する。
- **Threads**。段44〜52、71、80〜81。認証＋ `THREADS_PUBLISH_ATTESTATION_KEY`。S25のAPIとA03の順。媒体側権限と本人の手動投稿許可を別に確認する。作成と公開は別の外部操作。公開先のIDとリンクを読み返せるまで成功扱いしない。許可変更や結果照会も同じ受付を通る。停止前に照会手段を残せない場合は公開を見送る。
- **どちらでも**投稿先、本文、1回分の同意、費用、本人の再確認が先。外部APIの承認は媒体ごと。画面の再表示やネット再接続を新規投稿の契機にしない。

### 4X・4T　手動の予約

| 段 | SQLと設定 | 確認と中止条件 |
|---|---|---|
| 4X 受付 | 段59〜67・71〜73・75〜79・82〜83、予約。`postona-x-reservations` S08 → A08 | 保存・再読込・日時変更・取消を同一利用者で往復。017の接続世代を一覧・単件で確認。時刻競合、他人の予約が見える、再接続で古い予約が通る場合は停止 |
| 4X 実行 | 上記＋段90・93〜95とAI 20・21、配信。`postona-x-reservation-worker` S24 | 自動起動を閉じて1予約だけ検証。定期実行の署名と直接呼出し用ヘッダーの二通りを受け付ける。015欠落では送信前に予約が戻る。取得と解放が反復する、送信確定数が合わない、再実行で二重送信なら停止 |
| 4X 自動 | 送信直前に予約016本体、さらに別の承認で016 schedule。pg_net・pgcrypto・Vault・pg_cron。鍵名 `postona_resv_worker_secret`、`worker_target.project_ref`、署名先を導入順と照合 | 期限切れ・別プロジェクト・同じ起動票を拒否し、1回だけ消費。起動の停止と受付の停止を両方試す。結果不明のまま次の予約を流さない |
| 4T 受付 | 段68〜71・74・80〜81と接続・停止前提、予約。`postona-threads-reservations` S10 → A07 | 権限はDB側で再確認。受付・取消・結果照会を先に試す。保存だけ通っても一般の予約を受けない |
| 4T 配信保留 | S12候補、配信設定。`_shared/postona_reservations/threads_worker_http.ts:76–106` | 本番のEdge・定期起動・資格と送信部品が未接続。候補は取得手段や送信先がなければ仕事をせず成功応答を返せる。S11と実行引数の関係、実際の接続を再確認し、2段階送信・直前確認・結果記録と停止を試すまでは保留 |

XとThreadsの保存先が無効の場合、端末の無効ストアは失敗を返す。画面の予定や試験データはサーバーが予約を受けた証拠にならない。定期起動は送信承認済みの経路だけを対象にする。

### 5　承認・通知

段75〜78、4Xの取消と配信前提、予約設定。`postona-x-approvals` のS01を限定しA04を開く。提出した本人と対象を確認し、変更前の版で承認・却下できず、承認後の予約と通知が各操作に対応することを確認する。承認前から送信される、承認後に複数の予約ができる、退会後に通知が残る場合は停止する。通知の一覧と端末へのプッシュ配信は別で、実通知は個別承認。画面を閉じても承認済みの予約は残る。

### 6補・6　素材、AI設定と同意

- 素材BOXは段43の本人判定と別候補 `supabase/candidates/postona_personal_media_box/001_media_box.sql` が必要。105段の外。適用、本人以外の拒否、保存上限、退会時の整理を確認してからA06のみを公開する。専用サーバー定数はない。投稿やAI生成の必須前提にはしない。
- 段87〜92、96〜98、101・103〜104、AI 19〜22。認証＋ `POSTONA_AUTOPILOT_DATABASE_URL`。`postona-autopilot-api` S07 → A05。本人の利用中の投稿先だけを選べるか確認。規約の確定版、同意時点・版、プラン、媒体別の停止・再開を検査する。`_shared/postona_autopilot_api/api.ts:126–153,199` は同意・開始・停止を同じAPIに持つ。仮規約のまま、設定だけ読ませたい、停止が届かない、または本人以外の対象も操作できる場合は保留。画面を隠すだけでは同意やジョブを解除できない。

### 7　課金される生成

段84〜86、共通AIのRC guard → 保持者台帳、段87〜104（特に97・99・100・102）、AI 19〜22、両方の予算ポリシー。ジョブ＋AI台帳の生成用、`POSTONA_AUTOPILOT_GENERATION_FEATURE` と `OPENAI_API_KEY`。`postona-autopilot-generate` はS04とS02を通り、S05が閉じていても有料の処理に進める。プロバイダ、料金上限、同意、専用実行者、実行回数の個別承認が必要。生成の予定登録にも別承認が要る。

送信も他の生成入口も止め、限定した1件で予算確保・使用量・生成済み一覧と外部送信0を照合する。結果不明、課金の二重計上、残高不一致、送信可能な旧行が混じる場合は即時停止する。自動送信を開始する前に生成済み全件、利用者の同意、媒体・時刻を再点検する。

### 8　AIによる実送信

段62〜83、87〜96、97〜104、AI 19〜22。ジョブ＋AI台帳の送信用。`postona-autopilot-send` のS04とS05、2Xの資格と2Tの更新を照合する。S05が閉じた時の代替送信はテスト依存で、本番の構成に代替送信先はない。宛先はXとThreadsが同時に作られる。送信先の片側だけに限定できるよう、呼出し権と対象キューを確認する。別々に止められなければ両方を保留する。

生成と定期起動は停止したまま、承認済みの1媒体・1件で確認する。他媒体の呼出し0、重複0、外部結果・台帳・通知・停止後の新規取得0を照合した後にだけ次の媒体へ進む。料金、資格の取り違え、投稿直前の停止漏れ、期限切れの再取得、利用終了中の送信が1件でもあれば中断する。

## 5　34定義以外の公開条件

ここは実行環境やデータで決まる。静的検査が合格しても運用状態の証明にはならない。

| 境界 | 対象・設定名と判断 |
|---|---|
| 共通Authとアプリ | アプリの接続先と認証方式、退会のビルド設定は段0で照合。OAuthでログインできてもSNS投稿を許可したことにはならない。接続解除と共通退会を別々に確認する |
| 個別の投稿許可 | `social-mobile-publish-setting`、DBの `publish_enabled`、契約中のサービスと所有者世代。段27・30・31、Xは82、Threadsは49〜50も照合。既存のX投稿経路と別人・別ブランドへの影響を確認。接続しただけでは投稿を許さない |
| 手動の文章支援 | `postona-post-assist` は画面で編集できる候補を返す。`POSTONA_POST_ASSIST_FEATURE`、`POSTONA_POST_ASSIST_ALLOWED_ORIGINS`、`AI_GATEWAY_SERVICE_KEY`、認証とプロバイダ設定が段84〜86＋共通AIの追加条件。S02とは独立し、別の課金承認が必要 |
| 履歴学習 | `social-mobile-history-learning` は段14、認証と `SUPABASE_SERVICE_ROLE_KEY`、`SOCIAL_MOBILE_HISTORY_LIVE_ENABLED` で外部読取を制御。手動文案、素材候補、ML・共通AIの別経路についても実利用を別に確認する |
| アカウントと再審査 | `account-delete/http.ts`、`social-mobile-account-delete/http.ts`、`account-delete/lifecycle_logic.ts`、共通台帳の消去判定、外部失効未確認の表示が対象。認証・外部許諾・定時起動・実利用制限は端末の表示と別に審査する |

### 一覧を更新する方法

リポジトリ直下で、ローカルに導入したTypeScriptを使う。

```sh
node docs/postona/m10/check-release-switches.cjs
node docs/postona/m7/check-rollout-order.cjs
```

1. 新しいスイッチは定数に名前を付ける。ソースを変えるときはアプリとサーバーを区別し、定義元・位置・作用・利用範囲・危険な組合せを更新する。新しい入口、共通化、既存入口の廃止では`index.ts`から呼出先まで再調査する。
2. 1本目はTS/JS構文木から製品の最上位の固定真偽定数と公開用の命名に合う宣言を集める。対象は上記A、SのPOSTONA関連入口、`_shared` の関連部分とサーバー全体のPOSTONA・Threads・X接頭辞。テスト、試験用部品、宣言型、依存パッケージ、環境ファイルは除外。名前とファイル・行を1対1で照合し、開放・不明式・古い一覧・欠落を拒否する。追加、撤去、開放をメモリー内だけで各1件試す。
3. 34定義のうちS04とS23が同名で33種類。サーバーの環境設定や型だけの宣言、入力で変わる許可、サービスの未接続、アプリのビルド時設定は個別に調べる。2本目で既存の導入SQL照合も確認する。試験の成功を配布や送信の承認に使わない。