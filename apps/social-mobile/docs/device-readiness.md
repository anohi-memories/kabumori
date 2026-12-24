# POSTONAの実機導入前チェック

確認日 2026-12-24 JST。調査対象はH5第10タスクのA完了コミット `dfc8984a15ff96b6192760e431685269922d3d3c`。実機への導入判定は**保留**、本番は **NO_GO**。下表の「接続コードあり」は、実バックエンドを呼ぶクライアント実装があるという意味。実環境の稼働、デプロイ、SQL適用、署名、実ログインは未確認。

## 画面とサーバーの対応

`src/app` の18ルートと、サインイン・利用登録・初回案内・自動運用の内部画面を確認した。読み書きに必要な共通の土台は、検証用Supabase Auth、本人の `brand_memberships`、`brands`、`social_accounts`、必要に応じて `scheduled_posts` と各テーブルのRLS。候補SQLの番号はソースを探すための識別子。

### アプリルート

| 画面 | できる操作 | 接続状況・閉じている箇所 | 必要なサーバーとSQL |
| --- | --- | --- | --- |
| ホーム `/` | 接続状態、次回予定・最近の結果を読む。各機能を開く。ブランドの投稿案をプレビュー | 共通データと下書き用Edgeへの接続コードあり。新しいAI自動運用の入口は `POSTONA_AUTOPILOT_APP_ENABLED=false` で非表示。予約の専用データもフラグで閉鎖 | 共通の土台、`social-mobile-brand-dry-run` とブランド／Xの設定。自動運用と予約は各行の依存関係 |
| 投稿予定 `/schedule` | 予定の表示、本文・日時の下書き、確認、AIの案作成 | 共通スナップショットとコンテンツ設定の読み取りあり。下書きは画面内のメモリに保存。予約の保存・変更・取消は `POSTONA_RESERVATION_PERSISTENCE_ENABLED=false`。案生成APIはサーバー条件付き | 共通の土台、`social_mobile_content_settings`、`postona-x-reservations` とX予約候補、`postona-post-assist` と共通AI利用権・予算／台帳 |
| AI運用相談 `/consult` | 会話、提案確認、「これで覚えて」で好みを保存、本人の同意で過去投稿参照を依頼 | 実データモードではEdgeへの接続コードあり。設定保存は本人のワークスペースが必要。モックでは合成応答。自動投稿の同意は自動運用画面で行う | `social-mobile-consult`、`social_mobile_content_settings`、履歴を使う場合は `social-mobile-history-learning` の共有実装と `20260923120000` のトークン読取境界。AIプロバイダーはサーバー側 |
| 投稿履歴 `/history` | 投稿済み・失敗の表示と詳細へ進む | 共通repositoryの読み取りあり。G3の結果readerはQA注入用。製品から専用G3結果／M4b履歴をここへ読み込む接続は確認できない | `scheduled_posts` と本人のブランドRLS。自動運用の本人向け履歴は `/autopilot` 内の別reader |
| 投稿設定 `/settings` | トーン・テーマ・頻度などを編集、相談・素材・承認・通知・アカウント管理を開く | 実ワークスペースなら読み書き。接続や対象がない場合はローカルプレビュー。設定の頻度は投稿許可や停止を変更しない | `social_mobile_content_settings` の `20260922045046` と `20261003120000`、共通認可・所属RLS |
| AI自動運用 `/autopilot` | 概要・接続確認・設定・同意・開始・予定／履歴・停止／再開を開く | クライアント・`POSTONA_AUTOPILOT_API_ENABLED` ともに閉鎖。通常ホームには入口が出ず、直接開くと「準備中です」 | `postona-autopilot-api`、候補 `supabase/candidates/postona_ai_v2/`、個人サービス・X／Threads認可・予約の基礎。画面別の行は下表 |
| アカウント一覧 `/accounts` | 接続一覧、X接続／再接続／解除、Threads接続／解除のカード、ログイン方法へ | Xの実呼び出しあり。Threads接続・解除はクライアントフラグOFF、HTTPSコールバック未設定。Instagram等は準備中 | `x-oauth-connect-user` とその `callback`、`disconnect_social_mobile_x_connection`、X既存OAuth migrationとG4個人／世代候補。Threadsは `threads-oauth-connect-user`、`social-mobile-threads-disconnect` とG4 custody・binding・disconnect候補 |
| アカウント詳細 `/accounts/[id]` | 本人SNSの接続状態、対応するXの投稿設定、Threads接続や即時投稿、声のプレビュー | 許可を満たすX設定は接続コードあり。Threads接続／手動投稿はOFF。未対応SNSは案内のみ。声の設定は表示用 | `social-mobile-publish-setting`、Xの `20261003090000`・`20261006160100`・`20261006160200` の投稿設定／権限境界。Threadsは `social-mobile-threads-publish` とG4の手動投稿・資格判定候補 |
| ログイン方法 `/login-methods` | リンク状況、対応するログイン方法の追加、パスワード再設定、投稿用Xや退会画面への移動 | Supabase Authへの接続コードあり。プロバイダーはサーバー設定・ビルド・端末条件で許可。既存アカウントへのメールログイン追加は未実装。法務リンクは設定がなければ準備中 | Auth identities/link/reset、検証用リダイレクト、X投稿連携は `/accounts` の別経路。専用SQLは不要 |
| 利用終了・共通削除 `/account-deletion` | 消去と保持の説明、本人確認、POSTONA利用終了、共通削除、未確認投稿の件数 | `account-delete` の3アクションへ接続済み。ビルドフラグの既定は無効。共通削除はサーバーのリリースゲートも必要。POSTONA終了はログインを保持 | `account-delete` の `preview` / `withdraw_postona` / `delete_common_account`。共通ライフサイクル基礎・所有権・照合、AI消去と候補10・17、Threads cleanup。第4候補の旧経路封鎖・SQL 18は統合側で照合 |
| Xの手動投稿 `/manual-publish` | 投稿先・本文・プレビュー・最終確認、送信結果が不明な場合の案内 | 製品の `getManualPublishPort()` は未接続。模擬用portは製品送信に使わない。送信不可。Threadsは別画面へ移動 | `postona-x-single-post` はサーバーもゲートOFF。X予約候補005／006、G4実資格判定、共通の手動／自動quotaを含む候補07 |
| 予約管理 `/reservations` | X・Threadsの予約一覧、作成済み予約の時刻変更／取消、即時投稿の結果閲覧 | X、ThreadsともにアプリとEdgeの予約フラグOFF。準備中の理由と予約未確定を表示。即時送信はここから実行しない | `postona-x-reservations`、`postona-threads-reservations`、X候補012/014/017、Threads候補007/009/011/013等と本人／接続世代の境界。実送信を試す場合は別途ワーカー |
| 投稿詳細 `/posts/[id]` | 日時・投稿状態・投稿モード・再接続案内 | 共通repositoryからの詳細あり。本文編集、再生成、承認、失敗の再試行は無効化。G3詳細readerはQA注入用 | `scheduled_posts` と設定のRLS。編集や承認は既存の予約・承認画面への導線または専用契約が必要 |
| 投稿の承認 `/approvals` | 候補の申請・参照・修正・承認・却下、予約への移動 | クライアントとEdgeの承認フラグOFF。現在は案内表示 | `postona-x-approvals`、X予約候補018、G5本人／サービス状態、対象予約の前方SQL |
| お知らせ `/notifications` | 承認・予約の履歴、既読、対象画面へ進む | 承認と同じフラグで閉鎖。端末へのプッシュ通知は未接続 | `postona-x-approvals` の通知・既読、X予約候補018。アプリ内の通知履歴にAPNsは不要 |
| 素材BOX `/media` | 写真／動画を選び、保存・一覧・プレビュー・削除 | `POSTONA_MEDIA_BOX_ENABLED=false`。StorageとRPCのクライアント実装はあるが通信しない | 候補 `postona_personal_media_box/001_media_box.sql`、`postona_media_*` RPC、本人のプライベートSupabase Storage bucketとRLS |
| ログイン復帰 `/auth-callback` | ログイン・登録確認・復旧・リンク後にアプリへ戻る | ルートは画面遷移のみ。AuthProviderが厳密なAuth用コールバックを処理 | Supabase Auth、`kabumori-social://auth-callback` の許可、プロバイダー登録。専用SQLは不要 |
| 投稿用X復帰 `/oauth-callback` | 投稿用Xからアプリへ戻る | ルートは画面遷移のみ。X接続処理が開始したブラウザーセッション内で確認 | `x-oauth-connect-user/callback` と投稿用 `kabumori-social://oauth-callback`、Xのstate/接続世代の候補SQL |

