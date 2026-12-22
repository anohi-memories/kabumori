# POSTONA M2g v2.7 実装検証

- TASK: `postona-h4-m2g-x-refresh-implementation-20261222-03`
- 指示: Issue #331 comment 7954163968
- M2g起点: `3478a58637464b3171648987076be28382b55b9a`
- 承認済みM2f取込: `ba7ebfb5114ff16d7b709723a5594fe4315738fa`、ローカルmerge `1e1f017a37421e11d17241d56c68f543832550d6`
- 設計v2.7 SHA256: `8566e08e6bb232ef8a3ed7e7281ec3e35152b913d2535c2d88ba192814633603`
- §13.10.8を優先。候補SQL、独立したTSポートと偽通信試験のみ。M3の公開・結線・rollout更新は対象外。

## 最終結果

| 世界・試験 | 結果 | RESULT |
| --- | --- | --- |
| W-IR12 機能6本、ACL前後、up/down | PASS、差分0 | [run-uut_dypt](results/run-uut_dypt/RESULT.json) |
| W-IR12 X behavior | PASS、差分0 | [run-y4l_97n5](results/run-y4l_97n5/RESULT.json) |
| W-IR12 X cancel | PASS、差分0 | [run-f5lg73rt](results/run-f5lg73rt/RESULT.json) |
| W-IR12 X read | PASS、差分0 | [run-nuqt9ahp](results/run-nuqt9ahp/RESULT.json) |
| W-IR12 X live rows | PASS、差分0 | [run-2a6pbwei](results/run-2a6pbwei/RESULT.json) |
| W-IR12 Threads behavior | PASS、差分0 | [run-qwo6ou1o](results/run-qwo6ou1o/RESULT.json) |
| W-IR12 Threads cancel | PASS、差分0 | [run-3yxomo2q](results/run-3yxomo2q/RESULT.json) |
| W-IR12 Threads live rows | PASS、差分0 | [run-qx3y5i8m](results/run-qx3y5i8m/RESULT.json) |
| W-G4 M2f機能・237 PASS通知 | PASS、差分0 | [run-koidrub0](results/run-koidrub0/RESULT.json) |
| W-G4R 新規機能・79 PASS通知 | PASS、差分0 | [run-aohr7oya](results/run-aohr7oya/RESULT.json) |
| Deno 型検査＋偽通信11件 | PASS、0 FAIL | [Deno](results/deno/RESULT.json) |

W-G4Rは全4経路×4判定（すぐ投稿の新規・再開両方を含む）、busy/refresh時の枠・台帳・監査の副作用0、期限と接続の世代、STOPの欠損・別SNS、runner限定権限、本人の依頼、429/401、操作ID再利用、接続epoch変更、sweep後遅延commit、STOP・publish OFF後のcommit、同意とAI設定の不変、AI・すぐ投稿・手動予約の更新資格利用を確認した。G4の既存の健康状態mirrorがエラーを設定したuncertainでは、資格の既存拒否コードはACCOUNT_NOT_CONNECTEDで、資格値はNULLだった。

W-G4とW-G4Rにおいて既存のX更新経路7関数（begin/commitの旧経路とv2、release、authority、stale lease resolver）の同一定義ハッシュをup前後で確認した。候補外の既存ファイルは、承認済みM2f取込で入ったもの以外は変更していない。

## 検証世界と再実行

PG17のTCP無効・独立Unix socket、実サービスから独立した合成Auth/Vaultを使用。W-G4は承認済みM2f manifestの合成fixtureであり、世代7が現接続の更新を表すよう合成表に `last_refreshed_at DEFAULT now()` を追加している。従来のM2f試験SQLは変更していない。W-G4Rではこの代替表とrolloutの代替を外し、実migration 20260925140000、20260925150000、20260926032054を無修正で適用。Phase Iの前提となるB/E/F/G/Hも無修正で導入。W-G4が持たない旧Phase Dの入口と実Supabase Auth/Vaultは試験対象外。入力SHA256は [INPUT-SHA256.txt](INPUT-SHA256.txt) に記録した。

ここに保存した `run.py`、`functional.sql`、`run-ir12.py`、`launch-ir12.py` は実行時のスクリプト。環境の絶対パスを参照するため別環境では専用worktreeと専用scratchのパスを指定し直す。H3のPG17 harnessは固定commit `8ce89d3a25fc5b0705ebfa7ca898cdd9db497036` のGit archiveで取得。W-IR12 manifestとH3 ACL oracleは読み取り専用の `dbd640596706e24106790ef45d0dfb6549cac59f` 時点のものを使った。ACLの追加はM2gのgate用にH4が別ファイルとして作った `expected-ir12.json` の1関数分で、既存H3期待値・試験は編集していない。回帰wrapperは既存H2実行済みwrapperのSQLパスをH4専用worktreeへ向けたもの（`regressions/`）。

- W-G4R: `python3 /private/tmp/h4-m2g-real/run.py W-G4R`
- W-G4: `python3 /private/tmp/h4-m2g-real/run.py W-G4`
- W-IR12: `python3 /private/tmp/h4-m2g-real/launch-ir12.py`
- Deno: `deno test --no-config --cached-only --no-lock --node-modules-dir=none supabase/functions/_shared/postona_reservations/x_refresh_runner_test.ts`

## 履歴・制約

[RUN-INDEX.json](RUN-INDEX.json) に今回のPG17全25 RESULT（途中失敗も含む）を記録した。すべてのクラスタは停止しdata/socketを削除済み。

- run-l176vqtp: down07の前提MD5を候補SQL変更に対応させる前の失敗（修正後PASS）。
- run-r04gfxz3: 先行機能試験の合成seedがcommitされて旧downのlive rows防御が機能したため失敗。試験を外側Txとsavepointに直して再実行。
- run-o506jlc6: blocked時に元のsaveがACCOUNT_NOT_CONNECTEDを返す契約を誤ってokと期待。実ソースの既存契約を照合した。
- run-zwovuxgu: PG固有の管理ロールの既定アクセスを製品ロールの直接付与と混同したACL試験。製品ロールの実効権限と全直接ACLを別々に検査した。
- run-4kpo7xjp: 既存health mirrorのCONNECTION_ERRORによる元の資格拒否をREAUTH_REQUIREDと誤って期待。ACCOUNT_NOT_CONNECTEDと資格NULLを確認する試験に直した。

NOT_RUN: 製品SQLの全並行順序・deadlock計測・変異N26〜N34は指示どおりH3の独立検証に残す。Phase Dの旧claim入口の実通信、本物のOAuth/Vault/SNS、Edge公開、worker/UI結線、rollout変更、実際の有効期限検証は未実施。設計の90分は仮定でM3確認事項。M2g範囲で新しい設計権限・順序の不一致は発見していないが、並行試験の合格は主張しない。

PRODUCTION_NO_GO。ローカルの候補コミットのみ。push、PR、main、デプロイ、本番・共有DB、外部API、Issue本文変更なし。

保存ログは行末の表示用空白のみ正規化した。RESULT.jsonと差分の内容は取得時のまま。
