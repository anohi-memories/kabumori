# H1 第36件の試験結果

postona-h1-active-service-and-first-release-20261229-36 ／ 土台 `4367c89f89fc890009b8ebd132afaf3e846c22e5` ／ C1 ／ 本番反映は別承認。

## 最終試験

| 集合 | 実測 |
|---|---|
| 利用権と許可 | access42、PG 170011、TCP 無効。競合 5件、古い状態による書込み0件 |
| 共通退会 | full42、元の4件合格。許可なし・取消済み2件も削除、再加入者2件が改めて許可を必要とした |
| 終了と消去 | matrix42、基準26件と追加3件合格。終了→再開後に古い予約、同意、設定各0件 |
| 入力 | 3セットとも01〜29、順逆58ファイルを記録。サーバーと外部通信は分離。PGはUnixソケットのみ |
| サーバー | server02、167 + 229 + 605 + 9 = 1010件、失敗0 |
| API・アプリ | ui01、単独の結合試験1件。APIの拒否と端末の理由変換を検査 |
| 導入順・公開条件 | order01、169 server files, 160 standard and extended calls, 1 deferred, 1 full profile / 37 definitions, 37 names |

最終版の原本SHA256は `109ed316b3174680dd36399d23d4cac560dd3e6c95206c525c5d4e1ea6acf1c9`。試験の前後でアプリ側とAPIのソース差分は0。試験ハーネスを修正して再試行した。サーバーの初回試験は件数判定だけの不一致。28・29は最終の3セットで同一の候補を使用。

### 独立性・競合と限界

- 29・28の順で外して28・29を再導入。各段階のスキーマ・役・データベース一覧をバイト比較し、4組すべて差分0。別に01〜26からも検査した。旧本文へ一時的に戻すテストは、対象1つだけを元の固定本文で置き換えてトランザクション内で意図した異常を検出し、必ずロールバックして現行のハッシュを再照合する。
- 取消が先行した時、開始・再開は待機して拒否。開始が先行すれば取消がその確定を待つ。終了と有効化・再開では終了が先行する順序で待機を検出した。許可表の読取で判定できない場合や許容外の分離レベルでは拒否した。
- 拒否後の新規作業は0。一部の古い予約・取得済み処理は失敗として閉じる。旧データを強制的に残した終了済み状態は、既存の終了確認が阻止するため **NOT_RUN**。実際の終了後の再開と、旧作業が残る未登録・終了処理中を検査した。
- **NOT_RUN** 有料AI、実SNS、OAuth、本物の接続情報の更新、外部決済、共有・本番DB、利用者登録、全員公開、旧利用者のX移行、端末での実ログイン、push、PR。今回のローカル候補と合成試験の範囲外。Threadsの手動公開のサーバー署名付き継続、正常な送信中AIの全媒体ごとの各段階、同一要求の全再送分岐を実行したとは判定していない。入口の拒否と既存の処理を終結する動作を独立に記録した。SQLの結果だけで外部の支出、実送信、切替後の本番動作を判断しない。
- 元の包括的な全SQLの逆順取り外しは、履歴を残す候補があるため対象外。C9の28・29の切り戻しとは別に扱う。Deno試験はキャッシュ限定、依存の取得0。切替検査が実行できる場合でも候補の本番適用を意味しない。

## 判定

