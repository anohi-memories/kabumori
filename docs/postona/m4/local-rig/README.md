# H1 M5 local rig

専用Mac内試験。設計35 §4、承認34の範囲で使用する。実Auth、実SNS、実AI、共有DBは使わない。合成の本人1名と、実候補SQL 01〜14、共通費用台帳、API・生成/送信入口と本物の生成/送信部品を使う。通信だけ合成する。

## 起動

- H1の専用worktreeの固定M5統合HEADで実行。JST 23:50–00:09には新規起動しない。所有するPG17は最大2クラスタ。PGはUnix socketのみ。
- 事前に両ポートが空いていることを確認する。`lsof -nP -iTCP:18781 -sTCP:LISTEN` と同じ18782の確認を行う。
- 専用scratchを `mktemp -d /private/tmp/h1-m5rig.XXXXXXXX` で作る。以後 `rig` はその絶対パス、`repo` はH1専用worktreeの絶対パス。
- 次をH1専用worktreeで起動する。ログ中の `RIG_READY` を待つ。最大15分で自動停止。直後に `listener-start.txt` が127.0.0.1:18781のみであることを確認する。

```sh
python3 -B "$repo/docs/postona/m4/local-rig/run.py" --scratch "$rig" > "$rig/rig.log" 2>&1
```

アプリは製品の設定ファイルをコピーせず、専用scratchに必要なモジュールだけを配置する。

```sh
app="$rig/app"
src="$repo/apps/social-mobile"
mkdir -p "$app/src/components" "$app/src/constants" "$app/src/features" "$app/qa"
cp "$src/package.json" "$src/package-lock.json" "$src/tsconfig.json" "$app/"
cp "$src/src/components/ui.tsx" "$app/src/components/"
cp "$src/src/constants/theme.ts" "$app/src/constants/"
cp -R "$src/src/features/autopilot" "$app/src/features/"
cp -R "$src/qa/autopilot-live" "$app/qa/"
cd "$app"
node -e 'const fs=require("fs"); const p=require("./package.json"); p.main="./qa/autopilot-live/simulator-entry.js"; fs.writeFileSync("package.json",JSON.stringify(p,null,2)); fs.writeFileSync("app.json",JSON.stringify({expo:{name:"POSTONA Local Rig",slug:"postona-local-rig",version:"1.0.0",orientation:"portrait",userInterfaceStyle:"light"}})); fs.writeFileSync("metro.config.js","module.exports=require("+JSON.stringify("./qa/autopilot-live/metro.config.cjs")+");");'
npm ci --offline --ignore-scripts --no-audit --no-fund
POSTONA_QA_TARGET=m5-autopilot-local-rig EXPO_NO_TELEMETRY=1 EXPO_OFFLINE=1 EXPO_NO_DOTENV=1 CI=1 NODE_OPTIONS="--require=$app/qa/autopilot-live/guard-listen.cjs --dns-result-order=ipv4first" ./node_modules/.bin/expo start --localhost --go --port 18782 --no-dev
```

- Metro起動直後の `lsof` を保存し、127.0.0.1:18782のみであることを確認する。他アドレスなら自分のプロセスを停止する。
- 自分専用のiOS Simulatorを起動し、キャッシュ済みExpo Goを使う。製品アプリや他のSimulatorは操作しない。専用UUIDで `xcrun simctl openurl "$device" 'exp://127.0.0.1:18782/--/home'` を実行。
- 画面に「POSTONA 試験用」「偽AI・偽SNS／Mac内DB」があることを確認。

## 操作と記録

1. X設定を表示、初期の未来枠を確認、チェックを付けて同意/ON。DBの設定・同意・enabledを確認。
2. 「生成」で予約がplannedになり、予定タブに文面が出る。枠時刻を過ぎて「送信」。予定タブを開き直して履歴の投稿済みとDBのpublished、偽送信1回を確認。
3. X一時停止/再開、OFFと確認ダイアログ、再同意/ON、全体停止/再開。操作ごとにcontrols、同意、enabledを照合。
4. 回数と時間帯を変更し同意保存。次に「次の保存応答喪失」を押し別の設定に変更、同意保存。表示が確定状態の再読込を案内し、DB上の設定versionが一度だけ増えることを確認。
5. 「サーバー停止」を押し、停止操作を試す。状態未確認と読み直し案内が表示されることを確認。

各操作の画面と `logs/rig-http.log` のRIG_STATEを保存する。終了後にrunnerが最終DBの記録、rollback、PG停止・専用データ/socketの破棄を行う。厳格ACL不一致は監査JSONに記録し、前後とも厳格ACL不一致ならFAIL。合成費用と投稿番号もRIG_STATEに記録する。

## 終了

自分の試験サーバーだけを停止する。画面から停止できない場合は、該当runの `stop-server` を作成して終了を待つ。自分のMetroとSimulatorも停止し、`lsof` で18781/18782の待ち受けがないこと、RESULT.jsonのcleanupとrollback差分を確認する。実SNS接続・本番操作・pushは行わない。
