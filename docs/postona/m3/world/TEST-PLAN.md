# M3 独立試験 — 26 v1.0 + 26a v1.1a

task_id: postona-h3-m3-tests-20261223-03、Sol（極高）。設計のSHA256は26: 3e6289edb552e3cde562d4dde43024c2e39fb6c9e1a4eb000edd6c9ec5254f3a、06 v2.8: 17402778a7f2b58edafe3372bd859d10bced4e8d64f37fc1abc41bcbbdca5e31、26a: f1dbd103623396ae5eec52380d086adfa2ceb9f3f4727ab5c05ba07dd0c30749。起点 e9c8451e29e61fa02974428cb41e1b0cdb2cc46a、受入済調査 f3f6c2164cf480aa72e8170c653060d9547a7441 をmerge。正式製品HEAD待ち。

## 全部入りworld

新 W-FULL-M3.tsv は81行。以前56のauthority table/ACL抜粋を、G5の固定21a5cad4b71de63265db8517da93c6efc60cdde8から5本の実SQLで置き換えた。旧 W-FULL は履歴として保持。

| steps | 内容 |
|---|---|
| 01–55 | 前回の合成基盤、実G5、G4候補 |
| 56–60 | 実content settings candidate/hardening、160000 completion、160100 reader、160200 authority |
| 61–77 | G3 official rollout 17本、015→017→018 |
| 78–79 | ハーネス用roleと実G4 claim-bound reader |
| 80–81 | X entitlement guard 001・service-end saga stop 002、固定e9c8451e |
| v2 | 隔離候補01〜10/11 |

m3_runner.py は製品側MANIFESTの実バイトを照合しG3実rolloutを実行。W-FULL-M3のG3 pinは基準版。試作時は明示指定のpatchの差分を許容、正式H1版の007/018は正式manifestで確認する。downはv2 11→01、entitlement 002→001、G4 reader 003、fixture role option復元、公式G3 down。v2/G3それぞれのschema/roles/databases比較。基盤G4/G5全体を巻き戻したという意味ではない。

残存fixture：Auth users/sessions/identities/JWT claims、Vault秘密/CRUD/view（暗号化なし）、Storage/profile/legacy queue、合成接続・資格、既存default/ACL整合用fixture、pgcrypto schema、一時role grant。実refresh core/rollout・G4 verdict/reader・G5 lifecycle/saga・Stage3Bは適用済み。Threads切断の静的gateは別のowner transaction内で試験時のみ開き、rollbackする。X切断gateは戻す。実OAuth、SNS、外部APIなし、U8維持。

## 設計と試験対応表

| 要件 | case | 判定 |
|---|---|---|
| §2.1 | consent_instance | 別transactionで終了と再開、別X本人、同じcredential generation。旧同意/runを履歴fixtureとして復元、save/start CONSENT_REVOKED、資格なし、無変更 |
| §2.2 | deletion_guards, deletion_parallel | claimed X AI/Threads DELETE 55P03、行と台帳維持、待ち実測、完了後retry |
| §2.2 | cleanup_parallel, deletion_deadlock, account_delete_parallel, disconnect_parallel | 別物理接続、実PG待ち、BUSY、deadlock retry、Auth FK削除拒否、記録維持 |
| §2.3/4 | erase_refusals, erase_all, erase_generation_claim | 拒否・無変更、2回ok、旧finish/Auth削除guard、catalog user_id 全表（新claimも）0 |
| §2.3 | account_evidence, kabumori_only | 終了後login削除しても証跡保持、かぶモリ単独の従来挙動 |
| §3.1 | slot_times | 厳密な時刻、切り捨て、不正入力、IMMUTABLE |
| §3.2 | generation_race, generation_unique, generation_lost_result, generation_save_replay, generation_consent_change | 同一slot受付1件、実2接続、10m期限、重複拒否、同一再試行、本文変更CONFLICT、同意変更rollback、ACL |
| §3.3 | send_loss, complete_loss, publish_fence, due_fairness | response/COMMIT破棄、再送0、完了3回まで同じ結果、下書き後STOP、公平性 |
| §3.4 | lane_contract.py | 5正例+5負例のtrace自己試験、3レーン独立oracle。正式TS adapterは実装HEAD待ち |
| §4.1 | approval_definer | SECURITY DEFINER、空search_path、同一owner、追加grantなし、AI完了、承認由来manual event1行 |
| §4.2 | threads_manual | falseで手動予約成功、接続拒否、U8保持 |
| 26a | evidence_transactions | X/Threads×AI/manual、同一Tx、rollback、同一PK再投入、8列、仮名化、ACL、90日、purge境界 |
| 26a | evidence_disconnect, account_evidence, evidence_manual_lifecycle, evidence_manual_disconnect | 実切断cascade、削除後も証跡、手動も実予約経路で確認（新007待ち） |
| 26a | expired_count | 未期限切れだけをunknown件数に含める |
| 26a | m3_runner.py --down-guard | 証跡があればdown拒否、同じ行維持、合成時計変更→実purge→正常down |

