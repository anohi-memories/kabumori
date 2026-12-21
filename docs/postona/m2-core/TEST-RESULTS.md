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