| 項目 | 結果 | 判定根拠 |
|---|---|---|
| A1 3関数で本人の利用権 | PASS | 設定保存、有効化、停止解除に本人の有効な `x_autopost` が必要。単独保存も対象。 |
| A2 判定の順・書込み | PASS | 持ち主と共通アカウントの確認・ロック後、設定と停止行の作成前に `SERVICE_NOT_ACTIVE`。拒否前後の88表に差分なし。 |
| A3 停止・無効化・同意撤回 | PASS | 許可取消と利用停止が重なった状態でも停止、無効化、同意取消、照会に成功。 |
| A4 照合と権限 | PASS | 旧本文・所有者を照合し、変更後の本文も検査。追加の参照実行権は停止関数の所有役に既存の利用開始時刻関数1つだけ。 |
| A5 API・アプリ | PASS | 実際のAPIハンドラの3操作で403と `SERVICE_NOT_ACTIVE`。モバイルの既存の理由変換・表示文と加入時の拒否形式を確認。 |
| B1 許可の表 | PASS | 非公開、RLS有効、4列。anon / authenticated / service_role は表・列の権限なし、判定関数も直接実行不可。 |
| B2 開始・再開の制限 | PASS | 2入口の本文と残存確認を固定。許可なし、取消済み、判定不能はいずれも拒否。kabumoriの入口は変更0。 |
| B3 応答 | PASS | `blocked` と `SERVICE_NOT_READY` を既存のアプリが解釈。 |
| B4 退会と残存 | PASS | ログイン削除に連動して許可も消去。サービス単独の終了では保持。共通の残存判定の対象にも追加。 |
| B5 全員公開の手順 | PASS | 29だけを外す手順と、承認履歴が残る場合の停止条件を記載。公開操作は未実行。 |
| C1 開始・再開の拒否 | PASS | 共通アカウントの作成前と作成後、終了後、許可取消後を照合。許可なしの開始・再開は88表の差分0。 |
| C2 開始入口 | PASS | 未登録・終了済み・終了処理中と、未登録・終了処理中の旧作業ありを比較。新規の予約・利用枠・費用・資格更新0。下表参照。 |
| C3 許可あり | PASS | 開始、同意付き保存、有効化、一時停止、再開、再同意、設定更新を確認。 |
| C4 終了など | PASS | 一時停止、無効化、撤回、確認、利用終了、未許可・取消済みの退会を確認。接続解除は合成PGのトランザクション内だけでX・Threadsの解除結果を照合してロールバック。 |
| C5 許可の取消 | PASS | 新しい開始・再開を拒否。利用中の人は有効なままで、既存の有効化・再開も可能。利用自体を止めるには別途、通常の停止・終了が必要。 |
| C6 利用終了・退会後の再加入 | PASS | 既存同意と予定を持つ人のサービス終了、再開後の予約・設定・同意0。新規IDでの再加入2件も許可を再確認し、再許可後に旧データ0。 |
| C7 かぶモリ | PASS | 初回許可なしで開始→退会→再開。単独退会と共通退会の既存条件も照合。 |
| C8 同時実行 | PASS | 取消先行の開始・再開、開始先行の取消、終了先行の有効化・再開。ロック待ち5件、古い状態での書込み0。 |
| C9 往復・意図した欠落 | PASS | 29単独・28の取り外し、再導入の4比較で差分0。旧本文へ一時的に戻した5例を5件とも検知。01〜26にも28・29の適用と逆順の取り外しが成立。 |
| C10 総合 | PASS | 01〜29で退会4/4、26+3件すべて成功。追加退会2/2。サーバー167・229・605・9、導入順と公開スイッチ、API→アプリの確認も成功。 |

## 全試行

原本の基点は `~/Developer/postona-pg17-runs/h1-active-service-and-first-release-20261229-36/`。全47件、PASS 23、FAIL 24。PG17の43件は全件で停止・データ破棄・ソケット撤去を確認。元の結果は上書きせず各試行を区別。原本で時間切れに分類された失敗0。試験器の構文確認など、起動前に止まり RESULT.json を作らなかった操作は含めない。

