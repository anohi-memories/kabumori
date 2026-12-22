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

## v2.3 検証結果

全runのRESULT.jsonは `~/Developer/postona-pg17-runs/<run>/RESULT.json`。全runのW-IR12 catalogは `e5f26a238af3f941f1d5dc6e0466aeaa`。実環境への接続なし。

| Run | 内容 | 結果 |
| --- | --- | --- |
| run-7prxs6oc | 01–06で初回独立ACL試行中（H3更新途中） | up PASS、audit FAIL |
| run-xw5kjf8o | 機能4本、補助smoke、rollback | PASS / 差分0 |
| run-kbfmoo5n | H3 v2.3 commit a1027709 独立ACL | up PASS、audit FAIL。下記1エラー |
| run-8pwe0bv_ | 拒否系SQL追加直後 | SQL試験のFROM位置誤り、修正済み |
| run-ehien6pt | 機能5本 | PASS / 差分0 |
| run-_x6mih8v | H2 run-harness.sh、H3 commit a1027709 | up PASS、audit FAIL / contract_complete=false |
| run-0k00m_n2 | 保存のL2排他整合後 | 機能5本 PASS / 差分0 |
| run-yehoyk1g / run-267x3mpu | actual begin_service_deletion・owner変更追加、最終整理後 | 機能5本 PASS / 差分0 |

最終機能ログ（run-267x3mpu）では停止/設定、原子的同意、保存/重複/未確定retry、両provider開始/合成発行/完了/既存履歴、490 plan、片provider再接続、OFF・設定変更、停止、サービス状態・削除開始、所有者交代、取消、上限5、発行前拒否時のみ枠解放、期限切れ・初回late outcome・unknown枠保持を確認した。テスト用資格本体の差し替えはトランザクションrollbackで復元される。実候補の取得元は常時拒否。

既存のpersonal MVP SQL回帰を、各試験ごとに別の使い捨てクラスタに分離。前提のpeople.sqlが必要なbehaviorのみ同じクラスタに追加した。原本は `\i` 参照し、試験が作ったschema（t39, t40, t42, t43, t44）のみ当該クラスタ上で撤去。各suiteのtests / down / diff / cleanupは7/7 PASS。

| suite | Run |
| --- | --- |
| X behavior | run-1zenw91_ |
| X owner_cancel | run-pvz5mjwd |
| X owner_read | run-uow4yvpu |
| X live_rows | run-6opuzatu |
| Threads behavior | run-l3t25b51 |
| Threads owner_cancel | run-dsoim_br |
| Threads live_rows | run-5wi81z7i |

回帰7件は保存L2排他の最終変更前の候補に対して実施（該当変更は既存入口に影響しないが、最終全段監査ではない）。旧候補を意図的に未適用/rollbackする旧専用試験・TCP HTTP試験は未実施。M2eとM2fも対象外。

### 独立ACLの未達理由

H3のコミット済み期待表 `a10277092e6011599ddd9cf52528ec854d3b2349` を使用。最終の正式監査（run-_x6mih8v）では24関数、個別ACL、owner flags、既存関数の個別EXECUTE、その他の項目でエラーはなく、最後の集合比較だけ失敗。17組の同一OID/roleがextraとmissingの双方に表示される。PostgreSQLのOID JSONは文字列（同じカタログのi1.oidが `"17012"`）。acl.pyのapproved_oidsはintで格納し、actual_pairsでOIDをそのまま照合する。H3が型正規化の必要性を確認し、修正した独立監査で再判定する必要がある。期待表や監査コードはH2から一切変更していない。補助smokeは `contract_complete:false` と明示し、正式監査の代用としない。

すべてのH2新規PG17クラスタについてRESULT.cleanupの停止、data・socket破棄を確認した。対象worktree以外・本番への変更なし。並行・負例はH3の独立試験待ち。

## M2e v2.4 検証

既存受入済みM2-coreからの続行。全ログは `~/Developer/postona-pg17-runs/<run>/RESULT.json`。8件の個別suite（機能6ファイル及び既存回帰7suite）と補助機能再試行を新規Unix socket PG17で実行。H3の独立M2e期待表（8ce89d3a25fc5b0705ebfa7ca898cdd9db497036）による正式ACLについても前後とも `ok=true / contract_complete=true`。

| 内容 | Run | 結果 |
| --- | --- | --- |
| 最初の全機能6本 | run-8cu22klx | PASS、差分0 |
| 最終拒否/権限/failed履歴追加の全6本 | run-mptseyoc | PASS、差分0 |
| 独立M2e ACL + 全機能6本 | run-gaa8unbu | 全段 PASS、contract_complete=true、差分0 |
| 最終 run-harness.sh | run-z6nizoop | 全段 PASS、監査前後25関数・contract_complete=true、差分0、旧関数body完全一致 |
| X behavior | run-wjayfxag | PASS |
| X cancel | run-e47anzzc | PASS |
| X read | run-4jx_id0z | PASS |
| X live_rows | run-d3dd8u6_ | PASS |
| Threads behavior | run-ddrrb147 | PASS |
| Threads cancel | run-e_w4ikmj | PASS |
| Threads live_rows | run-dozen4y1 | PASS |

各回帰suiteは旧SQLのパス参照と、そのsuiteが作成した試験schemaだけの片付けを実施。各up/down差分0、停止/破棄成功を確認。独立ACLは回帰用補助smokeと区別する。

機能6本の新規M2eケース: claim/beginは枠0、最初のOKと再OKは枠1、short leaseと同意拒否は枠0、再送の翌日移動と満杯時の旧枠保持、OK後のfailed_before_send/uncertainは枠保持、満杯で即時新規は行/監査/バッチ増加0、同一request再読可、begin後の満杯はNOT_PUBLISHABLEとfailed、AIと手動の上限共有、AI停止中も手動可、ThreadsはX quota不使用、failed履歴はAI保存目安から除外、既存worker入口のv2行拒否。合成値のみ。

`single_post_test.ts`: Deno、cached-only、no-config、no-prompt、対象sourceだけread許可。14/14成功。初回はsource監査がread許可不足のため13/14、許可を対象sourceだけに限定して再実行。外部ネットワーク・実X・環境変数の権限なし。新規409試験はbeginのみ、credential・preflight・record・X呼出し0。

rollback後の旧関数prosrcをbaseline dumpからバイト比較し、pre_publish_check MD5 db4f69a903f3e0fb82d770b2ae1c6bec、post_now_begin MD5 c55d3df54373e67c4330af9240f78f4c に一致（run-mptseyoc）。schema dump全体もbyte equal。

H3のC12同時競合・残り並行・N13–N16負例は独立H3 TASKに委任。本番・TCP回帰・M2fは実行しない。
