# H1 第34件　統合候補8での退会確認

基点 `79909a5dec44fd56c09cd249bb124fc2eab79188`。試験の期待だけを先に `91a819e8da01efc41d286dfa1cd633b2ed652da8` で変更した。合成データのPG17で実行し、導入・本番の判断は含めない。

## 既存試験との対応

`common_account_core_fence_run.sh` のE2E区分はAIのSQLが入らないため、この区分を**全部のSQLを入れたDBでの同じ試験に置き換えた**。スクリプトは変更していない。別のfixtureで共通の書込防止を用意し、本人確認の保護とAI 01〜24を含めた。E2Eの原本は `supabase/tests/common_account_phase4_e2e_test.ts`。開始前後のSHA256は一致した。

- 150・223行は、Threadsの未確認投稿が0件であることを `threadsPostsUnconfirmed: 0` として成功応答に追加した。完全一致の比較を維持。
- 151行は、設計103案3の共通退会専用 `rpc:withdraw_owned_kabumori` に変更した。全段階の出現・順序の検査を維持。

| 項目 | 判定 | 観測 |
|---|---|---|
| A1 | PASS | 上記3行だけ。試験以外のコード差分0。 |
| A2 | PASS | 4/4。解除前の拒否、退会完了、退会中の書込拒否、接続先の拒否から同じ操作で再開。退会対象3人のログイン・プロフィール・有効監視銘柄・所有オブジェクトは各0、完了記録は各1。 |
| A3 | 該当なし | 従来の比較の後にある行も合格。追加修正0。 |
| A4 | PASS（負の対照） | 24のみ撤去。第1試験は拒否、退会対象3人は未完了。ログインとプロフィール各1、監視銘柄と保存物を用意した人は1件と2件が残った。別人の7表は件数・内容とも差分0。24だけ戻して3人とも元の操作で完了。別人の差分は再開後も0。 |
| B1 | PASS | 第32件の26/26。旧担当の消去を拒否、連携2→2。期限後の待機、競合、取りやめを含む。 |
| B2 | PASS | Threads予約の合成行に試験用の担当印を記録。外部の認証情報や送信を使わず、SQL23の `issued_for_lease` が非NULLの1行を確認。退会後は行IDまたは本人に一致する予約0、残存照合0、対照者不変。 |
| B3 | PASS | 23を取り外した状態と再導入後の各1人で、24の3関数を通して中断・再開・共通退会完了。23の列以外の列構成は一致。24自身の撤去・再導入の定義比較も差分0バイト。 |
| C | 記録 | 実行用の [integrated04.py](integrated04.py) と [RESULT-34.json](RESULT-34.json) に試行一覧と原本のSHA256を収録。 |

## 試行の内訳

原本は `~/Developer/postona-pg17-runs/h1-deletion-lease-check-20261229-34/` 配下。4回ともPG停止・使い捨てデータとUnixソケットの破棄を確認。タイムアウト0。

| RESULT.json | 総合 | 内容 |
|---|---|---|
| `full01/runs/run-h4adaxdo/RESULT.json` | FAIL | E2Eは4件合格。後処理で試験用ロールが存在せず失敗。準備側にも同じ基盤のロール作成を追加。 |
| `full02/runs/run-ak1wfh0s/RESULT.json` | PASS | 4件合格。後処理を含め合格。 |
| `missing01/runs/run-jx8g1egj/RESULT.json` | PASS | 24の撤去後は既存試験が1合格・3失敗（想定どおり）。再導入後は同じ3人の再試行が全て合格。 |
| `matrix01/runs/run-v5sldr8u/RESULT.json` | PASS | 26件＋追加3件合格。 |

## 再実行

専用作業場所のルートから、原本置き場直下に自分専用の新規フォルダを用意する。JST 00:10〜23:49だけ開始し、各回で停止・破棄を確認してから次へ進む。起動名は毎回未使用のものを選ぶ。試験用の24取り外しはPGの中だけで行う。既存の保持記録に関わるSQL全体の巻き戻しは対象外。

~~~sh
runs="$HOME/Developer/postona-pg17-runs"
work=$(mktemp -d "$runs/h1-34-XXXXXXXX")
cp docs/postona/m10/deletion-check/integrated04.py "$work/"
for mode in full without24 matrix; do
  docs/postona/m9/manual-quota/offline.sh python3 -I -B "$work/integrated04.py" "check-$mode" "$work" "$mode" || break
done
~~~

full02 と missing01 は integrated03.py。収録版はその退会E2Eと再開手順を維持し、matrix にBの3件を追加した版。全試行で投稿0。ストレージとAuthは合成の代役。既存試験は本来の削除関数とローカルDBを通した。

TCPを必要とするappは対象外。第33件で受入済みのサーバー試験1,007件は今回の指示で再実行対象外。製品コード差分0。
