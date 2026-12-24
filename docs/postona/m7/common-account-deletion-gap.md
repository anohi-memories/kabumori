# 共通アカウント削除の公開前に必要なこと

H2 第19件 / 設計70 §6 / 2026-12-24。候補 ec7d2ca8 の静的調査。以下のSQL名はリポジトリの定義。適用・配備・外部設定の現物は未確認。公開判定は **NO_GO**。

## 今の入口と処理順

退会画面で「共通IDを削除」を選んでも、現行候補の門では本人確認後に 409 COMMON_ACCOUNT_DELETION_UNAVAILABLE で止まる。サービスを途中まで消してからこの拒否を返す経路にはしない。かぶモリだけの利用終了、POSTONAだけの利用終了、ログインまで含む全削除は別の契約。

かぶモリの src/lib/account-deletion.ts:145–159,270–281 は preview と再認証の後に account-delete を呼ぶ。apps/social-mobile/src/domain/account-deletion.ts:11 の従来画面は social-mobile-account-delete を指す。そちらのログインも消す分岐を残したまま共通経路の完了を保証できない。旧端末・直接呼び出しもサーバーで拒否または一本化する必要がある。

以下は開放後に走る候補の順序。実アダプタがあることと、外部の処理が実証されたことを区別する。根拠は supabase/functions/account-delete/{http.ts:120–227,lifecycle_logic.ts:658–698,847–1128}、supabase/migrations/20261001150000_common_account_lifecycle_foundation.sql（以下「基礎」）、20261009120000_common_account_deletion_completion.sql（「完了」）。

1. 本人トークンから利用者・連携先を確定。確認文、直近の再認証、プレビュー時の版、未確認の外部認可への同意を検査。公開可否、対象サービス、管理者・ロック・他者の作業領域・未登録データ、Apple要否を確認。Xがログインも消す範囲なら停止。
2. begin → claim。版が変われば再確認。処理IDと所有期限を持ち、更新に失敗した担当は止まる。実行中の外部操作が未確定なら再照合する。期限切れだけで成功としない。
3. POSTONAの利用終了を内側の所有権で進める。投稿・更新を止め、登録済みプロバイダの清掃、Xの social_only 経路、未確認件数と証跡集合の保存・照合、postona_ai_service_end_erase、finish_owned_service_deletion。Threadsのローカル消去と外部認可の残存可能性を別に伝える。未登録・終了済みでも残った接続を再確認。投稿中や資格更新中は待つ。素材・共通AI・端末の消去証明はここにない。
4. withdraw_kabumori_service、全サービス終了の再確認。global logout と記録、必要ならApple取消。Storageを列挙してAPIで削除し、空を確認。各段階で所有権を確認する。発行済みJWTは有効期限まで使える前提。
5. prepare → Storage再照合 → prepare再実行 → managed_auth_delete の意図を記録。ここで門と必須条件を再判定。Auth Admin APIでログインを削除し、結果不明なら存在を読み戻す。complete_common_account_deletion がログイン不在、実行記録、必要な確認記録、残存を照合。遅れたStorage書き込みは再清掃と再検証。Authが消えた後の不明状態は運営が引き取る。

### 公開を止めている条件

「完了」176–188 の private.account_lifecycle_release_gates は managed_auth_delete = blocked 固定、理由 IDENTITY_CHANGE_FENCE_MISSING。CHECKで open が禁止されている。Edgeの事前確認と削除直前のDB判定が両方ある。基礎の auth_delete_guard は shadow。現在の端末から設定を一つ変えるだけで開く門ではない。

最終確認とAuth削除の間にApple等の本人情報が追加されると、必要な取消を見逃したまま連鎖削除できる。新規ログイン・既存IDの追加や解除・再発行・古いJWTによる書戻し・別の管理削除を止める仕組みが必要。DB内のロックと事後チェックだけではこの隙間を覆えない。既存のサービス書込ガードと再登録時のセッション検査もAuthそのものの変更を止めない。docs/common-account/phase3b-identity-writer-fence-feasibility.md §§3,5,8、phase7-release-preflight.md §8、phase8-integrated-security.md §7 参照。

公開条件の案は、全経路の書込停止、既存利用者と権利の対応確認、新規の必須確認項目をDBのprepare・complete双方へ登録、Auth側の排他と解除手順の実証、失敗時の再開担当の確定。使い捨ての管理環境で同時ID連携・Apple・残存JWT・Storage・管理API応答喪失を確認する。実証と独立レビューの後、専用の承認済みmigrationでだけ制約とガードを変更する。欠落・照会不可・新しい未対応の連携先は閉じる。今回の調査で開放はしていない。

## データ別の現状と不足

### 共通AIの処理記録と会計

候補RPCはある。account-deleteからの接続は見つからない。postona_ai_service_end_erase はAI投稿側の行を消すが、共通の消費記録や会計の元IDまで消さない。SQL 16 の generation_ledger_recover_v2 は POSTONA自動生成の期限切れ予約を解放し、送信から15分経過した未確定分を上限額で確定する。本人全体の仮名化を担わない。

