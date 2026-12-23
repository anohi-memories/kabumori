# M2f 投稿資格取得元の事前調査

task_id: postona-h2-m2f-credential-source-survey-20261222-01
base: b6efb9940d51643f486427bffcf9ceeb40ae1c09
H3 W-IR12/harness pin: 8ce89d3a25fc5b0705ebfa7ca898cdd9db497036
production_permission: NO_GO

結論: **M2fの取得関数だけを差し替えてもX・Threadsの正常なAI投稿入口は成立しない。** G4の実判定は両providerで合成fixtureのVERIFIEDを返すが、M2を積むとXのprofile fenceが拒否する。Threadsは実2a-2のCHECKがpublish_enabled=trueを拒否するのにM2が同フラグを必須としている。取得元の設計前に、G4・G5・G3との契約を決める必要がある。M2の常時拒否を変更していない。

以下のパス・行番号は指定base時点。相対パスの略記: C = supabase/candidates、F = supabase/functions、T = supabase/tests、M = supabase/migrations。

## 1. W-IR12から実G4世界を構成

実行順と各SQLのSHA256は [manifest.tsv](manifest.tsv)。既存各ファイルはコミットから読み、inline fixture以外の編集なし。H3のW-IR12で利用していた provider/custody/refresh stand-in とX/Threads G4 test double（旧22・23・27・34）は使わず、既存G4の候補で置き換えた。元のG3 DENY bodyを残すことが013/014の前提。H3の認証・G5 MVP pinは保持。**試験上の役割・列・本物の候補の区別**はmanifest参照。

| 段階 | 適用内容 |
|---|---|
| base 001–026 | W-IR12のlegacy Auth/Vault/G5 lifecycle・MVP。G4既存runner T/postona_g4_threads_person_session_run.sh:107–130に従い、2a-2 fixture、X reconnect resetの抜粋、実2a-2、pgcrypto、Threads fake Vault fixtureを追加。membership migrationをfixture後に移す。 |
| base 027–041 | G4 Threads workspace、custody、personal g5pv binding、connect proof、runtime claim、manual publish/release、cleanup/disconnect、X personal lineage 001、epoch 002–004、g5pv 005、profile 006。 |
| base 042–054 | G3予約 001–006、008、007、009–012。W-IR12のrole grantを維持。 |
| up 055–062 | G4 verdict 001→002、X 007 precheck、G3 Threads 013→X 014、G4 X 003、Threads manual verdict 001→002。 |
| up 063–069 | M2-core 01〜07（M2e含む）をそのまま適用。 |
| down 070–084 | upの既存rollbackを逆順で適用。 |

G4 X 003に必要なのはG4 002の署名・owner・固定body、G3 001の予約、006 binding、014 pin、auth.sessions、Vault view/name。実014の追加でG4 007が必要になる。015–018はこの調査の適用に不要。M3全体の統合世界に必要な015等の検証は別。

Fake Auth/Vaultは既存fixtureによるモデルでありGoTrue・暗号化実Vaultとは異なる。vault.secretsはid/secret/name、name unique、decrypted_secretsはid/decrypted_secret/name。fake create_secretはnameを保存、既存fake update_secretは値更新のモデルでname変更を再現しない。X refresh stateは既存stubとlast_error_code・実reset triggerの抜粋であってrefresh core全体は未適用。Threads attestation stubも合成。T/postona_threads_oauth_test_fixture.sql:8–49、T/social_mobile_account_deletion_fixture.sql:20–39、M/20260925140000_x_account_credential_refresh_core.sql:425–437。fixtureは接続済みのDB状態を合成する。SNS/OAuth通信なし。

## 2. 権限調査

PG17のACLをカタログから取得（RESULT.json acl）。全fixtureは非SUPERUSERの `kb_postona_rb41_owner`（以下WORLD_OWNER）配下。

| ロール | G4 001/002 EXECUTE + schema USAGE | G4 X 003 EXECUTE | Vault 名・view直接SELECT | binding/custody直接SELECT | WORLD_OWNER SET ROLE |
|---|---|---|---|---|---|
| WORLD_OWNER | 可 | 可 | 可 | 可 | 自身 |
| postona_ai_g4_owner | 不可 | 不可 | 不可 | 不可 | 不可 |
| postona_ai_g3_owner / postona_ai_g5_owner | 不可 | 不可 | 不可 | 不可 | 不可 |
| anon / authenticated / authenticator | 不可 | 不可 | 不可 | 不可 | 不可 |
| service_role | 不可 | 可 | 不可 | 不可 | 不可 |