### ログイン、初回案内、自動運用の内部画面

| 画面 | できる操作 | 接続状況・閉じている箇所 | 必要なサーバーとSQL |
| --- | --- | --- | --- |
| ログイン | メールとパスワード、許可済みのX・Google・Appleでサインイン | Supabase Authへ接続。メール以外はAuth公開設定とビルド／端末の準備が一致した場合のみ | Supabase Auth、登録済みredirect、Appleを選ぶ場合は署名済みの権限。専用SQLは不要 |
| メール新規登録 | メールとパスワードの登録、確認メール | サーバー側が登録を許可する場合に接続 | Authのメール設定・確認リンク、必要なら検証用メール配送 |
| パスワード再設定メール | 再設定メールを依頼 | Authの再設定が利用可能な場合に接続 | Authのメール配送、検証用リダイレクト |
| 新しいパスワード | 復旧専用セッションで新しいパスワードを設定 | 接続コードあり。ユーザーやセッションが変わると復旧を中止 | Authの復旧セッション、`updateUser`。専用SQLは不要 |
| 利用登録・利用再開・ブロック案内 | 初回の案内、「はじめる」、利用終了後の明示再開、読み込み再試行、退会画面への移動 | 実データモードで先に判定。利用権を確認できないとホームへ進まない | `start_x_autopost_service`、`reactivate_x_autopost_service`、`common_accounts`、`service_entitlements`、`20261006230000` と `20261015090000` を含むG5のライフサイクル連鎖 |
| 利用終了後の承認・通知履歴 | 本人の承認と通知を閲覧、戻る・利用再開 | 閲覧専用。承認フラグがOFFのため入口なし | `postona-x-approvals` の本人の通知・候補読取、X予約候補018。利用終了時に残るデータだけが対象 |
| 初回アカウント確認 | 初回アカウントの確認・継続、退会画面への移動 | 実データ時は本人の利用状態を照会。ワークスペース準備に失敗したときは案内 | 本人のワークスペース `postona_ensure_my_personal_workspace`、G5 MVP W0と実行権限、`brands` / `brand_memberships` |
| 初回SNS接続 | X接続・再接続、対象となる既存ユーザーは接続を後回しにする | アカウント一覧と同じX接続コード。新規接続が必要な状態では既存ユーザー用のスキップは出ない | `/accounts` のX依存関係、本人ワークスペース、利用権 |
| 初回の投稿の好み | 好みの保存または後回し、ホームへ | 実対象があれば `social_mobile_content_settings` へ。保存が使えない場合も後回しを選べる | 投稿設定と同じRLS・設定テーブル |
| 自動運用の概要 | SNSの接続と運用状態、上限、接続画面・各内部画面を開く | プレビューは合成データ。製品アプリ／Edgeは閉鎖。接続ボタンは既存の `/accounts` に移動 | `postona-autopilot-api` の `overview`、候補12・15とG4/G5の本人・資格読取 |
| 自動運用の設定・同意 | SNSごとのテーマ・頻度・時刻、同意、開始 | 製品アプリ／Edgeは閉鎖。有効化後も本人接続・設定・同意の確認が必要 | `postona-autopilot-api`、候補03・06・11・12と利用権、G4資格判定。生成・配信には候補13・14、各ワーカーと運用設定 |
| 自動運用の予定・履歴 | 自動運用の予定と投稿結果 | 製品アプリ／Edgeは閉鎖。通常の投稿予定・履歴タブとは独立 | `postona-autopilot-api` の `posts`、候補12、X / Threads予約と結果のRLS／読取境界 |
| 自動運用の一時停止・再開 | 全SNS、SNSごとの停止・再開、自動運用のOFF | 製品アプリ／Edgeは閉鎖。一般設定やXの投稿許可を代用すると同じ状態にならない | `postona-autopilot-api` の `pause` / `resume` 等、候補02・03・06、ワーカーの停止ガード |

