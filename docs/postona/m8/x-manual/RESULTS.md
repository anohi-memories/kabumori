# M8 手動Xの資格取得（H1、設計83・84）

task_id: postona-h1-x-manual-credential-20261227-21
recommended_model: Codex Sol（極高）
return_to: くろちゃん（POSTONA設計責任者・Claude Code） / C1
B PASS / C CHANGES_REQUIRED / production NO_GO

## 判定

SQL 20は即時用と予約用を分離した。01〜18と20を使用。19は対象外。
アカウント指定は、DBが送信権から解決した投稿先を絞り込むだけにした。
資格の読み取りは08を経由し、送信直前の世代検査を維持する。
両入口のリリース定数はfalse。外部アクセス・実送信0。

**旧版へ戻す前に20を先に外す。** 旧版を経由した場合は、IDが空の行を調べ、
再導入前に待機中のX予約をすべて取り消すか、元のX利用者IDと1件ずつ照合する。
この手順をup/down両方の先頭にも記載した。

## 最終のローカル試験

PG17.11、Unixソケット、合成データ、固定応答の偽X。アプリの両HTTPハンドラーを
直接呼び、検証済み主体と送信先を試験用に注入した。DB接続はローカルのpgドライバ。
本物のログイン・プロバイダーへの接続は行っていない。

- 即時・予約の記録まで到達。再実行、同じ要求番号の競合、応答喪失で重複0。
- 別人、別ログイン、失効、別の作業場所、AI、終了行、無効・再発行・期限切れの送信権、
  利用停止、設定オフ、世代変更、期限切れを拒否。応答に合成資格・本文・内部IDの反射0。
- すぐ投稿と予約のロールは相互実行不可。ACLは試験前後で照合。依存する読取・事前検査を
  個別に変えると導入を拒否。01〜18と20のdown後、V2とG3の基準との差分はいずれも0バイト。
- AI・即時・予約の5枠目の競合後も合計5件。資格を返せず送信0でも即時+1、予約+1。
  07の現行動作を維持。期限90秒の場合、準備確認だけで更新依頼1、予約0、消費0。
  再度の開始でも依頼行は1件。合成期限を回復後に再操作で送信成功。
- 通常の完了処理は別IDを拒否。旧版・epoch 005・T13では2経路の資格が出ず偽X送信0。
  復元すると再度取得可能。epoch 005は完了関数本体が同一なので、対応するepoch解決関数も差し替えた。
- 設計84の観測枠。旧版中に合成IDをNULL、次に別IDとするDB状態を作り、epochを据え置いた。
  対策版へ戻した直後は投稿無効。再許可後は期限内の旧即時送信権で資格を取得できた。
  即時は資格読取のみ。期限切れでは拒否。変更前から待っていた予約は変更後のIDの行で模擬送信・記録。
  実際の旧OAuth往復やトークン交換は実行していない。
- 両HTTP入口のDeno型検査と新しいprobeの型検査に合格。オフラインのDeno回帰は
  即時・予約179、AI・承認244、関連API・共通アカウント414、合計837件合格。
  生ログは同じ原本ルートのlogs/stable-x-service.log、stable-ai.log、related3-edges.log。
- 現行W-FULL上で既存の機能SQLを無改変で20の前後に実行。01は両方合格。
  02・03は ACCOUNT_NOT_CONNECTED、04〜06は social_accounts_meta_publish_disabled で両方失敗。
  旧W-IR12の固定版はThreads 007のSHA256不一致で停止。固定値を緩めず、旧試験全体の合格は保留。
  RESULTの最上位の状態は隔離試験台の成否。functionalとfailure_fingerprintsが導入前後で等しいことを
  要求するので、試験台PASSでも既存SQL5件はFAIL。旧環境の並行・変異一式は未実行。
- NOT_RUNは実X、実OAuth、有料API、共有DB・本番、公開、無関係なアプリ・端末試験。
  運用制約または範囲外。アプリへ返す既存の公開結果IDはAPI契約どおり。
  漏えい検査は合成の応答・固定エラーとコード経路が対象で、本番ログは未確認。

## 証跡

原本ルートは ~/Developer/postona-pg17-runs/h1-x-manual-credential-20261227-21/ 。
各行はこの下の相対パス。PGデータとソケットの回収は全件確認済み。
試験中の型検査停止（send4の変数重複、send14〜16の試験台生成時の構文）ではPGは開始せずRESULTなし。
試験台は既存のM4ローカル試験台を継承。使い捨てUnixソケット専用で、
キャッシュ済みDeno、H1_LOCAL_PGに既存の合成試験用node_modulesを指定し、通信遮断下で
python3 -B -I verify.py --scratch に上記原本ルート内の新しい専用ディレクトリを渡す。