G4 001:71–74,133–151、002:58,129以降、003:103–105,277以降。C/postona_ai_v2/06_grants.sql:39–46,84–99はG3の限定判定・L9 SHARE専用入口・開始台帳への限定EXECUTEでありVault権限を追加していない。

WORLD_OWNER保有のSECURITY DEFINERを呼ぶ権限境界は、秘密を読まないboolean markerによって隔離検証した（owner-boundary-proof.sql）。同じ既存schema内で必要なEXECUTEだけを持つロールを限定できる。実取得関数の設計／実装／監査は未実施。G4 003の既存call surfaceと製品権限は変更しない。直接閲覧権限やowner membershipをAIロールに追加する必要はない。

### P0: 実X判定がM2の権限と衝突する

| 同一の合成条件 | G4 002 | G4 007 | G3 014 predicate |
|---|---|---|---|
| G4/G3のみ | VERIFIED | allow | true |
| M2 01–07適用後 | VERIFIED | DB_PROFILE_MISMATCH | false |

原因: C/postona_g4_x_oauth_personal_mvp/006_x_connect_profile_fence.sql:44–67のprofile pinは `private.postona_personal_worker_verdict` のEXECUTE ACLがowner-onlyであることを必須にする。C/postona_ai_v2/06_grants.sql:84–85は同関数をg5_owner/g3_ownerへgrantする。007:60–68はprofile mismatchで拒否、G3 014:85–89はこれをfalseとする。C/postona_ai_v2/03_g5.sql:278–287,399–408と05_g4.sql:43–49もその拒否を受ける。単独G4の判定がreachableでもM2では正常なX consent/save/credentialを拒否する。契約を共同決定し、006/007のowner-only期待またはM2の内部呼出し境界を整合させるレビューが必要。

## 3. Xの検査対応表

既存003は **user_authored** の既存手動・worker claim専用（C/postona_g4_credential_verdict/003_x_send_credential_read.sql:120–275）。AI v2をそのまま003へ通すことは origin/consent 条件と矛盾する。設計上の比較を以下に示す。B=04_g3.sql:336–377 credential_begin_v2、S=05_g4.sql:27–64 x_credential_for_ai_start_v2、F=04_g3.sql:379–420 credential_finish_v2。

| 003の検査（行） | 現行M2対応・不足 |
|---|---|
| input/claim id+lease+account 120–135 | B 347–364: ledgerのattempt_token、予約対応のrun/user/brand/account、L7/8再読。input拒否。 |
| claimed, expiry 136–145 | B 362–372: claimed・started・lease一致、残り25秒以上。 |
| user-authored/本文hash・時刻・revision同意 146–151 | AI専用のstart/ledger/consentに置換済み（03_g5.sql:102–138、04_g3.sql:269–330）。手動条件をAIに要求しない。署名済同意世代・停止epochを保持する契約。 |
| manual識別・session/未完了binding or worker pin 152–181 | AIはperson sessionを要求しないworker path。Bが単回発行・開始済みを検査、台帳の資格世代をSが再比較。014のlegacy pinで代替しない。 |
| account/platform/brand, owner 183–198 | S 37–46 L9 SHARE、G3 014 predicate経由の002がownerを確認。 |
| 002 actual VERIFIED・known generation 199–205 | SはG3 014を再利用するが、M2 ACL不整合で拒否。具体codeは失われる。 |
| 007 service generation 206–213 | G3 014経由、BのMVでもlifecycle確認。上記P0。 |
| publish_enabled 214–217 | consent/save時には確認あり（03_g5:286/406/458）。SのL9では現時点のONを再確認しない。既存X手動経路の最終停止と同等の確認が不足。 |
| x_account_publish_authority revoked 218–224 | M2 S/Bに同テーブルの確認なし。legacy003は存在時に確認する。権限停止の扱い未決。 |
| epoch→SHA-256 generation一致 225–228 | S 39–44でG3 014 x_credential_generationと開始台帳を比較。 |
| 両参照の存在・別参照・他アカウント非共有 230–244 | 002は参照存在のみ。残りの条件は未実装。 |
| Vault nameによるpurpose・dangling・値の読取失敗 246–268 | 未実装。G4責任範囲での確認が必要。 |
| token形式・refresh_generation 269–273 | 未実装。Sは非NULL確認のみ。refresh_counterと接続世代は別。 |
| lock timeout/内部例外固定code 274–275 | S/Bのlock_timeoutは3秒。取得元の固定拒否分類および発行前例外時の安全な状態遷移は未設計。 |
| read後、既存G3 preflightを行う (header 39–41) | AI台帳のcredential_finishで発行を一度記録する。ネットワーク前の最終送信契約（M3）を別途確認。 |

