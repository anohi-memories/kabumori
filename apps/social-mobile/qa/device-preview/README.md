# POSTONA 見本アプリ（iOS）

自動運用のホーム、設定・同意、予定・履歴、停止・再開を同じ画面と合成データで確認する独立したReleaseアプリです。識別子は `com.anohi.postona.offlinepreview.h5`、表示名は「POSTONA 見本」です。製品の画面・設定は変えません。更新配信と開発用ネットワーク検査は無効にし、見本のJS通信入口を拒否します。

## ローカルでの準備

`apps/social-mobile` から、以下を新しい一時ディレクトリに実行します。実際に使うパスは空きディレクトリに変更してください。

```sh
preview=/tmp/postona-preview-new
node qa/device-preview/prepare.mjs "$preview"
cd "$preview"
EXPO_OFFLINE=1 EXPO_NO_DOTENV=1 EXPO_NO_TELEMETRY=1 npm install --offline --ignore-scripts --no-audit --no-fund
```

今回のMacでは npm の `@expo/cli` のメタデータが未キャッシュで、上の処理は `ENOTCACHED` により停止しました。JSバンドルとiOSネイティブ設定だけの検証は、別の新規ディレクトリへ準備し、元の既存 `node_modules` を `.env*` を除外してコピーした上で、通信を拒否するNodeガードを使って実施しました。コピーされた製品依存の全体は配布物にせず、バンドルをソースマップおよび内容で検査してください。実機用の依存は上記独立package.jsonに記載した4パッケージを基準に解決します。

以下の `qa_tools` は元の `apps/social-mobile/qa/device-preview` の絶対パスを指定します。依存の解決が可能な状態で実行します（今回の検証ではローカルコピー）。

```sh
qa_tools=/Users/yuya/Developer/postona-m4a/apps/social-mobile/qa/device-preview
export EXPO_OFFLINE=1 EXPO_NO_DOTENV=1 EXPO_NO_TELEMETRY=1 EXPO_NO_CLIENT_ENV_VARS=1 CI=1
export NODE_OPTIONS="--require $qa_tools/no-network.cjs"
node node_modules/expo/bin/cli export:embed --platform ios --entry-file device-entry.js --dev false --minify true --bundle-output main.jsbundle --sourcemap-output main.jsbundle.map --max-workers 2
node node_modules/expo/bin/cli prebuild --platform ios --no-install --template ./node_modules/expo/template.tgz
node "$qa_tools/configure-native.mjs" "$PWD"
node "$qa_tools/verify-artifacts.mjs" "$PWD" main.jsbundle main.jsbundle.map
```

`export:embed` は開発サーバーの待ち受けを作らないエクスポートです。生成されたAppDelegateではRelease時に `main.jsbundle` を内蔵リソースから読みます。Debug設定で起動しないでください。

## 今回の停止点と必要な部品

ローカルで CocoaPods のPodキャッシュとReactNativeネイティブアーカイブキャッシュが確認できませんでした。従ってSimulator向けネイティブコンパイル、導入、画面実操作は未実施です。外部取得を再許可する場合、独立ディレクトリだけで次を解決してください。

- npm registry (`registry.npmjs.org`) の `@expo/cli`（Expo 57.0.23指定の依存）を含む、独立パッケージの不足分。
- CocoaPods CDNのPod specとPodfileから決まる依存、およびMaven Central (`repo1.maven.org/maven2`) のReact Native 0.86.3の `react-native-artifacts`（reactnative-core / reactnative-dependencies、必要な構成）、Hermes iOSのDebug/Releaseアーカイブとチェックサム。CocoaPodsの解決結果によって他のPod取得も必要になります。

取得が要る正確なアーカイブサイズはオフラインのため未確認です。JS依存の既存コピーは487MB（展開済み・製品の依存を含む）であり、ネイティブ部品も展開後は数百MB以上になる可能性があります。

## 友也さんが実機で確認するとき

1. 外部部品取得の承認後、独立プロジェクト内で依存解決・prebuild・構成確認を完了し、`ios` のPodをインストールします。開発用サーバーは不要です。
2. 生成された `.xcworkspace` をXcodeで開き、「POSTONA 見本」の識別子を確認して、自分のTeamで署名します。自分のiPhoneを選び、RunのBuild Configurationを **Release** に設定してビルド・導入します。
3. ホームの機能表示、設定・同意、予定・履歴、停止・再開を操作し、機内モードでも動くことを確認します。確認用の見本データだけを使用します。

Simulatorを確認する場合も、H5専用端末だけを選び、Releaseでビルドします。今回の生成物はネイティブ実行可能な `.app` になる前の状態です。製品アプリの署名、導入、EAS、Appleログインは後続の別作業です。

## 2026-12-23：最新の画面再読込と部品の取得前確認

再読込修正HEAD `6e05430ec35523838f553b10466ef10c56afee88` でRelease JS bundleとiOS prebuildを再生成し、内容検査も合格しました。ネイティブビルド前に承認された `repo1.maven.org` へHTTP HEADを送ったところ、RN 0.86.3のCore/Dependencies（Debug/Release）とHermes 250829098.0.17（Debug/Release）の6件すべてが `repo.reactnative.dev` へ301を返しました。転送先は現在の許可対象外のため、追従も取得も行っていません。アーカイブのサイズは転送先での確認が必要です。次の取得には転送先の明示許可、続いて3GB上限内のサイズ確認とチェックサム照合が必要です。Simulator用.appは未生成です。
