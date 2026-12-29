# H1 第32件　削除担当の交代

判定は部分確認、導入保留。設計103の案3を先に記録した。第30件の EXPECTED.md は変更なし。合成データだけを使い、PG17を1組ずつUnixソケットで起動。全14回で停止と試験用データ・ソケットの片付けを確認した。

| 項目 | 結果 | 根拠 |
|---|---|---|
| C1 | PASS | B1〜B7。単独4点と共通4点の中断・再開、拒否3種、競合、残存行、別人を照合。B3は旧処理を拒否し、連携2件を維持。旧担当の更新・記録・終了も失敗し後任が完了。 |
| C2 | PASS | Threads・AI・共通内のかぶモリで交代前・処理中・処理後を検証。親子と親のみを含む6経路で交代は先行処理の確定を待ち、後任が取得。操作ロック待ち後の期限切れと、作業場所の待機中に期限を越えた場合も変化0。 |
| C3 | PASS | 取りやめ後の旧要求で利用権・プロフィール・監視銘柄の差分0。 |
| C4 | PARTIAL | かぶモリ単独、lifecycle、deletion_completion、service_deletion、service_start_intent は合格。core_fence は既存SQLの7区分合格。旧E2Eは1/4合格、2件で SERVICE_CLEANUP_INCOMPLETE、1件で500対200。変更前・SQL24なしでも失敗。原因未確定。appはTCPが必要で未実行。 |
| C5 | PASS | service_role で両旧1引数版の呼出し拒否を確認。単独終了の権限は維持。 |
| C6 | PARTIAL | 導入・撤去・再導入の定義と権限差分は各0バイト。Denoの指定4組のうち596件と通知9件の実行コマンド未特定。 |
| C7 | PASS（判定部） | 操作番号・担当・状態・時計・親の対応の確認を1つずつ除いた8通りを検出。比較は一時関数で判定だけを実行してロールバック。実入口は全て拒否、行の差0。消去関数全体の変異試験は未実施。 |

## 導入候補

試験では既存の統合順を使用。Threads予約007は下記SHA、Xの014・015・017・018を含めた既存の前提を通し、AI 01〜22（19直後に本人確認のガード）から24へ。23は未使用。順番表は未編集。SQL 24、RPCの定義反映、対応サーバーの順で一緒に切り替える。旧形への再試行はない。戻す場合は処理を止め、SQLとサーバーを同じ世代にそろえる。実環境への適用は未承認。

007 SHA256 `bcbfe29027537dcc718de008e99c5b2dfe881ea255143d94714548f482d290ca`。表87、列742。詳しい集計は [RESULT-32.json](RESULT-32.json)。

## サーバー試験

最終 deno09 はオフライン、ローカルキャッシュだけで型検査込み。account-delete 171、共有social 224、モバイル削除30。Threadsの12件はsocialの内数。初期値170・219からの増分は1・5。比較対象の固定HEADや他枠の試験は変更していない。追加で確認したbrandは型エラー6件、型検査を外した参考実行で241件合格・1件失敗。重複判定用の固定日付が実行日から30日を超えている影響が疑われる。正式な596件の範囲との一致は未確認。

途中経過は RESULT-32.json の deno を参照（counts は合格数・失敗数）。初回mobileで1件失敗、再試行では合格。初期の担当印のないモック、作業ツリーの読取りや環境変数が必要な静的試験の実行条件を修正。最終回は下記の条件。実HTTP配信、実Auth・外部保存・SNS・有料API、手動投稿の別監査は対象外。

### 変更した試験と理由（変更後の行）

- threads_provider_cleanup_test.ts 11–15,43,112,150,158,161,170以降と m7_service_end_test.ts 160–162,171–172,181。照会は本人のみ、消去は担当印も必須。親の引数と拒否時の書込0も確認。
- http_test.ts 49,156–160,257以降。共通専用の送信内容と単独呼出しを区別。
- lifecycle_logic_test.ts 159,178–179,250,689、postona_end_test.ts 76、provider_cleanup_flow_test.ts 41、wiring_test.ts 57,92。順序・例外・呼ばれない条件の対象を共通専用関数へ変更。単独終了の契約は維持。

## 再現条件

リポジトリ直下で、専用の新しい試行名を使う。PGはJST 00:10〜23:49に開始、同時実行なし。foundation.py は7区分だけの再実行。旧E2Eの失敗は判定に残る。Denoの個別実行はネットワークを閉じ、キャッシュとソースだけで実施。

~~~sh
r="$HOME/Developer/postona-pg17-runs/h1-deletion-lease-20261228-32"
docs/postona/m9/manual-quota/offline.sh python3 -B -I docs/postona/m10/deletion-lease/run.py rerun32 "$r"
docs/postona/m9/manual-quota/offline.sh python3 -B -I docs/postona/m10/deletion-lease/foundation.py rerunFence32 "$r" core_fence
for p in supabase/functions/account-delete supabase/functions/_shared/social/threads_provider_cleanup_test.ts supabase/functions/social-mobile-account-delete supabase/functions/_shared/social; do
  docs/postona/m9/manual-quota/offline.sh deno test --cached-only --no-config --no-lock --node-modules-dir=none --allow-read="$PWD" --deny-read="$PWD/.git" --allow-env=TZ,NO_COLOR --deny-net --no-prompt "$p"
done
~~~

## 全RESULT.json

原本の専用ディレクトリからの相対パス。集計には失敗した回の識別子と再試行を含む。

| 原本 | 状態 | 内容 |
|---|---|---|
| `foundation01/runs/run-x0mslzjx/RESULT.json` | FAIL | legacy runner: deno absent from restricted PATH. Four other suites passed. |
| `foundation02/runs/run-uwz9o502/RESULT.json` | FAIL | offline core fence E2E: 1 pass, 3 failures including HTTP 500 vs 200, before new server code. Cause unresolved. |
| `foundation03/runs/run-zmvzwss7/RESULT.json` | PASS | 7 unchanged core fence sections only. E2E and app excluded. |
| `lease01/runs/run-x22rmrql/RESULT.json` | FAIL | snapshot included lease renewal. Invalid direct entitlement fixture for parent-only test. |
| `lease02/runs/run-39ndsypz/RESULT.json` | FAIL | parent-only seed still invalid. Use the real standalone service completion. |
| `lease03/runs/run-s6uh01tz/RESULT.json` | FAIL | ACL probe delimiter syntax in test SQL. |
| `lease04/runs/run-stkmkz_q/RESULT.json` | PASS | 23 cases. Corrected synthetic seed and ACL probe. |
| `lease05/runs/run-vybwp9mk/RESULT.json` | FAIL | expiry-wait timed out. Lock observer lacked visibility. Single rerun lease11 passed. |
| `lease06/runs/run-hh4sxssk/RESULT.json` | FAIL | earlier_parent omission masked by another owner check in the fixture. |
| `lease07/runs/run-i2lwvi9l/RESULT.json` | FAIL | parent_pair wrong subject in control snapshot. Corrected the comparison. |
| `lease08/runs/run-bxjzi37t/RESULT.json` | PASS | 26 cases passed. |
| `lease09/runs/run-or33ty9_/RESULT.json` | FAIL | 4 in_progress results. Contender began before expiry. No successful takeover then. |
| `lease10/runs/run-j47ydvwa/RESULT.json` | PASS | Final 26 cases. Start successor after expiry while first transaction still holds the lock. |
| `lease11/runs/run-bdaoz8dn/RESULT.json` | PASS | Isolated expiry-wait rerun passed. No evidence of resource overload. |
