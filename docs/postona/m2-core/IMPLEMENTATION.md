# M2-core 着手時の前提確認

- task_id: postona-h2-m2-db-v2-core-20261221-01
- 設計: `~/Developer/postona-design/06-M2-db-contract-v2-detailed-design.md` v2.1（§13優先）
- 指定base: `58a3cc7f63ed9837a3d9ad2658163e60a819fc6d`
- 受入済みハーネス: `2169e0ad62d1705d9b4d1ed775a7b9cc2e9ce43f`
- H2 worktree内のmerge: `a5eecbdf896a0154de3f2db06053f32eeaac6329`
- fresh origin/main: `6ddb725c47fda021e2648b265d787a9dcd24eeae`

TASKの「前提のSQLがPG17ハーネスにそのまま入らないときは、前提を書き換えずに止めて報告する」に従い、既存予約候補の前提を確認した時点で停止。M2a、M2b-g5、M2c-g3g4の新規SQLと機能試験は未着手。ロック順・署名・返り値・権限の完成判定は未実施。

既存予約表の原本は `supabase/candidates/postona_x_reservations/001_postona_x_reservations.sql` と `supabase/candidates/postona_threads_reservations/007_postona_threads_reservations.sql`。既存の `install_rollback_run.sh` は `supabase/tests/social_mobile_account_deletion_fixture.sql` を新規DBに適用した後、lifecycleと予約候補を順次適用する。ハーネスの前提互換性確認ではその最初のSQLを、パス参照で変更せず適用した。結果は TEST-RESULTS.md。

## 2026-12-22 再開・部分実装 (設計 v2.2.2)

再開指示 Issue #329 comment 7903166643。設計 v2.2 SHA256照合済み。作業中に設計 v2.2.2（SHA256 `b7507a0ce0ce038d437f8a762a9d0b4871a807305ff3027dfa8987714400419f`）§13.5.9〜10が追加され、L9ロック専用入口と旧AI枠の区別を反映した。H3のW-IR12導入コミット `1b004ce788d7578c23159a32bbdb76968ad800e0` と独立試験コミット `16c8b9a3637c061c2e191eca251df30c752a6d7b` を、別worktreeのまま参照した。H3の変更はmergeしていない。

| 設計 | 候補 | 現在の確認 |
| --- | --- | --- |
| §2, §13.1/5.2 | 01, 06, down: ロール/付与 | ADMIN-only自動membership確認、独立ACL全体は未達 |
| §3.1, §5.1/5.7 | 02: 停止、controls初期化・共有/排他ロック | 部分テスト済み |
| §3.2〜4, §5.2/5.7, §13.5 | 03: 設定/同意/plan/receipt/run、設定版・同意・context | 本人RPC等の部分テスト済み |
| §5.3, §7, §13.5.5 | 03: generate_save/retry | 合成Xの保存・同slot拒否・in-progress xid拒否確認。2provider、aborted retry、拒否全件未検証 |
| §13.5.9 | 03: social_account_share_lock_v2 | WORLD_OWNER例外・ロック後別文で世代照合。競合未検証 |
| §13.5.10 | 04: ai_run_id、本文なしのX、Threads、claim_due除外 | 既存SQL回帰の一部PASS。新AI予約の除外の実証は未実施 |
| §5.4/5.5/5.8 | 04: start/complete/sweep | DDL作成のみ。実行権限はworkerに未付与、X枠関数未作成 |
| §13.2 / §5.6 | 04 / 05 | 未完成・設計確認待ち |

### ロック順の実装メモ（最終確認表ではない）

- stop: I1 → controls初期化 → all排他 → scope更新。
- settings/on-off: I1 → controls → consent → settings。
- consent: I1 → controls → consent → settings → social_account_share_lock_v2 → 世代読取り。
- save: I1 → 全providerのL2 → 全providerのL3 → L4 → L5 receipt → L6 runs → L7予約 → L9資格照合。実装は最後の資格拒否で全体rollback。片方の資格拒否をskippedにする条件について設計確認要。
- start: context L1〜L6（allは初回排他）→ L7 → L8 → quota（未実装）→ claim。
- complete/sweep: L7 → L8。not_sentの枠解放は未実装。
- G5のupdate_with_consentは例外サブトランザクションにより拒否時のupdateを巻戻す。固定順の完全証明はH3並行試験待ち。

本体候補の受入や本番適用は不可。実行未検証の部分を残すため、G3 worker用の新規EXECUTEを付与していない。既存の手動用入口のACLは保持している。

## v2.3 実装（2026-12-22）

正本続行指示 #329 comment 7930467834。設計SHA256 `5037adf74a182732aef681e34f0ceeb36d3ebfe87279b640414265ae60de8217` 一致。§13.6.1–7を候補に反映。24関数とtriggerが作成できることをW-IR12上で確認した。H3の独立監査は未達（TEST-RESULTS参照）。