X 003の既存の拒否条件を弱める必要はない。新たなAI取得元は、設計責任者の判断後にAI固有の開始証明を使う。

## 4. Threadsの検査対応表

現在の手動系候補は F/social-mobile-threads-publish/http.ts:35,156–161 → C/postona_threads_publish/threads_publish_release_candidate.sql:189–292 → その後継 C/postona_g4_threads_manual_publish_verdict/002_manual_publish_attempt_credential_generation.sql:242–379 のrelease。005_rotation_verified_token_read.sqlは別の未採用候補であり同一releaseのbodyを要求・置換する（38–41）。単に両方積むことはできない。

| 手動系の確認 | M2対応・不足 |
|---|---|
| release server attestation/nonce、live person session（002:265–291） | AIには手動session/attestationの代わりに開始台帳・worker role・attempt token。B/F。 |
| lifecycle guard、workspace・member・account・manual permission（release:89–139、002:293–301） | MV/AI同意・停止・台帳で代替する部分と、手動permissionとの区分を明示。provider固有の許諾要件を決める。 |
| 正しいattempt状態、世代pin、同時rebind防止（002:301–344,384–404） | B/Sで台帳とG3 013由来の世代を比較。SのL9がaccountをロックする。binding追加ロック・writerとの整合を設計。 |
| 現在のbindingのowner/workspace/Threads user、service, verified,error（G4 001:85–118） | G3 013判定をSで再利用。 |
| custodyとaccount参照一致/期限（G4 001:119–128） | SのG3 013で確認。G4 001はnow()の期限のみ。手動authorizeはexpiry helperでrecorded_at >= verified_atを確認し、now()+5分以上要求（release:134、custody:102–114）。M2にこの追加条件なし。 |
| Vault name/他account共有 | workspace connectは名前付き保存・共有参照を拒否（workspace candidate:312–329）。現行手動releaseはvalueを直接読む（002:346–351）。参照の用途・共有・不整合を送信時に再検査する条件はM2に未実装。 |
| 同一snapshotのcustody/token整合 | 別候補004_rotation_token_digest.sql/005_rotation_verified_token_read.sqlはdigest照合。005:44–61は同一statement、期限は別チェック。002手動拡張とのbody衝突を統合する必要あり。 |
| 読取失敗・形式、release grant/段階（002:346–379） | M2 sourceは未実装・非NULL以外の形式判定なし。Threads APIの段階・send後の結果処理はM3。 |

**P0: Threads publish flagの矛盾。** 実2a-2 M/20261007150000_postona_social_accounts_multi_provider.sql:368–369はmeta providerのpublish_enabledをfalseに固定する。G4 Threads connectもfalseで保存する（workspace candidate:333–335）。手動release:108–109はそのフラグを要求しない。M2 03_g5.sql:286,406,458は全providerでpublish_enabled=trueを要求。Threads合成アカウントはVERIFIEDでもM2の同意・保存条件を満たせない。専用のAI consent/stop/permissionとの正しい整合を設計する。既存CHECKや停止の意味を勝手に変更しない。

## 5. ロックと更新競合

M2の採用順は docs/postona/m2-core/IMPLEMENTATION.md:59–68、87。L1/I1（lifecycle guard）→ L2（all/provider controls）→ L3 consent → L4 settings → L5 receipt → L6 run → L7 reservation → L8 start ledger → L9 account（実際は経路別に部分順、quotaも含む）。