**提案する呼出し場所**　共通削除の開始で両サービスの新しい予約・取得を止め、POSTONA終了と withdraw_kabumori の後、Authと本人IDを失う前に、所有権つきの専用工程を設ける。専用ブランドの参照はworkspaceが消える前に本人専用と検証し、再開時も同じ範囲を証明できるようにする。退会途中の通常書込を止めたまま、既存処理の確定・台帳回復のみ許す。

1. 新規処理との競合を防ぎ、利用者単位・対象ブランド単位で進行中を検査。acquired は完了・適切な回復を待つ。reserved / sent は実処理結果か既定の回復で精算する。送信不明を無料扱いにせず、期限前の強制削除もしない。
2. 所有権を検査したサーバー側で ai_calls_forget_user。consumer_calls の本人分を消し、予約は残す。該当時だけ ai_calls_forget_system_brand を使う。system 行は user_id で見えず、共有ブランドに適用すると他人の記録まで消す。ブランドだけの処理も再検査する。
3. ai_ledger_erase_user を実行。予約・使用イベント・予算枠・個人ポリシーを新しい仮名に付け替え、本人ポリシーを無効化・改名・注記消去する。費用と利用実績は保持する。call残り、未確定費用、他人のポリシー内の本人記述、名前衝突は完了させない。READ COMMITTED、既存ロック、非公開権限を守る。
4. ai_ledger_user_footprint の予約・イベント・予算枠・ポリシー・記述・呼出し・該当ブランド件数を再検査。元IDに戻る行がないことを確認してから記録し、Auth直前にも再検査する。停止後は所有権を取り直し、現在値から未了部分だけ再開。応答喪失時は再課金や再生成を行わず、残存照会を先行。新規書込み防止がないとRPC内のロック終了後に復活し得る。

これは共通退会だけの案。本人全体のRPCはかぶモリの同一ID分にも作用する。POSTONAだけ退会する場合に呼ぶとかぶモリ側の呼出し記録・本人予算も消える。逆も同様。部分終了には対象アプリだけの方針が要る。利用履歴、共通予算の再登録悪用対策、利用者以外の監査文言は別に決める。

根拠：20261017150000_ai_ledger_user_erasure.sql:185–353、20261020154536_ai_calls_owner_held_rc_guard.sql:329–352（forget_userの現定義）、supabase/candidates/postona_ai_v2/16_m7_generation_ledger.sql、docs/postona/m7/deletion-remainders.md §4。

### Apple、素材BOX、かぶモリ、端末、ログイン

| 対象 | 実装済みの範囲 | 公開までの不足と外部前提 |
|---|---|---|
| Apple | apple_outcome.ts はコード交換、本人のApple subject照合、認可の失効を行う。実行意図と結果を永続化し、結果不明時は自動再試行しない。 | かぶモリはAppleの再認証コードを渡せず、必要時は画面で停止。POSTONA側の従来のApple再認証を共通手順に接続し、設定・対象client・実機動作を確認する。交換後の通信断は証拠を確認した運営者が resolve_common_account_deletion_external_step で確定する。署名設定、取消の外部検証、権限を分けた手順書が必要。 |
| 素材BOX | Storage所有者で列挙しAPIで消し再確認する共通処理がある。本人所有bucketや読取不能は停止。 | postona-media の final/staging、所有者欄が空の物、遅れて到着するupload、private.postona_media_assets の削除まで保証しない。本人の専用領域と操作権を別に照合し、書込停止→Storage APIで削除→再列挙→メタデータ消去。別人の物や共有素材は削除しない。Storage権限・保持期限・遅延再掃除の運用を検証。 |
| かぶモリ | withdraw_kabumori_service は profiles を削除し、追跡銘柄、通知条件・カテゴリ、通知、device_push_tokens、個別レポートを外部キー連鎖で削除。単体終了はログインと他サービスを保持する。 | 適用先の全子表・後発の配信記録・ID配列やジョブ・外部連携を棚卸しし、送信停止と残存0を確認。管理者・他者と共有する領域・未登録の残りは先に運営判断。完了検証の既存対象にはAI台帳・素材専用表・POSTONA端末表の全件検査がない。 |
| 通知端末 | かぶモリは上記CASCADE。POSTONAの候補は失効済みセッション・世代違い・削除中等で送信を防ぎ、private.postona_push_devices_purge() が無効化してトークンと証明を消す。 | 期限掃除と退会の同期完了は別。配信直前に資格を再照合し、active/pending、端末行、token_claims、on_grants、停止用記録を点検する。本人の実トークンを先に無効化し、同じ端末の別利用者を巻き込まない。既に外部キューへ渡した通知、端末内の許可・キャッシュの扱いと定期清掃の実稼働は要確認。 |
| 共通ログイン | Admin APIで消して、失敗・404は再読。Auth連鎖後のlogin_removedと検証済みcompletedを区別する。 | ID追加の排他、古いセッションからの再作成拒否、既存の別削除入口の統合が前提。セッション取消後や削除後に応答が消えると本人が再ログインできない場合がある。本人確認済みの運営者が同じ操作を再照合し、未検証を成功表示しない導線が必要。 |

