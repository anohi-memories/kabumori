# H1 第31件　担当交代と消去の境界

対象は設計102・103と第30件B3。合成PG17専用。設計と試験の順を分け、[第30件の期待表](../deletion-retry/EXPECTED.md) をそのまま使う。SQL24適用前の呼出し契約は次の通り。

## A1　サーバーが消去・停止する箇所

入口は [ライフサイクル](../../../../supabase/functions/account-delete/lifecycle_logic.ts)、[Threads](../../../../supabase/functions/_shared/social/threads_provider_cleanup.ts)、[Xの削除](../../../../supabase/functions/social-mobile-account-delete/delete_logic.ts)。行番号は取り込み直後のもの。担当の印は操作の取得時に返るlease。本人の認証、同意、予約番号、結果の集合の印とは区別する。「同一」はDBの状態確認と対象の変更が同じ取引で行われるかを示す。外部への要求はDBと同じ取引には入らない。

| 経路と関数（publicを省略） | 渡す担当の印 | DBでの確認 | 同一 | 第32件の判断 |
|---|---|---|---|---|
| 共通 begin_common_account_deletion / 単独・共通 begin_service_deletion | 開始前のためなし | 前者は本人・利用版、後者は利用権と進行中の操作を照合 | はい | 開始を直列化。消去前の担当取得と区別し維持 |
| Threads cleanup_threads_provider_footprint（利用終了、共通内の子、終了済み等で残った接続の共通側処理） | 本人だけ。前後でサーバーが照合 | だれかの有効な担当と処理状態。作業場所のロック後も呼出者の担当と照合できない | 呼出者の照合なし | **24で変更** |
| 担当の取得・延長・解放（claim / renew / release の service_deletion と common_account_deletion） | 取得時は操作番号、共通の親があれば親の印。延長・解放は自分の印 | 操作単位で取得を直列化。延長・解放は印を照合 | はい | 担当管理を維持 |
| X social_mobile_account_deletion_acquire / release | X操作を取得・返却 | その人のX削除行で取得を直列化し返却を照合 | はい | X専用の所有単位を維持 |
| X social_mobile_account_deletion_stop_x | Xの印 | holdで本人と担当、期限を照合。実時刻でも再確認 | はい | 維持 |
| X social_mobile_account_deletion_credentials / mark_x_revoked / mark_apple_revoked | Xの印 | holdと確定記録。外部の応答をDBへ記録 | DB内のみ | 維持 |
| X social_mobile_account_deletion_purge / finalize | Xの印 | 本人のX削除行をhold。連携行の消去、終了確定を各RPC内で直列化 | 各RPC内 | 維持。ここではログインを残す範囲のみ |
| social_mobile_account_deletion_x_unconfirmed_ack | 対象集合の印。担当印なし | 記録済みの結果不明分と同一集合を照合し、確認票を保存 | はい | 確認済み証跡の整理。担当の変更とは独立 |
| AI postona_ai_service_end_erase（単独・共通内） | 本人だけ。サーバーで直前に更新 | ライフサイクルのロックと担当の存在。呼出者と対応しない | 呼出者の照合なし | **24で変更** |
| AI内部の service_end_stop_v2 / service_end_g3_v2 / service_end_g5_v2、更新中の処理の整理、証跡トリガー | 外側の取引に従う | 外側RPCのロックを保持。予約・更新・消し残りを検査する | はい | 内部の判定と証跡を維持 |
| record_owned_service_deletion_provider_result / acknowledge_owned_remote_unverified / record_owned_service_deletion_reconciliation / record_owned_service_deletion_x_unconfirmed / finish_owned_service_deletion | サービスの操作と印 | 本人・対象サービス・担当・状態と期限を照合し終了を確定 | はい | 維持 |
| withdraw_kabumori_service（単独・共通） | どちらも本人だけ | 単独手続は開始、プロフィール消去、終了が1取引。共通経路の親担当の確認は直前の別RPC | 単独は一括、共通の親担当の照合は別 | 単独は維持。共通は親担当を照合する専用関数から呼ぶ |
| common_account_ai_ledger_erase | 共通操作と印 | 操作行ロック、本人・種別・印・進行状態・実時刻、利用終了と作業場所の確認 | はい | SQL19を維持 |
| set_owned_common_account_deletion_checkpoint / prepare_owned_common_account_auth_delete | 共通操作と印 | 現担当の操作と各工程の準備を照合 | 各RPC内 | 維持 |
| begin_common_account_deletion_external_step / settle_common_account_deletion_external_step | 共通操作と印 | 対象の外部処理の意図と結果を記録 | 記録のみ | 外部送信と区別し維持 |
| complete_common_account_deletion | 操作番号、本人。印なし | ログイン消失後の操作をロックし、消失・削除意図・残件を照合 | はい | 削除結果の確定。新たな実消去なし |
| X・Appleの失効、セッション失効、Storageオブジェクトと管理Authの削除 | X独自の印／共通担当をDB側で使用。外部には渡さない | 直前の担当確認、結果記録または外部工程の開始記録 | いいえ | 今回のローカルDB消去の対象外。外部処理の原子性は主張しない |