| RESULT.json | 状態 | SHA256 | 補足 |
|---|---|---|---|
| `base/runs/run-na9sp7lc/RESULT.json` | FAIL | `4ede75c82dc616591272e5aff2a5d4d2cce4d5ed496b83577ddab1581c238fb5` | 権限の期待値に既存17のトリガーが欠けていた。全表へ補足。 |
| `world/runs/run-nyqyku32/RESULT.json` | PASS | `5d60c477bec3e0aa53e395d5302c0a4c85fcb473b9ce8259f2e760584b630f23` | 接続版の確認のみ、20導入前。 |
| `first/runs/run-u_uclnv6/RESULT.json` | PASS | `0da72c5cca9e97b465c11574f5be3f2e9d34c4c2150739300562c59587b42d29` | 初回の権限・往復のみ。投稿経路は後続。 |
| `send1/runs/run-1v39zprn/RESULT.json` | FAIL | `f655197d86750eb4a643f370a99967f331abc1177520dbe3702615873e0b24e2` | 模擬リクエストでストア接続に失敗。 |
| `send2/runs/run-y2ufod24/RESULT.json` | FAIL | `dbf4f4d7dbea389661299a9b3d91b0279b25a36530b7549410a571e5cc823918` | ドライバ初期化。試験用の環境参照許可を確認。 |
| `send3/runs/run-fbtx2lsl/RESULT.json` | FAIL | `aa653f07396656b3c0cc54452c9082dfa1cc622e4e675f7d2dd346ac5ebf1b5e` | 合成予約SQLのパラメーター型が曖昧。型を明示。 |
| `send5/runs/run-2ij2yfku/RESULT.json` | FAIL | `98527d9fc0375e2bffe7adde3ae8286da357ffdd659573a22055ce1ca3c1a4c2` | PG例外を試験アダプターのSQLSTATEへ変換する処理を修正。 |
| `send6/runs/run-rm0m9ewc/RESULT.json` | FAIL | `ed8029eeb3ba84da528b224600172301163de3fbfb8ad2f0567c0f93f6dead0c` | 更新世代と再接続の世代を分けて検査するよう修正。 |
| `send7/runs/run-btq0vt91/RESULT.json` | FAIL | `c049f642c4760766d8058871b44d4392419c9b1e2f9647a692bc341e1552fe80` | 世代変更済みの対象を復元判定に使っていた。順番を修正。 |
| `send8/runs/run-0yu5623o/RESULT.json` | FAIL | `fd64913f74c2b5baee703b041b263843f2fae4f06b37ca3ed69e06b03f5bd949` | epoch 005の完了関数本体が同一。世代解決関数も同時に差し替え。 |
| `send9/runs/run-eeyc471u/RESULT.json` | FAIL | `1097feb7668c1450efd47b634fa328971ae10f49960766cf4899afc6d301a693` | 試験後の合成行の対象集合が未定義。対象を明示。 |
| `send10/runs/run-rlr07ikl/RESULT.json` | FAIL | `57067c3e395f5e6505d28f50ebcb6cdb01aebf885e7b60342f8c8166f2f4a119` | 未確認証跡があるため10 downが拒否。試験用保持期限後に既存の消去関数を使用。 |
| `send11/runs/run-ydoc4enk/RESULT.json` | FAIL | `6efe9aae26ddd158fed6347e0a3721986c5b32884906b9159f798461be7ad5f4` | 利用停止解除だけでは投稿可に戻らない。利用終了を最後に分離。 |
| `send12/runs/run-g8i_1dr8/RESULT.json` | FAIL | `5e08a6aba338b7600828c418ad0207e9bfbd8edab9760934b6cfaee5c591c2a5` | 既存の未確認投稿行との競合。旧版の待ち行列用に合成人物を分離。 |
| `send13/runs/run-evrxwnkr/RESULT.json` | PASS | `6aa1cf1746870877997d87020569f1254ea98e4e9ddd6f744a433f672a6c7d24` | 旧版と待機行の観測、全往復の初回成功。 |
| `send17/runs/run-hccz7uph/RESULT.json` | FAIL | `37ec34fc230ebe685d6f5ec5087cae1f9af80dc842f5641fbbba765225a7bad1` | 導入後に再導入ガードを試していた。導入前の別トランザクションに移動。 |
| `send18/runs/run-76uh9b3f/RESULT.json` | FAIL | `e5a729e68cf271e91a7fcfdc98d83a1e0800ce49fdcf206c79a7410695b38996` | AI行を模擬管理者で更新して既存保護が拒否。合成のAI所有者で試験。 |
| `send19/runs/run-ylwbub42/RESULT.json` | FAIL | `72b192130c1db4ecc2af4488560acf8747324ee9bd41856bc4f6e5e1cb31d409` | 未解決のAI送信権に対する既存削除ガードが拒否。試験の終端遷移を追加。 |
| `send20/runs/run-otodvkaf/RESULT.json` | PASS | `1de324635a89392452e3eb0c181355d97bb00a418fb20cd52f1d5490bfac5dbb` | 即時・予約・AIの分離と終了処理。 |
| `ir12-contract/runs/run-64tvyivo/RESULT.json` | FAIL | `e8ccdced4846fb9e99da2674c3d4c34a59801f920ad49636b8909dbb50fae5c5` | W-IR12 がThreads 007の既存SHA256不一致で構築前に停止。 |
| `send22/runs/run-o87_qikn/RESULT.json` | PASS | `5564f687717da4fa185dc5f05794d3a3318309a8012a1829c235404e1b512c0e` | アカウント照合と予約世代の変異試験を追加。 |
| `full01/runs/run-ogg0h5sl/RESULT.json` | FAIL | `9c338b53b04e9a4148275631106b8060d6e0db84d1e024f367da6526d52ed0be` | 現行のW-FULLにおける旧SQL試験02の前提不一致。 |
| `compare1/runs/run-g1ezwgpn/RESULT.json` | PASS | `69b87945943db812644afb26e593af7cc49085fba688eb79a6496a276c46c952` | 旧機能SQL 6本の20前後の成否を比較。各側で5件失敗。 |
| `guarded/runs/run-3d4mveon/RESULT.json` | PASS | `e879248726dd175f4c7b2e8fe2ad67d437e96b16bb677f046400805f0929d596` | 旧版3組の両入口で外向き模擬送信0。旧機能SQLは別集計。 |
| `pinned1/runs/run-m81qroxx/RESULT.json` | PASS | `d7bbd221b63cc0d66870c7d59d6c68444c57dbc65d84cf340f45953ea899109e` | 最終。89チェック・観測、ACL、2依存変異、往復。旧機能SQLは別集計。 |