根拠：基礎154–205,565–620,1083–1096、完了466–499,508–667、20260903160000_add_device_push_tokens.sql:3–6、20261012100000_market_report_broadcast_push_v1.sql:39–46,147–156、src/lib/account-deletion.ts:154–158、apps/social-mobile/src/domain/account-deletion.ts:11,95–116、supabase/functions/account-delete/{apple_outcome.ts:53–108,http.ts:154–214,provider_registry.ts}、supabase/candidates/{postona_personal_media_box/001_media_box.sql:128–156,496–534,579–614,postona_push_devices/001_push_devices.sql:228–291,944–998}。実環境の設定は未確認。

## 残す記録と期限

- private.account_lifecycle_operations は操作ID・本人のハッシュ・工程・時刻・確認結果と固定理由を保持し、ログイン消滅時に user_id を外す。照合のために残る識別情報であり、保存期限を90日とは断定できない。Xの操作監査・照合記録も別契約。保持期間、閲覧者、保留の解除と期限清掃の責任者を決める。解決前の意図は一律消去しない。基礎255–287,854–883、完了577–604、20261015120000_common_account_x_unconfirmed_snapshot_record.sql。
- postona_ai.unconfirmed_posts_v2 は結果不明の予約・該当するThreads即時投稿の削除時に、予約ID・provider・本人ハッシュ・由来・時刻・結果コード等を90日保持する。本文・資格情報を入れない。本人を照合できるためアクセスを限定する。SQL 10/17/18 の件数は期限後除外。期限後の物理削除はmaintenanceの postona_resv_worker が unconfirmed_purge_v2 を呼ぶ。出荷時の起動フラグは閉じているため、実行担当・滞留監視・障害時の再開を公開条件にする。X側の未確認投稿の集合とACKは別管理で、同じ期限を自動適用しない。
- POSTONA端末は候補のpurge実行時に失効行を30日超で削除し、token claim はアカウント消失または非activeで更新後180日超、再有効化許可は失効・共通行消失で削除する。実トークンは無効化時に消す。運用担当による定期実行と削除後の残存確認が必要。共通AIの費用記録は仮名化後も残る。保存根拠と期限は記録別に合意し、終了条件に含める。

## 実装順の提案

| 順 | 規模 | 作業と主な変更候補 | 必要な許可 |
|---|---|---|---|
| 1 | 大 | 公開は閉じたまま、本人情報・セッション・旧経路・削除中の新規書込みを止める仕様を固定。account-delete/lifecycle_logic.ts、social-mobile-account-delete、基礎と完了の後続SQL、Auth統合試験 | 共通認証担当・Auth管理者・使い捨て管理環境の別承認 |
| 2 | 中 | account-delete、共通台帳と呼出し記録用の所有権付きRPC候補、残存検査・再開試験。サービス終了とログイン削除を分離 | 共通AI担当・共通DB担当。会計と個人情報の保持方針 |
| 3 | 中 | 素材BOXの所有範囲・遅延upload・再清掃をSQLとEdgeで確認。postona_personal_media_box と account-delete | 素材担当・Storage管理者、破棄対象の承認 |
| 4 | 中 | かぶモリのprofiles配下と追加データ、postona_push_devices の失効・purge、配信直前の拒否を統合 | かぶモリ・通知担当、保存期限と定期実行の承認 |
| 5 | 大 | Appleの再認証と結果不明の運用、両アプリの削除画面。apple_outcome.ts、src/lib/account-deletion.ts、apps/social-mobile/src/domain/account-deletion.ts | Apple担当・アプリ担当、専用実機と外部取消検証の別許可 |
| 6 | 小 | 証跡の保管期限、未完了操作の担当、残存・最古未掃除時刻を確認する運用手順書 | 保管責任者と運用者。定期処理の有効化は別審査 |
| 7 | 大 | 失敗・並行・再開・全残存・ACL・復元の統合検証後、正式な後続migrationと関数・旧クライアントの切替を一体審査 | 設計責任者と利用者の公開承認。機能別の本番DB・Auth・Edge権限 |

## 決めてほしいこと

1. 退会後に本人が再開できない場合、誰が本人確認とApple・Authの結果照合を担当するか。
2. Apple利用者の共通削除を両アプリで受けるか、再認証可能な専用経路へ案内するか。
3. サービス単独終了でどの範囲まで台帳を仮名化するか。素材と端末の削除完了期限をどうするか。
4. 実行記録と未確認投稿の証跡は、だれがどれだけ保持し、どの周期で期限超過を確認するか。
5. Authの排他を確認する隔離プロジェクトと、旧削除経路を止める順番を承認できるか。