主な参照。 [アプリソース](../src/app) · [本番前のSQL・RLSの在庫](../../../docs/postona/m7/rollout-inventory.md) · [自動運用SQL候補](../../../supabase/candidates/postona_ai_v2) · [案生成Edgeの提供元](../../../docs/ai-provider/G6_23_POST_ASSIST_EDGE_ENTRY.md)

## 最初に試す経路で止まるところ

| 順 | 実機で止まる箇所 | 誰が何をすると進めるか |
| --- | --- | --- |
| 1. ログイン | 製品のiOS bundle IDがソースで未設定。実機用の署名・検証用Authとメール／端末への復帰は未確認 | **要・友也さんの許可**。アプリ担当とApple Team管理者が検証ビルドを用意し、Auth管理者が検証先・テストユーザー・復帰を確認する。メールログインを最初の経路にするとAppleログインを別工程にできる |
| 2. SNSをつなぐ | Xは呼び出し経路があるが、検証先の利用権・本人ワークスペース・OAuth設定が必要。ThreadsはフラグとHTTPS復帰が未設定 | G5が利用登録／本人ワークスペース、G4とAuth管理者が検証用X／Threadsの設定と許可済みテストアカウントを準備。実OAuth、許可済みのリダイレクト設定変更、実SNSは**要・友也さんの許可** |
| 3. 自動投稿を設定 | 製品ホーム入口とEdgeがOFF。見本内の設定・同意は見本データ | H1と製品担当が候補のAPI・SQL・本人セッションを検証先で統合。G6が生成予算、G4が資格判定、H2が生成・送信・延長側を確認。フラグ切り替え、実AI／SNS実行、対象環境変更は**要・友也さんの許可** |
| 4. 予定を見る | 自動運用の予定／履歴readerと通常の予約管理は閉鎖。通常タブの既存行だけでは設定の反映を証明できない | H1とG3が本人の `overview` / `posts` とX／Threads予約の読取を結合し、設定後に同じ本人・接続の予定を読み戻す |
| 5. 止める | 自動運用の停止画面へ進めず、ワーカーが停止を読む実環境も未確認 | H1／H2が全体停止・SNS別停止・再開を承認済み検証先で確認。停止後に新規送信を受け付けないことを合成データで照合し、すでに送信中の扱いも確認 |
| 6. 利用を終える | 退会フラグが閉鎖。共通削除には別のサーバーゲート。統合先の旧入口の封鎖とSQL 18は未確認 | H1／G5とアプリ担当が、ログインを残すPOSTONA退会・外部許可の本人確認・未確認件数を使い捨ての検証対象で通す。共通削除、フラグ有効化、実データ変更は**要・友也さんの許可** |

