# M4b H4 読み取り口の実装・試験

- TASK postona-h4-m4b-readers-20261223-07
- 指示 [#331 7981853167](https://github.com/anohi-memories/kabumori/issues/331#issuecomment-7981853167)
- 推薦モデル Codex Sol（極高）
- 返却先 くろちゃん（POSTONA設計責任者・Claude Code）、完了コード **C4**
- 判定 実装・ローカル試験完了、設計受入・M3統合の独立試験待ち。**PRODUCTION_NO_GO**
- 起点 982f0a336af496d21275ad87adc24ff510c07c68、指定H2入力 6e810a190b230600bec9aa6a4f58d1c14ec1568e、新worktreeだけでmergeした基準 89eecebac04ec31edf72bf4ba4ac3509f91aa634
- branch postona/m4b-db、worktree ~/Developer/postona-m4b-db
- SHA256照合済み
  - 29 v1.0 bd8610a505fc77a8814243ba4d697ee0858422a79f5c99559813288cc753683e
  - 26 v1.0 3e6289edb552e3cde562d4dde43024c2e39fb6c9e1a4eb000edd6c9ec5254f3a
  - 26a v1.1a f1dbd103623396ae5eec52380d086adfa2ceb9f3f4727ab5c05ba07dd0c30749

## 実装範囲

製品SQLの差分は新規 supabase/candidates/postona_ai_v2/12_m4b_readers.sql と down/12_m4b_readers_down.sql の2件のみ。01〜11および他枠のファイルの変更0。試験、権限表、全RESULT、観測は docs/postona/m4/readers/ に保存した。

- postona_ai.ai_overview_v2(p_brand text) は checkedAt、stopAll、providers、xToday、providerに stopped を追加。G5の利用期・設定版・有効同意・資格世代、G4の接続判定、STOPの状態、JST当日の未解放X枠を同じSTABLEスナップショットで読む。
- postona_ai.ai_posts_v2(p_brand text,p_from timestamptz,p_to timestamptz) は {posts, truncated}。各Postは ref、provider、at、state、reason、body の6キー。G3のAI予約とG5のrun本文、生成受付の見送りを合成。本人・brand・provider・run/reservationの対応を確認して本文を付ける。claimed生成受付・手動予約は出さない。保存済みrunを優先し、同じ回の同じSNSは1件。旧skipと新itemの {provider,skip,bodySha256} の両方を読める。
- 公開2関数はWORLD_OWNER、EXECUTEはauthenticated。既存S2-2本人セッション（非匿名、live session、auth.uid一致）を最初に確認し、本人の導出personal brandと所有者を照合。他人・未知brand・不正JWT・失効セッションはSQL NULL。anon、service_role、workerはEXECUTE不可。停止・設定・枠/予約・本文/見送りはそれぞれ既存所有者のSECURITY DEFINER読取関数で、WORLD_OWNERへのEXECUTEのみ追加する方式。既存テーブル/列のGRANTなし。
- 全11新設関数はSTABLE、空search_path、3秒lock_timeout。書き込み、行ロック、SKIP LOCKED、x_access_gate_v2呼出なし。既存G4判定に基づき通常のX refreshを一時的な混雑として扱い、再認証必要の状態と区別する。
- ref（予約）は設計のsha256('postona-post:' || reservation UUID)の先頭32hex。予約がない生成見送りは受付UUIDとproviderを組み合わせて同じ形式のハッシュを作る。資格、credential/consent generation、同意番号、内部番号、本文SHA、内部エラー文は出力しない。理由は既存の固定コード一覧を通し、未知のコードは状態に応じた汎用理由またはNULL。
- 時刻範囲は [from,to)、新しい順、最大100件。広すぎる範囲は最新8日（192時間）に切り詰め、範囲切り詰めまたは101件目があればtruncated。NULL・空/逆方向・無限時刻はNULLで拒否。有限の極端な時刻も安全に処理。

## 最終試験と根拠

全実験は合成PG17、Unix socketのみ。通常PASS8（先行版4、最終版4）、意図した負対照FAIL5の全13 RESULT。全クラスタstop・専用data/socket破棄を確認、最大同時3、JST禁止時間帯の開始0。通常PASS8すべて12単独down、01〜12全downのbaseline schema/roles/database差分0。最終版の全4runで製品SHA一致。既存関数の定義/ACL、表/列/スキーマACL、所有者・RLS・既存ロールmembershipのカタログ比較も完全一致。

| 試験 | 結果 | 最終run |
|---|---|---|
| 01〜12適用、M4b ACL、既存ACL/定義完全一致、12のみdown、全down | PASS | run-fasbvvl5 |
| 7状態・重複条件優先、JWT/本人性、時刻/枠、履歴、新旧受付形、キー一覧、境界 | PASS（126確認） | run-can9m0q8 |
| 実サービス終了、erase、別Tx再開、別Xの合成接続、古い同意の故意復元、旧履歴非復活 | PASS（32確認） | run-625uxg0s |
| 保存・refresh開始/commit・投稿開始・設定更新との同時読み取り、read-only RR、待ちなし、quota読取失敗 | PASS（69確認） | run-_56btcz1 |
| 負対照：所有者ゲートを抜く | 検出（指定assertion） | run-r6hfp7p4 |
| 負対照：unavailable優先を消す | 検出 | run-p6eszm_9 |
| 負対照：生成中受付の除外を消す | 検出 | run-5hk7s9a7 |
| 負対照：100件フィルタを消す | 検出 | run-98y9ajq6 |
| 負対照：内部資格世代キーを出力する | 検出 | run-i__zqinu |

先行版4runもPASS（run-inkw0k8u/run-lwt95tzk/run-zzez_fzf/run-ahicdhr7）。最終版は有限の極端なタイムスタンプの引き算オーバーフローを予防する変更、追加認証境界と既存ACLスナップショット、quota読取失敗時のNULLを追加した。5つの負対照は所有scratch内に12の単一変異を作り、SQL適用・ACLは通った状態で指定機能assertionが失敗することを確認。本体SQLやH3試験の変更はない。

### 状態・認証・履歴

- 7状態の順序は unavailable → needs_connection → not_set_up → off → needs_consent → paused → running。個別/全体停止フラグ独立。利用停止と接続エラー/OFF/停止、再認証と設定未登録、OFFと取消/停止、版の不一致/旧同意と停止などを重ねて確認。X再認証必要・Threads期限切れをneeds_connectionにする。通常のX更新中は同じconnection epoch/consent generationでread-only表示が安定し、更新完了後もrunning。正常な未設定では停止フラグfalse。有効な設定で制御行が欠落する異常時はruntimeのfail-closedに合わせ停止扱い。
- 旧設定の頻度/投稿窓が不完全・不正で slot_times_v2 がNULLとなる場合、slotTimes=[]、型が不完全ならsettings=null、settingsVersionは実値維持。使用可能な設定がないためnot_set_up扱い。生成枠がない状態をrunning表示しないための判断。
- 他人の実在brand/非実在brand、未ログインJWT、匿名true、JSONの文字列"false"、セッション取消、anon/service_role/workerの実行権限、JSON-onlyの正常JWT。認証拒否で返り値の区別なし。
- 終了ではM3aのoptional generation_claimsも消去し、旧run 0。実G5終了と実再活性化を別Txで行い、XアカウントID・epoch 2が再利用される別X本人を作成。設定も完全消去されるため、再接続のみでは表の優先順でnot_set_up。実設定の保存とONの後はneeds_consent、合成の旧同意行を時刻変更なしで復元してもneeds_consent。現利用期の新同意でrunning。旧投稿一覧は空のまま。
- 予約の7入力状態（planned/claimed/published/failed/uncertain/cancelled/expired）と受付のskipped/failedを検証。画面のstateは明記された7値、expiredはfailed/AI_SLOT_EXPIRED。旧形式部分保存・新形式部分保存で各SNS1件、failed受付と事前skipの各理由、生成中受付と手動予約の除外。15履歴のref一意・キー検査・旧/新skip本文null。101件目以上、別日付をまたぐ予定、JST境界、8日境界、無限/極端な有限時刻も確認。
- 1秒statement_timeoutのread-only RRで2読取セッション。実save、refresh begin、refresh commit、start、設定更新の各Txを未コミットで保持し、別読取が確定済みスナップショットを即取得。読取先行Tx保持中も各writerが完了。実RowExclusiveLockの保有と、readerに書込系relation lockなしを観測。普通の並行処理の最大計測時間0.013秒。新しいread Txはcommit後の新投稿/送信状態/枠/設定版を読む。quota表を意図的に合成DDLロックしたときだけ3秒timeoutを確認し、xToday=null（偽の0にならない）。

## 確認してほしい設計・統合点（NOT_RUN）

- 「再接続でneeds_consent」と状態優先表の「設定がない→not_set_up」は、M3aの正常消去で設定もなくなるため、再接続だけでは同時に満たせない。推薦は設計表の順を保ち、設定・ONの後にneeds_consent、最新利用期への同意を要求する挙動。実際の再接続時とON時の両方を試験済み。H4は01〜11の消去や状態を変えていない。
- postsの8日超は最新8日の部分取得を採用し、範囲切り詰め時もtruncatedをtrueにする。空/逆順/非finiteはNULL。APIでの入力検証やユーザー向け応答の結線はH5。理由コード追加時は許可した固定理由と画面文言を合わせる。
- H2の変更後11は指示された入力（6e810a19）と異なる後続版。新しいitemsの形を合成DBで独立に試験済み。修正版11、H1 M3c、H3の全統合世界、H5 Edge/UI結線での正式結合試験は各担当/統合側。ACL表は指定11の2引数generation_save契約を含むため、H2の3引数版と削除予定の内部関数に合わせたH3側の更新が必要。
- 外部の実SNS/OAuth、Vaultの実資格、本番DB/共有DB、Edge deploy、実AI、PR/push/main、.env、Secrets変更は未実施・禁止。H4旧worktree/M3a、他枠、書庫、H3原本、Issue本文は変更していない。今回のC4は本番承認を与えない。

## 再現手順

指定worktreeで python3 -B docs/postona/m4/readers/run-tests.py smoke|functional|reactivation|concurrency。実行時に専用scratchの --scratch を指定可能。batch.py は4正対照＋5負対照を最大3つの合成PG17で実行。禁止のJST時間帯とactive socket上限を確認してから開始し、全クラスタを自身で破棄する。expected-acl-m4b.json は既存ACL oracle用、catalog-access.sql は既存ACL/関数定義が変わらないことを証明する。evidence/RUN-INDEX.json と各runのRESULT.json、証跡ログ、負対照のMUTATION-RESULT.jsonに保存。INPUT-SHA256.txt に実装と試験ファイルのSHA256を記録。
