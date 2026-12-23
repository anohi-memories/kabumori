# M3 全部入りworldの事前調査B

task_id: postona-h3-m3-full-world-survey-20261223-02
起点: H3 `fa4081c89c1547e321a8382203cc131ac7cf8069`（postona/m2-tests ref固定）
製品固定SHA: `83884eae740e335c0ef4ea7d0af2ca5d270c05f8`（独立detached、変更0）
推薦モデル: Sol（極高）
判定: **調査完了 / 全部入り稼働はBLOCKED / production NO_GO**

## 1. 適用順

[W-FULL.tsv](../../../../supabase/candidates/postona_ai_v2/world/W-FULL.tsv) は84行。W-G4Rの前提を基に、G3の17 install行のファイル・順序・SHA256を固定commitの `postona_reservations_rollout/MANIFEST.tsv` と一致させた。G3ではX用007,009,011,013に相当する番号はThreads側。016はworker tick/cronの別候補で、このMANIFESTおよび今回指示の対象外。

| step | 内容 | 結果 |
|---|---|---|
| 01–50 | ピン止めG5 lifecycle、personal MVP、G4 X/Threadsの接続/資格/custody/core refresh。既存fixtureを含む | 適用成功 |
| 51–55 | 実G4 verdict 001/002、X 007 precheck、Threads manual verdict 001/002 | 適用成功 |
| 56 | 実publish authority 20261006160200を試行後、既存W-G4Rのtable/ACL抜粋を使用 | 実SQL FAIL、fixture PASS |
| 57–71 | X 001/002/003/004/005/006/008/010/012、Threads 007/009/011/013、X 014/015 | rollout PASS |
| 72–73 | X 017接続世代、X 018承認/通知 | rollout PASS、018は実行時に障害 |
| 74 | ハーネスのAPI/worker SET ROLE用grant（合成） | PASS |
| 75 | 実G4 X 003 claim-bound credential read | PASS |
| 76–81 | v2 01–06 | PASS |
| 82–84 | v2 07→08→09 | PASS |

017/018は既存G3 MANIFESTに従い、015の後、v2の前に置く。017の前提（list/get、014 G4 verdict body）が成立し、017追加後のowner readも成功。018は017の存在を前提とする。017/018とも適用自体は可能。ただし018のtriggerとv2の権限設計の不整合は順番を移すだけでは解消しない。次回一体化する際には018の意味論を維持した互換設計が必要。

この一覧のG3/v2は固定製品SHAから取得した同一byte。G4/G5前提は従来のW-G4Rの固定SHA（manifestに明示）を継承した。固定製品checkoutに存在する重複pathについてSHA256一致を確認。G5 lifecycleの一部は別コミットから取得する必要があるため、それらのpinを保った。

## 2. 不整合と是正案

| 優先 | 手順・対象 | 実証された前提／結果 | 次の設計案 |
|---|---|---|---|
| P1（全部入りblocker） | X018 + v2 04/06/08 | X018 `reservations_record_event` AFTER UPDATE triggerの `record_reservation_event()` はSECURITY INVOKER。AIの `complete_v2` と `credential_finish_v2` の実行主体は `postona_ai_g3_owner`。同roleには `reservation_events` INSERT、`approval_candidates` SELECTのいずれもない。通常のAI予約は承認候補を持たない場合でもINSERT SELECTの権限チェックで `permission denied for table reservation_events`。完了や発行拒否のtransactionが失敗する。 | G3/AI境界の担当で、承認に紐付く予約だけを記録する厳格なowner-only helper/trigger設計をレビュー。専用ownerによる極小権限を検討し、一般runtimeへのtable grantを避ける。既存承認通知・同一event重複防止・lock orderの維持、AI成功/拒否/停止/回復の回帰試験が必要。今回は変更なし。 |
| P1（実環境前提未成立） | 56 20261006160200 | 実SQLは `STAGE3B_PUBLISH_PRECONDITION_MISSING`。refresh_rollout, brand_settingsあり、`complete_vault_account_brand_post(uuid,text,text,text)` と `read_social_mobile_publish_settings(uuid,text)` がない。 | 20261006160000 / 160100の依存（実scheduled_posts、published_content_fingerprints、post_execution_logs、social_mobile_content_settingsおよびvalidator、ACL）を別の固定基盤で満たし160200を検証。現時点ではtable/ACL抜粋だけを使用。 |
| 既知のG3/G4境界（手動ThreadsのGO blocker） | 2a-2 U8 + Threads 007 | U8 `social_accounts_meta_publish_disabled` はThreadsのpublish_enabled=trueを拒否。実G4 verdictはverifiedでも `postona_threads_resv.fence` はtrueを要求し、手動予約が `POSTONA_THREADS_RESV_PUBLISH_DISABLED`。既存M2f調査でもU8の不整合を記録済み。今回実手動呼出しで再確認。v2のThreads AIはfalse状態で正常に保存/開始/資格取得/完了。 | U8を保った状態で手動G3が参照するprovider許諾の正式契約をG4/G5と決める。手動の停止・同意とcredential検証を維持。U8の解除やダミーフラグ書き換えは未実施。 |

018の根拠（固定SQL 499–515行、v2 06 grants 51–74行）: `record_reservation_event` md5 `cc63672b5f5ab12d102544a414de023a`、owner=kb_postona_rb41_owner、prosecdef=false、trigger=O。カタログ `x018-boundary.json` は `insert_events=false, select_candidates=false, trigger_invoker=true`。既存のM2g functionalがblocked credentialの拒否確定時に、追加代表試験がAI成功complete時に同じエラーで止まった。018を未適用とした比較世界では両方が通る。017/015はそのまま。通常ownerによる018承認→手動cancel→イベント1件は完全世界でPASS。したがって018単体の設置・通常手動経路は成立している。