| 全 RESULT.json（上の基点からの相対パス） | 記録 | 経過 |
|---|---|---|
| `full01/runs/run-6yu1o7dk/RESULT.json` | FAIL | 許可件数に隣接の合成利用者を含めた。4人を個別照合して修正。 |
| `matrix01/runs/run-pmqshxs8/RESULT.json` | PASS | 中間検証 |
| `order01/RESULT.json` | PASS | 導入順・スイッチ |
| `ui01/RESULT.json` | PASS | APIとモバイル変換 |
| `full02/runs/run-mqvyqye8/RESULT.json` | PASS | 中間検証 |
| `server02/RESULT.json` | PASS | サーバー全4組 |
| `gate03/runs/run-9ao8lnu7/RESULT.json` | PASS | 構成確認 |
| `access04/runs/run-tmdl9cbs/RESULT.json` | FAIL | 検証補助の参照テーブル名が旧版。 |
| `access05/runs/run-t_xczika/RESULT.json` | FAIL | 試験補助の import 名が未定義。 |
| `access06/runs/run-xwn9sutq/RESULT.json` | FAIL | サービス開始前に接続済みの試験行を準備した。 |
| `access07/runs/run-_hehv21m/RESULT.json` | FAIL | 未登録者に所有者の前提がない。 |
| `access08/runs/run-jzotvutn/RESULT.json` | FAIL | 同じ所有者の前提を満たせず。 |
| `access09/runs/run-5x_khujk/RESULT.json` | FAIL | 未登録者の所有権の事前照合が偽。 |
| `access10/runs/run-x0ee4fn8/RESULT.json` | FAIL | 許可済みの試験者の作業場所と所有者が未紐付け。 |
| `access11/runs/run-0ikqxmva/RESULT.json` | FAIL | 終了例でローカルのX処理結果が未記録。 |
| `access12/runs/run-10mx73dn/RESULT.json` | FAIL | 試験の消去関数参照名が未定義。 |
| `access13/runs/run-mfk0lndi/RESULT.json` | FAIL | 消去RPCの引数の組合せを修正。 |
| `access14/runs/run-bq15533g/RESULT.json` | PASS | 中間検証 |
| `access15/runs/run-flxx0w8_/RESULT.json` | FAIL | 試験内のSQLに補間前の波括弧が残った。 |
| `access16/runs/run-k42qfp5r/RESULT.json` | PASS | 中間検証 |
| `access17/runs/run-h5xaavoz/RESULT.json` | PASS | 中間検証 |
| `access18/runs/run-vkp9ls67/RESULT.json` | PASS | 中間検証 |
| `full19/runs/run-k_l5db_8/RESULT.json` | PASS | 中間検証 |
| `matrix20/runs/run-ee34apj5/RESULT.json` | FAIL | 終了のみの4人には許可を残す期待が必要。退会は残存0を維持。 |
| `matrix22/runs/run-em86xvvb/RESULT.json` | FAIL | 26＋3件の後の再開テスト用の識別名が不足。 |
| `access23/runs/run-snfv3ebm/RESULT.json` | FAIL | 試験用の接続時刻を設定する役が違った。既存の合成用所有役で準備。 |
| `access24/runs/run-0es3m53t/RESULT.json` | PASS | 中間検証 |
| `matrix25/runs/run-x4j3svdc/RESULT.json` | PASS | 中間検証 |
| `access26/runs/run-g55z_g6k/RESULT.json` | FAIL | Xの取得拒否でも既存予約が必ず失敗になると仮定。予定のまま、取得0の経路も照合。 |
| `access27/runs/run-rn7wym3u/RESULT.json` | FAIL | 古いAI行を残したまま終了済みの合成状態を作ろうとして、既存の残存検査が拒否。 |
| `access28/runs/run-83xwcank/RESULT.json` | FAIL | 設定省略だけでは残存検査が拒否。正規の利用終了・消去後の状態と、取得済みの未登録・削除中を分けた。 |
| `access29/runs/run-ejq_z7z_/RESULT.json` | PASS | 中間検証 |
| `matrix30/runs/run-shxmjwq4/RESULT.json` | PASS | 中間検証 |
| `full31/runs/run-o19722fy/RESULT.json` | FAIL | 追加の退会は2件とも成功したが、再加入時の内部表照合が失敗。 |
| `full32/runs/run-db4vo5p7/RESULT.json` | FAIL | 2件とも追加の再許可・開始後の照合で停止。内部表の検査を専用観測セッションへ分離。 |
| `full33/runs/run-osppwkyo/RESULT.json` | PASS | 中間検証 |
| `access34/runs/run-vzgu126b/RESULT.json` | PASS | 中間検証 |
| `matrix35/runs/run-8cp42o4n/RESULT.json` | PASS | 中間検証 |
| `server36/RESULT.json` | FAIL | 229件を228件とした期待数が誤り。実測4組とも試験失敗0。 |
| `access37/runs/run-djsgsvtr/RESULT.json` | FAIL | X更新を期限内に設定する試験で、基準の更新時刻が足りなかった。 |
| `access38/runs/run-dasy_17p/RESULT.json` | PASS | 中間検証 |
| `access39/runs/run-fbxu6pwd/RESULT.json` | FAIL | 正例でAI予定を作る合成利用者のプランが不足。 |
| `access40/runs/run-v8ebrp08/RESULT.json` | FAIL | 実在する合成AI予定が同意失効で拒否された。利用権専用エラーだけを期待した試験を修正。 |
| `access41/runs/run-9cvo6tv_/RESULT.json` | PASS | 中間検証 |
| `access42/runs/run-lqtr8fke/RESULT.json` | PASS | 最終 01〜29・権限と機能、競合、導入往復 |
| `full42/runs/run-f68d37fq/RESULT.json` | PASS | 最終 退会4件＋補足2件・再加入 |
| `matrix42/runs/run-vpzk8h0_/RESULT.json` | PASS | 最終 26+3・サービス再開 |

