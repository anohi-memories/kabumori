# M6 仕上げ 試験記録

task_id: postona-h2-m6-finish-20261223-14

原本: ~/Developer/postona-pg17-runs/h2-m6-finish-20261223-14/

| 原本 | 結果 | SHA256 |
|---|---|---|
| run-k8jvee0l/RESULT.json | PASS | `8399362490a523675abd1ffd164c9d7e86b871452405766f88e79affea3c6685` |
| run-k8jvee0l/logs/integration.log | 19/19 PASS | `bfac77366f1f805a64294f732be3a42a038f6e2bd1fd43d8fea4ed184f3687d1` |
| run-k8jvee0l/baseline.diff | 0 bytes | `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855` |
| run-k8jvee0l/before-fingerprints.json | 8置換前 / G4不変 | `c35207824e27de2908593963bf9b437d719aa442f072bb5c3001a68aaa9fefb6` |
| run-k8jvee0l/after-fingerprints.json | 8置換後 / G4不変 | `2d88df7d68ee5c8fee32257ad9e998b65980ac3d23c02d992608f006cee0c772` |
| run-k8jvee0l/restored-fingerprints.json | 復元一致 | `c35207824e27de2908593963bf9b437d719aa442f072bb5c3001a68aaa9fefb6` |
| regression.log | 379/379 PASS | `45f2187bb01b12023433a68a869b4537e96d211145594b0c729ca9ae065ee490` |
| additional-regression.log | 28/28 PASS | `16f56b59aafa4b902c425fa249c450c72c267d8fedd29dbd1ee5bcf096c3aa53` |

PG17のstop/data_removed/socket_removed=true、TCPなし。

- M6モック22/22（新規保存11/11）。旧純粋helperのimportは指定laneのみ、実行入口は静的OFFのみ。
- M3c 007はW-FULL-M3のpinとSHA256一致。W-G4Rの残りのstepはそのまま、59のみ合流済み007で構成した隔離proof。
- 手動予約は実create_reservation、claim_due、preflight OKで確認。preflight先行はrefresh busy、refresh先行はclaim skip。claimedとrefreshの同時状態は通常経路では成立しないため防御fixtureで作り、実preflight RELEASEDを確認。
- 11分前の即時投稿は既存createStoreとresumeThreadsAttemptを実DBのattested RPCへ接続して確認。延長中BUSY・模擬通信0・行全体不変。延長完了後の模擬check/publish/confirmは各1回、published・同attempt 1件。
- 15とdownは3d3904bfのbyteと一致。実環境、実provider、H3独立検証は未実施。production NO_GO。
