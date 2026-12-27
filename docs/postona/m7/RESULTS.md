# M7 台帳回復と予算チェックの隔離試験

- task_id: postona-h2-generation-ledger-20261224-16
- 設計60 v1.0。資金額・本番運用は未決定。
- 証跡ディレクトリ: ~/Developer/postona-pg17-runs/h2-m7-generation-ledger-20261224-16/

| 証跡 | 判定 | SHA256 |
|---|---|---|
| run-04k177v_/RESULT.json | PASS 71/71。16 down差分0 | 171b05ddbbd0f202137fae7e2bb0ae2757572324aaa76b6a0a1e513c33361b1a |
| run-c74rh3lh/RESULT.json | PASS 18/18。予算拒否時に模擬通信0、down差分0 | cc494d62415ebcf6e03fe90ab80efa0b58ef075194f0b4d1d8f8ce771825105d |
| run-m8qa9iy2/RESULT.json | PASS 既存14のSQL 111/111、実SQL＋通信モック13/13、16 down差分0 | c38c96d1aac072148c40b9074a557e892bdbd97850b098c6ef7b74fb299f7ee6 |
| run-y140ob_m/RESULT.json | PASS 独立回帰23/23。実回復で合成holdを確定後、01〜16 down、V2・G3差分0 | cf85f27ff3e035c01c1efe25e8256e4931b8bdaa42a29b238e31e277407d1c4e |
| run-g3jl8_p0/RESULT.json | FAIL 試験用のbucketロック取得をdaily権限で拒否。fixture操作を管理接続へ修正 | 35d2e9af8eb12ee34502c13824e62681ef49ec3533548c03b78c8b7c52f1314e |
| run-x6ham3h7/RESULT.json | FAIL 既存fixtureの集計に全体bucketが追加されたため、本人bucketに絞り修正 | 77918de39b56a883935542df4fcb0a826eb3b1bdae853ccc6dde1f50a47b68c4 |
| ../run-c4htu3kl/RESULT.json | 独立23件成功後、耐障害試験が残した合成holdをdownが意図どおり拒否 | 317dda3fa11a14944d51850b30c8c03f9716443fad23e7a80586426479e5fed4 |
| unit-final.log | 216 PASS、H4 runtime fixture 1 FAIL | a1d8e3d4e85bd41f9070a7df5c3513bfa4c99bfd9ef154370066daeeab233640 |
| isolation-before.log | 17 PASS / 8 FAIL | fe37524f7e8fec04507140b072fc3d99a55f69a0e7c5abd4155329879654a01a |
| isolation-after.log | 17 PASS / 同一8 FAIL | e5b7750fc8b6e60701ead25699aa1ff20f2b888bed1fbdd0d561b3ed7b4e071d |

- proofハーネス初回のrun-4_ellrz8は初期引数不足でRESULT生成・PG起動前に停止した。起動済み全runはTCPなし、stop/data_removed/socket_removed=true。
- H4引継ぎ: runtime_test.ts の「authenticated generation, send, X refresh and maintenance use only their assigned login」のfixtureで、generation_ledger_recover_v2をdaily接続から呼んだ際に {code:"ok", released:0, unknown:0} を返す。現状は空行を返すため、想定どおりmaintenanceで失敗を1件計上する。現runtime.tsはcreateDbSession(...).maintenanceを構築済み。
- H1引継ぎ: docs/postona/m4/local-rig/server.ts の単一の h1.rig ポリシーを、設計60の2件に更新。各行に自動専用feature/roleと日次・3つの正の上限、片方だけper_user=trueを設定する。候補16を試験台の適用順に追加する。試験台の編集・実行は今回対象外。
- 共通AIへの追加はcatalog key postona:autopilot_generationのみ。隔離allowlistの既存差異は増えることなく、承認作業はH4に残る。
- 試験中のみ合成予算値を使用。本番、実API、公開操作は未実施。