| 設計 | 対応 |
| --- | --- |
| §13.6.1 | 03 save_internal_v2、04 start_v2／credential_begin_v2：既存personal worker verdict。06に必要なEXECUTEのみ追加 |
| §13.6.2 | 04 x_daily_quota_v2.slot_no、部分一意index、x_quota_claim_v2（同一ID/最大6回制約競合処理）、L7→quota→L8。5枠満杯はfailed、BUSYは書込みなし |
| §13.6.3 | 04 credential_begin_v2／credential_finish_v2、credential_issued_at、発行前拒否のnot_sentと枠解放。05にprovider別取得RPCと常時拒否する取得元。合成の成功本体は機能試験のトランザクション内だけ |
| §13.6.4 | 06のG3/G4補助EXECUTE、worker・runner・本人境界。既存予約表のbound_lifecycle_version SELECT列権限追加。downで逆操作 |
| §13.6.5 | 03 初期のprovider別資格確認とskipped、L9変更時は全体巻戻し＋CREDENTIAL_CHANGED_DURING_SAVE |
| §13.6.6 | 04 WORLD_OWNERのinvoker trigger、v2行はG3 owner以外のINSERT/UPDATEを制限、既存本人取消/期限切れ/uncertainのみ許可する。DELETEにはtriggerを掛けない |
| §13.6.7 | 03 READ COMMITTED制約、04 6時間の掃除・未知の完了保持・最初のlate outcome記録 |

### ロック順確認（v2.3）

| writer | 順序 |
| --- | --- |
| stop_v2 | I1 → L2 all UPDATE → scope UPDATE |
| update_settings_v2 / set_enabled_v2 | I1 → L2 SHARE → L3 UPDATE → L4 UPDATE |
| grant_consent_v2 | I1 → L2 SHARE → L3 UPDATE → L4 SHARE → L9 SHARE → 別SQL文の世代照合 |
| update_settings_with_consent_v2 | I1から同じproviderに対する上記2入口。既取得の行を再利用。拒否で全体rollback |
| save_internal_v2 | I1 → service verdict → L2全provider（Xありなら最初のall UPDATE）→ L3全provider → L4 → L5 receipt → L6 runs → L7 X/Threads insert → L9 最終確認 |
| start_v2 | I1 → L2 all UPDATE → L3 → L4 → L5 → L6 → L7 → service verdict → X quota → L8 INSERT → 発行本体を拘束したclaim |
| credential | L2 SHARE → L7 UPDATE → L8 UPDATE → service verdict → L9 SHARE → 次文の資格世代 → credential_finish_v2（既取得L7/L8; 発行前拒否のみX quota解放） |
| complete_v2 | L7 → L8 → completeまたはlate outcome |
| sweep_v2 | L7 X→Threads、ID順 → L8 ID順（旧uncertainの未確定台帳のみ） |
| 既存の取消 | L7（既存RPC、triggerで状態と許可列を限定） |

§13.6.2のquota確保順、§13.6.3の発行拒否時の解放順に従う。実行上の並行性の最終証明はH3の別試験を待つ。G4の実資格取得元（M2f）と手動投稿quota結線（M2e）は別TASK。本番NO_GO。

## M2e v2.4（2026-12-22）

- task_id: postona-h2-m2e-manual-quota-20261222-01
- 指示: Issue #329 comment 7933957313。M2-core 3cfb98a4 正式受入済み（comment 7933955071）。
- 設計SHA256: 98349e21f10e3ccc1455548dd6eabf68d37e1d7ee78c2694cf8bacbf9440bf3f。§13.8を使用。

| 設計 | 対応 |
| --- | --- |
| §13.8.2–3 | 07_m2e_manual_quota.sql: 004のpre_publish_checkを保持し、v2行を初回readとL7ロック後に拒否。既存判定通過後にdraft_idからmanual_now/manual_scheduledを区別してquota確保。限度超過はfailed、他のquota拒否は既存release_claim。OK後の解放なし |
| §13.8.4 | 04_g3.sql: 既存quota行をFOR UPDATEで読む。未解放の手動枠の日付が変わった場合に空slotへ移動し、一意違反時は既存最大6回試行を利用。AI枠は移動しない |
| §13.8.5 | 07のSTABLE x_quota_full_v2、006のpost_now_beginの新規分岐のみで409に対応。既存requestのread/rearmは従来どおり。single_post.tsに固定コードを1行追加 |
| §13.8.6 | 03_g5.sqlのadvisory数え上げにfailed除外を追加 |
| §13.8.7 | 07 up/downで前後関数のprosrc md5とownerを照合。追加EXECUTEはG3のquota claim/full→WORLD_OWNERのみ。downは元DDLをバイト一致で復元 |
| §13.8.8 | tests/functional/06_manual_quota.sql、既存機能5本、既存予約SQL回帰7本、single_post_test.ts |

手動のロック順は既存I1→L7→quota。停止のL2を経由しない。2つの関数へのEXECUTEだけを新しくWORLD_OWNERに付与する。G3のquotaは固有の予約IDと部分一意indexで日次合計を守る。既存の投稿経路・G4取得元・本番ゲートは維持。M2e追加後の期待表はH3の独立コミット 8ce89d3a。
