# POSTONA｜iPhoneで試す日の準備表

**初日は試験用の本人でメールログインし、見本の投稿先と本文の確認まで。実投稿0件です。** 端末用の識別名は未設定、署名は未確認、Xの手動送信は製品ではOFFです。見本で確認できるのは画面の動きまでです。

## 友也さんがすること（上から順に）

| 済 | どこで何をするか | 目的 |
|---|---|---|
| □ | iPhoneの「設定 → 一般 → 情報」でiOSを確認。試す1台、受信できるメールアドレス、費用の上限を決める。 | Threadsから戻る試験にはiOS 17.4以上が必要です。 |
| □ | Appleの開発者画面で契約・チーム・管理者を確認し、Macから直接入れるか、TestFlightで配るか決める。 | 選んだiPhoneにアプリを入れる許可を用意します。Appleでのログインは後日でも構いません。 |
| □ | Supabaseの管理画面で本番とは別の試験場所を選ぶ。担当者と、利用登録済みの試験用本人Aと、未登録の別人Bを用意する。 | 本番に触れず、人を替えても前の人の設定や履歴が見えないか確かめます。 |
| □ | Xの開発者画面で試験用アプリと自分の試験アカウントを選ぶ。本人の許可を得てから、下表の投稿用の戻り先と権限を登録する。 | ログインするだけでは、Xに投稿する許可は出ません。 |
| □ | Threadsを試すなら、Metaの開発者画面で試験ユーザーを招待し、本人が承認。下表の戻り先と許可を照合する。 | サイト経由で同じiPhoneに戻るためです。サイト名が決まるまで保留します。 |