設計と既存のM2契約から期待値を作った。H1/H2/H4の作業中checkoutを読んでいない。H2のp_bodiesのJSON詳細、戻り値schema、TypeScript adapter interfaceは26に未確定のため、runtime.pyでは仮のprovider→本文mapを明示。正式HEADまでwire bindingsは保留する。意味論の期待値は維持。lane_contractのtrace自己試験は実製品bindingとは別。

## 試作の観測

- v1.1（26a）とX018試作で全候補の適用、G3/v2差分0。表の存在とACLも確認。
- 6本の実行可能な負例N37/N38/N39/N42/N43/N44は意図したassertionで検出。N40/N41は11本体が未提供なので定義済み・未実行。N43ではUUIDをhex 64形状で生のまま繰り返す変異として、制約による偶然の検出を避けて仮名化比較で検出。
- **追補の試作不整合**：expired_countで期限切れX1件がまだunknownに含まれた（期待 x=0, threads=1、実 x=1, threads=1）。正式H4版で期限条件を満たすことを確認する。期待値は変更しない。
- **既知の試作未実装**：007の変更はpatchにないためthreads_manualはPUBLISH_DISABLED。手動Threadsの実予約経路を使うevidence_manual_lifecycle/disconnectは正式H1待ち。historical manual row fixtureでtriggerと4種類の証跡を検証済み。
- 実deadlock delta 1を観測し、cleanup BUSYとworker再開・再試行に成功（run-4dtnqhbc）。証跡があるdownの拒否と期限切れpurge後のdown差分0を確認。
- 一部初期runはfixture設定/role/FK投入順が誤りで失敗。そのrunを破棄し、fixtureを訂正して再試行。RUNSに全証跡。製品の期待値は変更していない。raw負例の初回は誤仮名がfixture掃除条件にも影響したため、正確な試験予約IDを含めて再試行し差分0。削除対象は自分の合成fixtureのみ。

## 再現方法

H3 worktreeで、指定基準HEADから自分の新しい /tmp コピーに候補をgit archiveし、試作 m3a-service-end-v1.1.patch と x018-definer.patch をそのコピーのみに適用する。m3_runner.pyへそのコピーのsupabase/candidatesを渡す。例:

    /usr/bin/python3 -B docs/postona/m3/world/m3_runner.py --product /tmp/own-copy/supabase/candidates consent_instance deletion_guards erase_all kabumori_only evidence_transactions deletion_parallel cleanup_parallel approval_definer
    /usr/bin/python3 -B docs/postona/m3/world/m3_runner.py --product /tmp/own-copy/supabase/candidates --down-guard evidence_transactions

mutate.pyには source candidates dir / unused private /tmp target / mutation name / --manifest negative.json を渡す。exact contextが1回の場合だけ変更・hashを記録。正式HEADでcontextの再照合と正負対照を実施。PG17 Unix socketのみ、最大4、JST 23:50–00:09開始禁止。クラスタ破棄。

正式H1/H2/H4結合HEADでの全正例・負例・既存回帰・正式ACLは保留。M3b 11、TypeScript transport binding、実manual Threads、generation_claims_v2 erase、残りerase拒否コード、全手動/AI deletion matrixの正式試験が残る。実GoTrue/Vault/ネットワークは対象外。既存テスト内の consents_v2 直接INSERTは検索で0本（今回の履歴fixtureは新列を含むrecordsetを利用）。