## iPhone用ビルドの準備

| 項目 | 用意するもの | 友也さんの許可 |
| --- | --- | --- |
| 署名と導入 | 製品候補のiOS bundle ID、Apple Teamと必要な開発署名／provisioning、対象iPhone、対応XcodeとiOS SDK。Releaseで使うJSとネイティブ依存を端末向けにビルド。見本 `com.anohi.postona.offlinepreview.h5` と製品用の識別子は分ける | **要**。署名・端末登録／導入・配布先を個別に指定 |
| Appleログイン | メール試験とは別。iOSネイティブは `usesAppleSignIn` とプラグインに加え、実bundle ID、Team側のSign in with Apple capability、Supabase側のApple設定。ブラウザー経路を使う構成のみServices ID／return URLも確認。共通削除にはApple連携解除のサーバー対応・新しい認可コードが別途必要 | **要**。Appleアカウント操作、capability、Auth設定、実ログイン |
| 検証用サーバー | 本番から分離したSupabase Auth・Postgres・Storage・必要なEdge。共通アカウント、個人workspace、G3/G4/G5、必要なM7 SQLを前方候補と照合。Auth復帰用の許可URL、投稿用Xのreturn URI、ThreadsのHTTPS callbackとiOS Associated Domainsを別々に検証。Threadsの設定名は `expo.extra.threadsConnectCallbackUrl` と `expo.ios.associatedDomains` | **要**。プロジェクト／設定変更、実OAuth・SNS、外部実書き込み、共有または本番の操作 |
| 取得する依存 | 固定package-lockの不足npm依存、CocoaPods spec・依存、必要なReact Native / HermesのiOSアーカイブとchecksum、SwiftPM／ExpoModulesJSIのiPhone用ビルド部品、未導入ならXcode／iOS SDK。以前のSimulator専用バイナリはiPhoneで利用不可。取得済みファイルのiPhone向け適合性と現在のキャッシュは未確認 | **要**。外部取得先・バージョン・上限、追加ダウンロード。署名や実機導入も別承認 |
| 費用があり得るもの | 配布方式に応じたApple Developer Program、任意のEAS／TestFlight運用、Supabaseの検証プロジェクト・Storage・メール配送、XのAPIプラン、AIの生成・相談、HTTPS callback用のドメイン／ホスティング。契約・請求額は確認前 | **要**。有料契約と従量利用。対象・上限を決めてから着手 |