**お金**　Apple Developer Programの年会費、配布・作成サービス（EAS等）、Supabaseの利用・保存・メール配送、XとThreadsのAPI、サイトの名前と運営、AIの生成・相談が確認対象です。金額・無料枠・既存契約で足りるかは各項目とも**当日確かめる**。上限を決めるまで契約・課金しません。[費用メモ:71](device-readiness.md#L71)

## アプリ担当が先に用意するもの

| 項目 | 現状 → 当日までの準備（リンク先はファイルと行） |
|---|---|
| 名前と署名 | [アプリ設定:3–8,27–29](../app.json#L3)にiPhone用の固有名（Bundle ID）が未設定。[見本:3](../qa/device-preview/README.md#L3)とは別にAppleへ登録し、チーム・端末・証明書・許可証を合わせ、実機用に作り直す。[署名:67–70](device-readiness.md#L67) |
| 試験用サーバー | [接続先:14–17](../src/data/repository-selection.ts#L14)と[選択:11–15](../src/data/data-source-mode.ts#L11)を照合。`EXPO_PUBLIC_DATA_SOURCE`（データ元）を `supabase` に指定。無指定は見本。試験用URLと端末用公開キー、本人別の読み書き制限、登録・接続の処理を確認。実際の設定は未確認。秘密の値はサーバーだけで管理。 |
| ログインの戻り先 | Supabaseの許可一覧は `kabumori-social://auth-callback`。メール確認で `sb_flow_id` が付く場合も試す。SNSでログインする場合は提供元に試験用Supabaseの `/auth/v1/callback` を登録。メールの有効化は[アプリ:107](../src/providers/auth-provider.tsx#L107)とサーバーの両方で確認。[認証:45–53,58–62](auth-release-readiness-phase3.md#L45) |
| Xの投稿用 | Xに `kabumori-social://oauth-callback` を登録。接続コードは実装済み。試験サーバーと戻り先をそろえ、読み取り・投稿・画像・接続更新の範囲を照合。[区別:15–17](../src/domain/auth-flows.ts#L15)・[権限:192–208](phase9-x-oauth-onboarding.md#L192) |
| Threads用 | Meta、試験サーバー、`expo.extra.threadsConnectCallbackUrl` に同じHTTPSの戻り先を1つ。引数なし、末尾まで一致。Apple側と `expo.ios.associatedDomains` にサイトの関連付け（`applinks:〈同じホスト〉`）、サイト側に対応アプリの証明ファイル（apple-app-site-association）が必要。アプリの両設定は未記入。許可は `threads_basic` と `threads_content_publish`。[設定:16–29](../src/features/threads-connect/threads-connect-runtime.ts#L16)・[条件:91–99,137–140](../src/domain/threads-connect.ts#L91) |
| スイッチ | OFFの項目はThreadsの[接続:9](../src/domain/threads-connect.ts#L9)・[解除:8](../src/domain/threads-disconnect.ts#L8)・[手動投稿:8](../src/domain/threads-manual-publish.ts#L8)、[自動運用:4](../src/features/autopilot/app-entry.ts#L4)、予約の[X:13](../src/features/schedule/reservation-store.ts#L13)・[Threads:16](../src/features/schedule/remote-threads-reservation-store.ts#L16)、[承認:7](../src/features/approvals/approval-gate.ts#L7)・[素材BOX:5](../src/features/media-box/media-box-gate.ts#L5)。利用終了は `EXPO_PUBLIC_ACCOUNT_DELETION_ENABLED` の[ビルド設定:108](../src/providers/auth-provider.tsx#L108)とサーバーの確認が必要。[Xの手動送信](../src/lib/x-single-post.ts)もOFFです。試験版だけで許可された画面を選び、送信・予約・自動実行は止める。 |

## 第8候補で実機に進む条件

[公開判定表](../../../docs/postona/m10/release-switches.md)の37定義はすべてOFFです。製品の公開判定は保留です。試験先で次を確認できないときは見本で終了します。

| 場面 | 確認して止める所 |
|---|---|
| ログインと利用開始 | 共通ログインとPOSTONAの利用権を別々に確認。第8候補は通常の利用開始で権利が付くため、本人限定の試験は隔離した試験先だけで行う。試験用の2人で設定や履歴の混在を検査する。利用権を一括で付けない。 |
| 終了と解除 | SQL 24の本人限定の消去、サービスだけの終了と共通退会の違いを確認。SQL 26のMeta受付（S19）は戻り先と別の受付で、専用の接続と保存期限の判断が必要。Threadsの通常解除（A02・S18）はDBでも閉鎖中。終了や外部失効の完了を画面だけで判定しない。 |
| 接続・投稿 | OAuthの接続は別承認。ThreadsはS14・S15が閉じているため端末設定だけでは接続できない。別日に手動投稿が承認された場合のみ、XはA09・S09、ThreadsはA03・S25と資格の前提を確認。Threadsの予約送信はSQL 23が必要で、自動起動は未接続。 |
| 自動運用 | SQL 25の媒体別照合と保守S06が前提。閲覧・停止S07、開始S28、X送信S05、Threads送信S26は別々。初日は見本だけで試す。 |

## 当日のチェック

- [ ] 試験版・試験先を確認。メールでログイン → 試験用の既存利用権を確認 → 自分の作業場所 → ホーム。本番に入ったら中止。
- [ ] 接続の許可があるSNSを一つ選び、戻った画面で本人の名前とIDを確認。ログインの自動更新なら続き、別の人や入り直した人では止まることを確認。
- [ ] 見本データで設定・同意・予定・履歴・一時停止を確認。通信断、開き直し、別人への交代も試す。見本と実際の結果を分けて記録。
- [ ] **送信前で止める。** 投稿先・本文・公開範囲を照合。送信、予約確定、自動運用オンは押さない。先に進めない場合は画面名だけ記録。認証情報や戻ったときのURLは記録しない。
- [ ] **別途許可が出た日だけ**、送信経路と止め方を確認し、指定した試験用SNS一つに承認済みの短文を1回だけ送る。返事がなくても再送せず、SNS側で件数を確認。投稿先・件数・時刻を記録して終了。

**決めてほしいこと**　友也さんは表示名・識別名・署名チーム・配布方法・試すSNS・費用上限を選んでください。表示名は「POSTONA 試験」、識別名は本人のドメインを逆順にした名前に `.postona.staging` を付ける案です。くろちゃんへの提案は、初日は1台、メール、見本の確認まで。Threadsはサイトから戻れた後に試し、有料利用・実投稿・公開はそれぞれ別に判断します。

## 試験版を準備する（Appleへのログインは不要）

アプリのフォルダで、下の架空の例の `output` を、Gitの外で親が存在する新しい絶対パスに替えます。製品の内容に未確定の変更があると停止します。公開キーは標準入力だけで受け取ります。試験専用の端末用キーだけを使い、入力を履歴に残さないでください。

```sh
node scripts/staging/prepare.mjs <<'JSON'
{"name":"動作確認","bundleId":"dev.riglab.postona.staging","url":"https://fixture.invalid","publicKey":"sb_publishable_fixture0000","switches":[],"output":"/tmp/riglab-trial-01"}
JSON
```

- **初日** は `switches: []` でメールと利用状態を確認し、見本の本文までで終了。Xの接続は別途許可された日だけ。Threads接続も試す日は `THREADS_CONNECT_UI_ENABLED` と `callback`（例 `https://fixture.invalid/threads`）を両方足します。
- **手動で1回** は即時投稿の許可が出た日に `POSTONA_X_SINGLE_POST_APP_ENABLED` か `THREADS_MANUAL_PUBLISH_UI_ENABLED` の一方だけを追加します。Threadsは上記の接続と戻り先も必要です。端末内で最初の送信前に枠を使い、失敗しても戻りません。端末の初期化・再インストールをまたぐ件数管理はサーバー担当の確認が必要です。
- 識別名は自分のドメインの逆順にアプリ名と `.staging` を足します。接続先は試験用Supabaseの正規URL、架空の `.invalid`、または手元の `127.0.0.1` に限定。戻り先は `staging` のラベルがあるHTTPSの試験サイト（模擬は `.invalid`）。本番の判定に使う移行元の一覧が変わると停止します。鍵、接続先は報告書でハッシュにします。
- 出力した `summary.txt` と `manifest.json` で投稿先・変更点を確認します。複製専用の戻り先を試験側に登録してください。Xはアプリ側の接続まで実装済み、製品OFF、サーバー資格の接続と実投稿は別の承認が必要です。
- 実機用の作成日には、ロックファイルどおりのExpo・React Nativeなどの部品とiOS用Pods、Xcodeが必要です。Appleで試験用のApp IDと端末を登録し、署名チーム、開発証明書、プロファイルを用意。ThreadsはAssociated Domainsとサイトの関連付けも照合します。TestFlightならApp Store Connectの試験枠と招待が必要です。初日は実投稿0件です。

合成データでの検査はクリーンな状態で `node --test tests/staging-gates.test.mjs`、続けて `node scripts/staging/verify.mjs <Git外の新しい絶対パス>`。後者は同じ親の配下に新しい専用フォルダを作り、既存の依存部品を参照し、3通りの画面・型・Expo設定を通信なしで照合します。