| 起点 | 取得順・根拠 |
|---|---|
| G4 verdict 001/002 | STABLE、単一statement snapshot。明示的な行ロックなし。 |
| X refresh precheck 007 | STABLE、006 catalog/profile・002・lineage/MV。明示的な行ロックなし。 |
| X 003 | L7 reservation SHARE→ L9 account SHARE（130,184）。session/binding/authority/refresh state/Vaultは通常SELECT。lock_timeout 3s。 |
| AI 05/04 | L2 SHARE（02_stop:53–77）→ L7 UPDATE→ L8 UPDATE（04_g3:347–364）→ L9 SHARE（05_g4:37、03_g5:236–242）→次のstatementで資格世代照合→既取得L7/8のfinish。 |
| X legacy refresh | scheduled post UPDATE → account UPDATE → refresh state UPDATE（M/20260925140000:80–104,172–213,254–257）。commit中にVault更新（同:286–299）。 |
| X reconnect | I1 guard → workspace advisory -> table ROW EXCLUSIVE→ account/lineage UPDATE（005_x_connect_lifecycle_t13_g5pv.sql:94–95,190–195; epoch/002:126,150,221,241,306）。 |
| Threads manual release | T13 guard→auth session SHARE→brand/member/account SHARE→permission SHARE→attempt UPDATE→binding SHARE（release:89–139、002:285–332）。手動attemptはAI L7とは別。 |
| Threads rotation | brand/member SHARE→account UPDATE→custody UPDATE→lease UPDATE→Vault UPDATE（C/postona_threads_publish/threads_credential_rotation_candidate.sql:143–150,207–232,293–307、rotation_lease_invalidation/004:347–415）。 |

協調するwriterはL9 account SHAREと競合するaccount UPDATEを先に取るので、取得時はwait後の状態を読むかwriterが待機する。ただしtoken発行Tx終了後はロックが解放される。rotationは接続世代を保持し得るため、接続世代一致だけで同一tokenを示せない。refresh_generationの比較、Threads digestと期限、開始後の送信許可の契約が必要。直接Vault書込や別accountとの参照共有条件はL9だけで一般に固定できない。別のロックで解決する場合もL9保持後のI1/L2/L7追加・lock upgradeは禁止する設計の整合が要る。refresh release等のstate単体updateも別途確認。今回live並行試験は未実施、静的ロック順と既存runnerの構造による評価。L1–L9全統合の無deadlock保証は未検証。

## 6. Xアクセス期限切れの扱い

G4 002:18–19,111–127はexpired access単独を拒否しない。X 003:266–273もaccess expiryを返さない。既存の実refresh writerは F/x-test-post/vault_account_auth.ts:149–172,192–223（期限時proactive / 401時reactive、最大1度、受理済writeを再送しない）。F/_shared/x_refresh_db_profile_fence.ts:25–32,62以降の007 precheckをpersonalのbegin前に使う。F/_shared/x_v2_account_refresh.ts:163–224はsingle-flight lease→provider→commit/releaseの共通処理。M/20260925140000:139–164,172–213,231–299のlegacy RPCはscheduled_post_idと既存post attemptに拘束されており、AI開始台帳とは結線されていない（F/x-test-post/vault_account_auth.ts:275–320）。

F/_shared/postona_reservations/single_post.ts:237–272と C/postona_g4_credential_verdict/x_send_credential_source.ts:55–74はgeneration-bound send sourceを用いる。期限切れを更新する入口は現行AI v2 SQLには無い。M3で実送信に進む前、AI専用の正規refresh eligibilityをG4の担当と決定する必要がある。既存legacy post用RPCをそのまま流用したり、開始済み・credential_issued後の暗黙再投稿を実施しない。未知期限・期限間近・refresh失敗でどう停止し次回計画に戻すかを決める。007のP0 ACL不整合の解消が先決。

## 7. 拒否分類

05_g4.sql:19–25は固定拒否、49–50/88–89はsource failureをCREDENTIAL_SOURCE_NOT_READYに集約。既存の台帳は04_g3.sql:379–420で発行前拒否をnot_sent・failed、X quota releaseへ結ぶ。codeの表現は設計で確定する。