## 3. 実行と比較

本命 `run-6qj7vs07`、018だけ未適用 `run-x_notoov`（他の順・pin・fixtureは同一）。PG17.11、unique Unix socket、TCP listen空、時刻JST日付境界外、最大2本並行。全クラスタの停止/data/socket破棄済み。

| 代表試験 | 完全世界（018含む） | 比較世界（018なし） |
|---|---|---|
| G3 install/preflight/postcheck | 実rollout 17/17 PASS | preflight PASS、16本をMANIFEST順で直接適用 |
| v2 01–09 | 9/9 PASS | 9/9 PASS |
| X手動予約/cancel、017 list/get、015 bound preflight、G4 003資格、結果記録 | PASS | PASS |
| X即時投稿（合成結果）、STOP下でもmanual可、5回許可・6回拒否 | 25 assertions PASS | 25 PASS |
| X AI 保存/開始/資格1回取得/再発行拒否 | PASS | PASS |
| X AI 成功complete / 失敗credential確定 | 018権限FAIL（59＋14件のassertionまで通過） | 79＋29 assertions PASS（混在5枠も確認） |
| X refresh begin/commit/replay、generation+1、consent/settings保持、更新後AI/手動資格 | 17 PASS | 17 PASS |
| Threads | 14 PASS（U8/手動拒否を期待値として確認、AI取得と完了はPASS） | 14 PASS |
| X018承認→cancelイベント | 6 PASS | NOT_RUN（018意図的に未適用） |
| G3 ACL | PASS | PASS |
| v2 ACL（既存完全contract）前後 | ok=true, contract_complete=true | 同左 |
| v2 down 09→01 + schema/roles/databases dump | 9/9 PASS、0 bytes | 同左 |
| G4 003 down、fixture role optionを復元、G3 down | 実rollback runner 17/17 PASS、0 bytes | 公式rollback順16/16、0 bytes |

合算は同一fixture prefixを各試験で再実行するため、一意の機能件数ではない。完全世界のrefresh-onlyは既存functionalのsetup＋scheduled fixture＋最後のcommit/資格確認部分をそのまま組み合わせた独立transactionで実行。代表SQLは全て同じ隔離DB上でBEGIN/ROLLBACK、失敗時も接続終了でrollback。追加の試験には実送信を含まない。G3のrollbackはv2を戻してG4 003を削除、ハーネスによる一時role optionをrestoreした後、公式の特殊順（単なる逆順ではない）で実行。G3の基準点はSTEP56完了後、v2の基準点はSTEP75完了後。先行G4/G5基盤全体の全migrationのdownは今回の検証範囲外で、基盤まで消えたという主張はしない。全クラスタを最終破棄。

## 4. 残存fixture・本物化の条件

- 01/08/09/10/17/28/34の旧試験fixtureは、Auth users/sessions/identities、JWT claim、Storage、brands/profile/legacy scheduled posts、VaultのSQL view/table、providerテストfixtureの簡略環境。GoTrueの本人認証、JWT署名・回転・RLS実環境接続、Vault暗号化・鍵と権限は未実証。実際のAuth/Vaultを隔離したローカル環境で用意する。
- 05/18/33は旧fixtureのrefresh table除去、既存列/default/ACLと一致させるための補助。実refresh coreとrollout authority（06/07）は適用成功。provider custody/binding/verdictとG5 lifecycleは固定実候補。refresh tokenは合成値でseedしており実OAuthから取得していない。
- 27 pgcrypto extension/schema、56 publish authority table/ACL抜粋（実Stage3B未成立）、74 API/worker roleのSET TRUEはハーネス前提。実施行環境では適正なlogin role、必要なrole memberships、ownerの分離とACL、実publish authority setter/checkerの前提が必要。
- G4のThreads rotation/digest reader別候補（threads_credential_rotation_candidate、rotation_lease_invalidation 004/005等）を追加適用していない。既存manual verdict002と別のbody guard/reader契約を統合する別仕事。G4/G5すべての旧候補を無選別に再生する意味での全体worldではない。
- HTTP/PostgREST/Edge・worker、127.0.0.1ローカル通信、実GoTrue/Vault、OAuth、SNS mock transport連携、実送信・有料API、Cron/worker tick（X016）およびM3全体の並行・異常回復は未実行。次の段階で127.0.0.1等の接続が別途承認されてから実施する。外部通信/本番接続は今回0。
- 手動Threadsの成功予約/キャンセル/資格/投稿はU8により未到達。拒否自体は実証済み。Threads AIは既存v2の契約下でPASS。

## 5. 再現・全結果

`survey.py` とSQLの末尾追加probeは今回の調査用。固定H4ファイルを元の場所で読むため、実行前にH3専用checkoutと固定製品detached checkoutのパスが一致することを確認する。既存テスト・製品SQLを編集しない。詳細は `RUNS.json` にすべて記録。最終2件の全ログとRESULT.jsonが残存。

```sh
cd ~/Developer/postona-m2-tests
/usr/bin/python3 -B docs/postona/m3/world/survey.py --smoke
/usr/bin/python3 -B docs/postona/m3/world/survey.py --variant without-018 --smoke
```

完全世界は既知blockerのためexit 1。比較世界も実publish authority欠如・018除外のため全体判定FAILを維持。各stageの結果で代表試験のPASSを区別する。初期試行の失敗（fixture投入role、分離したrefreshでmanual_idが未定義、Threads fixtureのrole）は調査runner側の誤り。製品の不整合と混同しない。全11クラスタのrollback差分0、停止・削除済み。push/PR/main/共有DB/本番/SNS/OAuth/AI/secret/Cron変更なし。