現在のソースが読むモバイル用の環境変数名。値はここへ記録しない。

| 用途 | 名前 |
| --- | --- |
| 接続・実データ選択 | `EXPO_PUBLIC_SUPABASE_URL`、`EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`、`EXPO_PUBLIC_DATA_SOURCE` |
| ログイン候補と退会ビルドの切り替え | `EXPO_PUBLIC_AUTH_PROVIDERS`、`EXPO_PUBLIC_ACCOUNT_DELETION_ENABLED` |
| プライバシー・利用規約・サポート | `EXPO_PUBLIC_PRIVACY_POLICY_URL`、`EXPO_PUBLIC_TERMS_URL`、`EXPO_PUBLIC_SUPPORT_URL`、`EXPO_PUBLIC_SUPPORT_EMAIL` |

`EXPO_PUBLIC_*` は配布物に含まれる。OAuth client secret、Vault値、service role key、AI APIキーは検証サーバー側で管理する。外部通信なしでUIを見せる独立見本では、製品用のサーバー変数は不要。 [製品ビルド設定](../app.json) · [見本アプリの案内](../qa/device-preview/README.md) · [Auth準備の詳細](auth-release-readiness-phase3.md)

## 押しても先に進まない箇所

- **AI自動運用**。直リンクの「準備中です」には、閉じている理由や次にできる操作が表示されない。ホーム入口も非表示。以前のホームのON/OFF表示は設定の表示で、新しい自動運用の稼働・停止の証明にはならない。
- **ログイン方法の法務リンク**。URL等を設定していない項目は「準備中」と表示するだけで詳細を開けない。メール方法の追加には未実装の案内がある。設定・本人情報を確認してから、検証用ビルドでリンク遷移を試す。
- **手動投稿と予約の保存**。X手動のアカウントへのボタンやホームの空のコールバックはExpo Routerの `Link` に接続されている。実際に止まるのは未接続の送信portと、理由付きで無効化された「予約として保存（準備中）」。Threads手動もフラグで送信できない。
- **投稿詳細**。「編集する」「再生成する」「承認する」「再試行する」は無効化しており、各理由を表示する。承認画面や予約管理への代替導線は、共通のフラグ・契約を確認するまで実行できない。存在しないSNS／投稿IDの画面は一覧へ戻る案内がある。
- **ログイン後の入口**。利用権確認で止まる場合、再読込が案内されてもSQL・認可が欠ける限りホームには進めない。新規X接続が必要な初回案内ではスキップが出ない。退会の準備中画面から問い合わせに進めるのは、サポート先が設定されているビルド。
- **承認・通知・素材BOX・予約管理**。フラグOFFの状態で有効な更新ボタンはない。画面上の準備中や利用不可を確認できる。通知はアプリ内で閲覧する設計で、端末への通知は未接続。

## 次に作るもの（優先順）

1. 実機用の独立した検証ビルドと、検証先Auth・本人利用権・ワークスペースを用意し、メールログインからホームまでを確認できるようにする。
2. 同じ検証ビルドでX接続・再接続・解除を通し、ThreadsはHTTPS復帰と本人資格を同じ手順で検証できるようにする。
3. 自動運用API・読取・停止ガードを検証先で結合し、設定／同意から予定の読み戻し、停止・再開までを合成データで通す。
4. POSTONA退会を候補SQL・旧入口封鎖と結合し、ログイン維持、Threadsの本人確認、X／Threadsの不明件数を検証する。
5. 実機検証で止まる画面に理由と対応先を表示する。手動投稿の送信port、予約・承認との導線は契約とリリース順が決まったものから接続する。

参照した作業指示。 [H5第10タスク](https://github.com/anohi-memories/kabumori/issues/332#issuecomment-8021709332)