| 理由 | 利用者への説明・対応候補 |
|---|---|
| NOT_CONNECTED / DISCONNECTED / NOT_BOUND / NOT_VERIFIED / LINEAGE_UNKNOWN | SNS未接続または認証未完了。接続確認。 |
| CONNECT_PENDING / REFRESH_IN_PROGRESS / CREDENTIAL_BUSY | 接続更新/処理中。再処理可否は発行前と確認できる場合のみ。 |
| REAUTH_REQUIRED / REFRESH_UNCERTAIN / CREDENTIAL_EXPIRED | SNS再認証・接続状態の確認。uncertainは自動再試行不可。 |
| STOPPED_AFTER_START / PUBLISH_DISABLED / PUBLISH_AUTHORITY_REVOKED | 投稿停止または許可取消。停止を尊重。 |
| SERVICE_NOT_ACTIVE / SERVICE_GENERATION_CHANGED / CREDENTIAL_GENERATION_CHANGED | 契約・接続変更。旧同意を再利用しない。 |
| DB_PROFILE_MISMATCH / GENERATION_UNKNOWN / CREDENTIAL_REF_ALIASED / REF_SHARED / REF_PURPOSE / UNREADABLE / UNAVAILABLE | 内部の安全停止・整合性異常。利用者へは安全な定型案内、管理側は固定codeだけ保持。 |
| START_NOT_ACTIVE / CREDENTIAL_ALREADY_ISSUED / LEASE_TOO_SHORT | 古い/重複/期限切れのattempt。再発行や再投稿を防ぐ。 |

内部秘匿情報・DB例外本文・参照値を返さない。発行前の拒否と発行後のuncertainは状態として分離する。

## 設計責任者への質問

1. 006のowner-only profile pinとM2 06のrole grantsをどう整合するか。G4 007/014に波及するので個別にレビューする。
2. Threadsの2a-2 publish_enabled=false制約を維持して、AI同意/stop・provider許諾をどの条件で判断するか。
3. X publish_enabledとpublish authority、Threadsの期限余裕・custody時刻・他account共有・名前/形式の責務をどの段階に置くか。
4. Threads手動002とrotation/digest/read 004/005の別候補を統合する順・owner境界は何か。
5. X期限切れ時のAI用refresh入口・開始前のlease・確定失敗/uncertain・refresh_generation照合方針は何か。
6. L9後に世代が動いた場合の最終send契約と、正規writer外の変更をどう排除・検出するか。並行テストのownerと範囲。
7. 固定拒否codeの分類、一時拒否の再計画可否、ユーザー向け表示、quota解除の範囲。
8. 015〜018や実refresh/rotation候補まで統合する別stageをいつ行うか。今回のworldはM2f調査用。

## 安全・実証範囲

既存候補SQLの変更0。本番/共有DB、実Vault/トークン、実SNS、OAuth通信、有料API、push、PR、merge、deploy、Issue本文変更0。PG17 Unix socketのみ。fixtureはtransaction rollback、up/downは既存スクリプト、schema/roles/databases dump比較。RESULT.jsonに個別stage記録と専用クラスタの破棄記録。3回目・最終4回目でG4/G3/M2のapply/downとschema/roles/databases差分0を確認。初回のfixture不足と2回目のM2後precheck拒否で停止したクラスタも破棄済み。最終runはPG17.11、93/93段階PASS、baseline.diff 0 bytes。合成手動claimに対する既存003はM2前にVERIFIED（codeのみ確認）、不在claimは前後ともCLAIM_INVALID。Threadsのフラグをtrueにすると既存CHECKにより拒否される。owner-boundary markerはPASS。

NOT_RUN: 実Vault/GoTrue・OAuth/SNS/refresh provider、TCP、実製品の新しい資格取得元、M2fの実credential発行、rotation候補004/005の組み合わせ、実並行race、M3/015–018統合。すべて調査範囲外か未設計。旧候補のtest suite全回帰は今回の指定試験外。

### 再実行
このディレクトリで `/usr/bin/python3 -I -B run-survey.py <M2f worktree> <H3 worktree>`。H3のrun.py/world.pyの内容を固定commitと比較し、manifestの全SQLをSHA256照合する。pg_ctlは専用Unix socketでのみ起動する。proof.sqlとowner-boundary-proof.sqlはいずれもBEGIN/ROLLBACK内の合成試験で、製品SQLではない。