## A2　対象と引数

- SQL18で置換されたThreadsとAIの2件を、操作番号と担当印のあるRPCに切り替える。旧1引数版は service_role からの実行を停止。新RPCの欠落時は終了を中止する。新旧サーバーの混在を安全側に倒す。24は22までと既存の前提に依存し、23を参照しない。取り外す時は新しい入口を閉じて以前の権限へ戻す。
- 単独は x_autopost のサービス操作と担当印。共通削除からそのサービスを終了する処理は、子の操作と担当印に加えて共通の親の操作と担当印も確認する。サービスを登録していない、または終了済みで残ったThreadsを整理する場合だけ、進行中の共通削除の担当を使う。片方の引数が欠けた場合、別経路への切替はしない。
- 本人、種別、利用状態、操作番号、進行中の状態、担当印、有効期限を照合する。操作行の待機を終えた後の実時刻で判定する。各消去の直前にも確認し、期限が切れていれば同じ取引内の途中変更を取り消す。担当不一致は `LEASE_NOT_HELD`。連携の更新中、投稿中、予約残存、消去結果不明といった既存の回答を保つ。印はサーバーからDBだけへ渡し、応答・記録には載せない。

### 設計103で決定した境界（案3）

- 単独の利用終了は `withdraw_kabumori_service(uuid)` を今まで通り使う。引数・本体・実行権限・基盤試験は維持する。
- 共通削除には `withdraw_owned_kabumori_service(uuid,uuid,uuid)` を追加する。本人、共通操作番号、担当印を受け、共通削除中の本人の操作と期限をロック下で照合する。同じ取引で単独関数を呼び、応答と担当を再確認する。担当交代、期限切れ、取りやめ、完了時には変更を残さず `LEASE_NOT_HELD` を返す。共通サーバーは新形がなければ停止する。
- 単独終了と共通削除を本人がほぼ同時に頼んだ時、単独終了が先に進むことがある。設計103に従ってこの挙動を維持する。
- SQL24で閉じる旧1引数版はThreads・AIの2件。共通削除内のサービス終了は親と子の両方を確認し、親単独で動く経路を子の省略には使わない。

## A3　ロックと交代

**ログイン → アカウント → 利用状態 → 操作 → 作業場所**。ログイン行と共通アカウントは既存のライフサイクル関数で、次に利用権、共通の親操作があれば親、最後に対象のサービス操作をロックする。同じ本人に必要な行だけを対象にする。作業場所のロックと連携・予約の行ロックはその後。期限は取引開始時刻ではなく、ロック待ちの後に clock_timestamp() で確認する。担当照合から消去、検算、コミットまでの間は操作行のロックを解かない。後続の取得はこの取引を待つ。


## 導入・検証の条件

固定した第30件の表、2つの経路の中断8件、拒否・交代・同時開始・残件・他人の不変を再使用する。ThreadsとAIそれぞれで交代が消去前、消去中、消去後の3条件。期限内の後任だけが続行でき、消去中は後任が待つことを別接続で確かめる。旧形の拒否、導入・取り外し・再導入、既知の担当条件ごとの回帰、指定のサーバー試験も対象。
PG17は合成専用。W-G4Rの59は原本を編集せず、現行のThreads予約007を指定のSHA256と照合して試験に使う。実サービス、本番と外部通信は対象外。
