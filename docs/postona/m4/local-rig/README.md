# H1 M6 local rig

専用Mac内試験。設計55 §3、承認34の範囲で使用する。実Auth、実SNS、実AI、共有DBは使わない。合成の本人1名と、実候補SQL 01〜15、共通費用台帳、実API・Threads延長入口と本物の延長部品を使う。通信と再接続の資格状態だけ合成する。

## 起動

- H1の専用worktreeの固定M6統合HEADで実行。JST 23:50–00:09には新規起動しない。所有するPG17は最大2クラスタ。PGはUnix socketのみ。
- 事前に両ポートが空いていることを確認する。`lsof -nP -iTCP:18781 -sTCP:LISTEN` と同じ18782の確認を行う。
- 専用scratchを `mktemp -d /private/tmp/h1-m6rig.XXXXXXXX` で作る。以後 `rig` はその絶対パス、`repo` はH1専用worktreeの絶対パス。使い捨てPGの原本は専用記録フォルダ `~/Developer/postona-pg17-runs/` 配下のH1記録にも直接残せる。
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
- 画面に「POSTONA 試験用」「合成延長・接続／Mac内DB」があることを確認。

## 自動シナリオと記録

初期の試験用サインイン情報を読み込んだアプリは、自動シナリオを実行する。実画面の `AutopilotHome` / `AutopilotSettings`、実 `useAutopilotSession` と実ポートを使う。製品のコード、同意の動作、実APIの結果は差し替えない。外部GUI操作に頼らず、各試験段階を表示して12秒保持する。

1. 期限6日・警告のあるホームとThreads設定。合成の設定を同じセッションhookで同意してON。
2. 実Threads延長handlerに合成成功通信を注入し、読み直したホームと設定で警告消失、運転中と設定/同意の世代を保持。
3. 同じ合成アカウントの時刻だけを調整（2日経過、期限10日）。実延長handlerに合成190を返し、読み直しで警告。接続/資格/同意は維持。
4. 合成の同一アカウント再接続を一つのDB取引で再現し、読み直したホームと設定で警告消失・同意が必要・入力保持。もう一度同意して運転中に戻る。

`logs/rig-http.log` の `control:checkpoint` と `detail.phase` に対応して `xcrun simctl io "$device" screenshot <H1記録フォルダ内の写真path>` で写真を保存する。ファイル名に加えて画面に表示された段階名を照合し、撮影の遅延で異なる段階が写った場合は記録に明記する。試験が失敗した場合は失敗stageの表示、API記録とDB snapshotを確認し、製品コードは変更しない。各チェックポイントには資格そのものではなく世代のhash、同意version、期限の範囲、実延長結果が記録される。最終チェックポイントの後、試験アプリがサーバーを停止する。旧M5の手動生成/送信の試験は固定第1候補のrigと正式一本道の記録を参照。

## 終了

自分の試験サーバーだけを停止する。画面から停止できない場合は、該当runの `stop-server` を作成して終了を待つ。自分のMetroとSimulatorも停止し、`lsof` で18781/18782の待ち受けがないこと、RESULT.jsonのcleanupとrollback差分を確認する。実SNS接続・本番操作・pushは行わない。