### 監査用ハッシュ

設計110は `5aed5564f409f739efaa721afef5567fcd4784c464fe429c12dde38845c71a29`、設計107は `a0435e93de2b7f16897a0954aeaecf376f72c3d6fcd8afe27afd5907e00113e4`。SHA256を所定値と照合した。試験したSQLのSHA256は次のとおり。

- `supabase/candidates/postona_ai_v2/28_m11_active_service.sql` — `c713922aae578f7f70969d0ad51aad133b3d108d325218243e3fbe0419122d3c`
- `supabase/candidates/postona_ai_v2/29_m11_first_release_start.sql` — `e868a48d1717b67ce4bc52ad5a61636dbb349e343dc73503050f1e7d70bd5cab`
- `supabase/candidates/postona_ai_v2/down/28_m11_active_service_down.sql` — `1db304eb1dd8a61c6ef5ceb095eecfdfba58ebff13bc516e29db48f7544c415f`
- `supabase/candidates/postona_ai_v2/down/29_m11_first_release_start_down.sql` — `c94a2e3ad5c1ad0e5a9fadcfb1d1eaad37bda668674401e4929f80e5a62acbe9`

すべての RESULT.json のSHA256を原本の順に記す。

```text
3b41505a5a966556c585994ba0216a1bffc9845ee14dec4ac886c94320b0efab  access04
71c37dfc959c3e0ecdce097d3e9e7db0fc27f0c69a628052204c7eaaebdecefe  access05
326ae4e7098e1f0d4195badfa82d6c82f2842e98e6caf63330a3cb519f7a4676  access06
2cee6c8354b1128b62731de33ce462f0f60ebf275594e5a96e665e37a4c2d26b  access07
4ecc7bd3f05b96fd5e5d6e57e3f533a0505a38f837e606ef1a1c8af6bca5c1c1  access08
5b8019ada753c4c158222df604ed9e983208ec6d0cfc90d3ec2a3a93bb7d71c1  access09
e43b9c8da966a6274ef0cb102a950bec31292d42936953fda5f8f0724237c0de  access10
95c75757bd27b65ce7e6c2c9a9f0f1ea009593f1b61e748e5499aafb09af133e  access11
de725ea5166c9aad7700a356ff802ed9c316f9f3408120624d4d8efbe922551d  access12
ef8ed2f391c99fce592b310b55a46ea3295ba6b45eb42259045f87f0443314a8  access13
60c1373bda7efc3a79ae98e1b6b9c20a26f0d812a649435b1a9d5de36191c386  access14
ba0e22044061056527cb5a3813f875bcb2f9d2e577e276806a9a9c51eac72e38  access15
7d1d88e1667f1195c96a1c58087462efd5efecb5d150e34c6528e51d0fdd4ebf  access16
bff13b53d0e16eb508aa6629d55ae8570305ca4b9a5fc8700b67b71289f41b14  access17
5fe4e5a1d63263c286e0dbad552056c4184aa1f927ca606b99f0e3494900da7d  access18
5613550a37b7336eabcdfc441cd2121dd3d55b08b8beab945be2942cbb5d0dee  access23
683ff131da03776411020166fd079b82719ab06390ac9be6fdcadae88c03afd6  access24
381a0c122f82cc8cbd7a3f2962d37269d14f5e9dc5397409fb6fdf20dbf348d4  access26
c6b175bfbc57c7d91d9efc2a238f89f0f02b15ddc14137434490046050e84bda  access27
835526bd2ce24020895f137f16049cfdf73b2c2efb72e476fb903c74a61869a4  access28
66f7aa165a732b0b23be2199418746cb0abf0f5fc2d6c40c02f8bb91572d9b8c  access29
6fb2649b746cc92174b7fc399d065d70c1683e6ad5996110ab44d9ec53ff3614  access34
b9838b00794a0e461dd4fcf70571e9cecdb77f46a3e37a7503989dd25eac40ad  access37
ec93da9c4dfb1cdd432479654cb3fe4323aa26b3af9c7703800059e72cc633f6  access38
fc8bec72b6e091c7a85f983dd00d8908a6c7b43d88231aae32f82f424923350b  access39
39ae4a0627441df03cbdd64e980d946ad637d4fb3553cdd53a0149ca2f3657c4  access40
00d591c375776af87593dc7dea86cb2b2ab2809b9e027db78a896576bc52c215  access41
5a4eb628ae7e3a1d930574ae61f0858f441209b882e0f96fafbd33080800829e  access42
26a62cf812fc9f1f2e8fddeb4ef3d6cb5fbbb0248e90bb9b7ba0e97172c9e8c3  full01
c36e74ff10b6c7a9e7f5bde21088681c702c59e38fc535b5b6cfeaa70ae7f6b7  full02
5f6956ed2015b1c11cb74ccefcdea3d1400d43a4f9ddeb9874a2ff72d4c6d1ff  full19
3a1d6f13b8610326729189c9e439869ef4a93a99f016c02babd0f0353ac26a19  full31
2af2fa0834e16b8522240c78a122d31cbb9a0916858e75e7de426ff54d07706d  full32
a3193daf0dbe32dd8b02f1e5dfaddcee35a639d334e5791187b1f181f68c0c41  full33
3bd8fa14deaabc9194c4a3734d6198918036e2f5687e36062172d98e8086b0b3  full42
b13b83f74b5a1d7ab9af06e468904bd2231e1b64a0ad559c084e76ea02fa73f2  gate03
489fa72c39f1e9b2bc8488739e6a58b54bc60245515a81369349ebb06b83ce50  matrix01
5ca2ccd3485937541123f453fdbc11b074c519e3c752117abe510ff407e835a4  matrix20
40720c4aac83e6e4e9e7ddb055ec1dda43cd8aa14d8b811efca6b0cc5b005de8  matrix22
687875761e38424796fcac94778e17c44444fcbb3838747b5722a85b9ab9668b  matrix25
a6e010067a5cfb53bd1cb5ceadeb0044655b2693583b2389373996a6e9f43409  matrix30
dedc4f088388c8aed32536423cd5846795ef620409dbb4b40b93e15e273d3f0f  matrix35
b9c408157d5eeaedce81587b07a91215b092f8b19ef2dd5c158256318c28c4d3  matrix42
708a13d2d1f11845779157e028cd14514162b2ab32525d0bce4a7572a296bb9a  order01
53c68b8d1836150b61e47aef682af350666de9b155bca427232e008aa4a9c287  server02
6fdc1af4e6329d302ff6ca7c1aa9f42d8dd299111522d5d84640534355b6e4b0  server36
4ff501c29b929dab4b17c2ef17a2c5ba217adbfeccec377f5ac501593a0171ee  ui01
```
