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

## 次のデータ契約に関する質問

概要型では `stopAll` と SNS ごとの実効 `state` が返ります。全体停止中にも、個別の停止設定が残っているかはこの型だけでは判定できません。そのため画面では実効状態と明示的な個別「一時停止」「再開」ボタンを表示します。SNSごとの停止設定を個別に表示する必要があれば、次の reader 設計で独立した boolean の追加を検討してください。OR による実効停止や同意の扱いはサーバーの契約で確定してください。

見本の時刻は `slot_times_v2` の事前定義のサンプルで、画面独自のスケジューラは実装していません。実書込・読取アダプタ、正規文面、認可、実データ用 reader は後続TASKです。
