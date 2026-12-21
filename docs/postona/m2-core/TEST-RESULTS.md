# 隔離PG17 前提適用の結果

実行対象は新規使い捨てPG17、Unix socketのみ、TCP無効。受入済み `tools/postona-pg17/run.sh` を使用し `--cleanup` を付けた。前提SQLはコピーや改変せず `\i` で参照。

- RESULT.json: `/Users/yuya/Developer/postona-pg17-runs/run-i1od3oz_/RESULT.json`
- SQL log: `/Users/yuya/Developer/postona-pg17-runs/run-i1od3oz_/logs/up-001.log`
- staging: `/Users/yuya/Developer/postona-pg17-runs/m2-core-prereq-probe-xD1U6PzM/up/001_existing_fixture.sql`

| 段階 | 結果 |
| --- | --- |
| init | PASS |
| bootstrap | PASS |
| baseline | PASS |
| up | FAIL（既存前提SQLの12行目） |
| audit / functional / down / diff | 未実行 |
| stop / destroy | PASS |

エラー原文: `ERROR:  schema "auth" already exists`。

新規クラスタ停止、データとsocketの破棄はRESULT.jsonで確認。原本と既存worktreeのファイルに変更なし。v2の正常系、拒否系、既存予約の回帰、ACL、up→down差分0は未検証。本番、SNS、OAuth、有料APIへの接続なし。

## 再開後の検証（すべて新規使い捨てPG17）

全RESULT.jsonは `~/Developer/postona-pg17-runs/<run>/RESULT.json`。次の表のPASSは実行した範囲に限る。独立ACLの完全合格と同義ではない。

| Run | 内容 | 結果 |
| --- | --- | --- |
| run-9bfcvenw / run-lp5rcj7k | H3によるW-IR12と元install_all比較（読取確認） | catalog `e5f26a238af3f941f1d5dc6e0466aeaa` 一致 |
| run-8g9y2vi1 | M2a部分DDL・簡易ACL・up/down | PASS、差分0 |
| run-prd1bxa7 | G5表・設定追加後の部分DDL | PASS、差分0 |
| run-8hot9jv7 | 停止・設定 | PASS、差分0 |
| run-pcxfk2gr | G3途中のDDL・停止設定 | PASS、差分0 |
| run-byjpjiyg | 同意・再同意・原子的設定拒否 | PASS、差分0 |
| run-fa2vrwm8 | 合成Xの単一slot保存・重複・in-progress retry拒否 | PASS、差分0 |
| run-ue1s1cha | H3独立ACL、旧membership | FAIL、contract_complete=false |
| run-cq86u4tw | membership修正後、部分機能3ファイル | PASS、差分0 |
| run-hvdzre35 | H3独立ACL、再評価 | FAIL、contract_complete=false。所有者4つのADMIN-only一致、残り17エラー（未完成RPC/期待表未定helper）。 |
| run-jwyqog_b | 既存X behavior/cancel/read、Threads behavior | 四つのPASS印確認。Threads cancelとX cancelが同名t43 fixtureを使うためtests段でFAIL |
| run-mgv4s240 | 新規別クラスタのThreads behavior/cancel | tests PASS。diff FAILは試験が作るt40/t43 schemaが残るため。v2 down成功。 |

H3の旧起動scriptに `ModuleNotFoundError: No module named 'world'` があった。最初の部分検証は同じrun.pyを最小環境で実行。H3 `16c8b9a3` の修正版run.shで以後の試験を実施。既存のSQL・ハーネスを編集していない。全ての自身の初期化済みクラスタはRESULT.cleanupで停止、data/socket破棄確認済み。

### 未検証

05、quota、開始/完了/掃除の稼働、全ACL契約、全機能、隔離した並行試験、全mutation、M2e、全手動候補回帰（TCP必須の既存HTTP試験を含む）。git diff --checkはH2差分で成功。
