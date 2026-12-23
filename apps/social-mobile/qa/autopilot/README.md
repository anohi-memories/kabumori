# M4a 見本画面

設計 `26-M3-M4-design.md` v1.0 §6 に沿った独立QAです。通常の Expo Router からは開けません。アプリの配色・タイポグラフィ・Card／Pill／ActionButton を再利用し、接続・永続化・SNS送信はすべて合成 fixture です。画面に「確認用の見本データ」を表示し、隣の「状態切替」をタップすると通常・停止・要再接続・未確認・ON失敗・読み直し失敗の見本を切り替えられます。

## ローカル実行

既存の製品設定を変更せず、個別の一時ディレクトリへ次をコピーしてください。

- `package.json`、`package-lock.json`、`tsconfig.json`
- `src/components/ui.tsx`、`src/constants/theme.ts`
- `src/features/autopilot/`、`qa/autopilot/`

コピー内のみ `package.json` の `main` を `./qa/autopilot/simulator-entry.js` に指定します。
`metro.config.js` は `module.exports = require('./qa/autopilot/metro.config.cjs');` とし、実 project ID・plugin・ユーザー環境を含まない QA 用 app.json を用意します（name、slug、version、orientation portrait、userInterfaceStyle light）。
外部取得を避けるため、キャッシュ済み依存と対応する Expo Go のみを使用します。

```sh
npm ci --offline --ignore-scripts --no-audit --no-fund
NODE_OPTIONS=--dns-result-order=ipv4first EXPO_NO_TELEMETRY=1 EXPO_OFFLINE=1 EXPO_NO_DOTENV=1 CI=1 POSTONA_QA_TARGET=m4a-autopilot-offline ./node_modules/.bin/expo start --localhost --go --port 8097 --no-dev
```

専用 Simulator にローカルの対応 Expo Go を導入し、`exp://127.0.0.1:8097/--/home` を開きます。iOS の確認が出る場合は通常の開く操作で許可します。Metro はループバックのみを使用し、外部サービスは呼びません。
他画面は `/--/settings`、`/--/history`、`/--/stop`。例として `?scenario=paused`、`?scenario=reconnect`、`?scenario=unknown`、`?scenario=enable-fails`、`?scenario=read-fails` を付けられます。`?view=end` は設定と履歴の下部表示を確認するための見本限定オプションです。

```sh
node --test qa/autopilot/contract.test.mjs
npm run typecheck
npm test
```

## M4aでの質問（M4bで解決済み）

概要型では `stopAll` と SNS ごとの実効 `state` が返ります。全体停止中にも、個別の停止設定が残っているかはこの型だけでは判定できません。そのため画面では実効状態と明示的な個別「一時停止」「再開」ボタンを表示します。SNSごとの停止設定を個別に表示する必要があれば、次の reader 設計で独立した boolean の追加を検討してください。OR による実効停止や同意の扱いはサーバーの契約で確定してください。

見本の時刻は `slot_times_v2` の事前定義のサンプルで、画面独自のスケジューラは実装していません。M4a時点では実書込・読取アダプタ、正規文面、認可、実データ用readerが後続TASKでした。M4bでは次の候補を追加しています。

## M4b の接続候補

M4bでは同じ画面を `AutopilotPort` 経由で表示します。QA 入口は `AutopilotFixture` に固定しています。M4b-app で通常のアプリにルートを追加しましたが、静的OFFのままです。将来の接続先は `ConnectedAutopilotPanel` に、信頼できる Supabase URL、公開キー、ログイン本人の token 取得関数、本人の brand selector、セッションを識別する不透明な scope key と既存接続画面への遷移関数を注入します。scope が変わった場合やアンマウント後は古い操作の token を新規取得しません。

Edgeは `supabase/functions/postona-autopilot-api/` で静的OFFです。将来の正式な作業でのみ、有効化、platform JWT 検証、サーバー専用の `POSTONA_AUTOPILOT_DATABASE_URL` と適切な LOGIN/role を確認します。今回の環境変数値の設定、LOGIN作成、deploy、実DB接続はありません。公開キー形式（publishable または legacy anon）以外は拒否します。Authの本人確認は既存の予約APIと同じライブ検証を使い、検証済みtokenのsub/session_id・非匿名・期限を照合します。公開仕様は [Supabase Edge Functions 認証](https://supabase.com/docs/guides/functions/auth) と [getUser](https://supabase.com/docs/reference/javascript/auth-getuser) を確認しました。

### 通信契約（偽DBで確認済み、reader統合は別TASK）

すべて POST、body に `action` と `brand`。brand は本人の選択子で、権限の証明ではありません。DBのRPC内で所有者を判定します。

| 操作 | 追加項目 | DBの固定関数 | 成功返答 |
|---|---|---|---|
| overview | なし | ai_overview_v2 | ok:true, overview（サーバー規約 terms 付き） |
| posts | from, to | ai_posts_v2 | ok:true, posts, truncated |
| save_with_consent | provider, settings, expectedSettingsVersion, termsVersion | update_settings_with_consent_v2 | ok:true |
| enable / disable | provider | set_enabled_v2（true / false） | ok:true |
| pause / resume | scope | stop_v2（true / false） | ok:true |

H4の `12_m4b_readers.sql` は設計29 §2.1の JSON 形をそのまま返す前提です（overview 本体、posts は配列を含むオブジェクトと truncated）。実物のreader、DBロール、所有者検査の実効性は次回に偽DBと同じ契約へ照合してください。Edgeから返すのは許可された表示項目だけです。書込成功の内部IDやepoch等を送出しません。規約はEdgeが仮文面と版を所有し、サーバーで本文のSHA256を計算します。クライアントはその版だけを送ります。QA側の規約は別の見本版です。

返答喪失・不正返答の書込は送り直さず、overviewを一度だけ読む。途中の設定＋同意の返答喪失ではON操作も送らない。既知のON拒否では前の状態を無効化する。運転中の設定変更は同意付き保存だけ。個別停止はreaderのstoppedを使用し、全体stopAllとは独立に表示。画面では当日JSTの投稿を読み、APIポートは設計上限8日までの期間指定を受けられます。変更前の見本撮影はM4aのRESULT.jsonに残し、最新追加指示に従ってM4bのSimulator再撮影は行いません。


## M4b-app の修正候補

通常アプリの `/autopilot` とホームの入口は同じ静的OFF定数で制御します。OFF時の直接アクセスは「準備中です」のみです。将来ONにする場合も、現在の非匿名ログイン・検証済みの本人のブランドが一致する場合だけ読み取りを開始します。既存の `/accounts` に接続確認を戻します。ログイン・ブランドの変更時には古い読み書きの応答を破棄します。

書込拒否・不確定時には入力を保持して同意を外し、概要を一度読み直します。保存やONを送り直しません。投稿時刻の見本は設計26 §3.1の式で計算し、失敗した履歴行は他の行を妨げず「確認中」にします。SQL NULL または JSON null のDB返答は403です。時刻の独立期待値は `docs/postona/m4/m4b-app/slot-times-cases.json` に保存しています。DBとの比較は次回の独立試験です。

今回の接続試験はローカルの偽DBと通信関数のスタブだけで実行します。Simulator・Metro は起動しません。

```sh
node --test qa/autopilot/*.test.mjs
```
