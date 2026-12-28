# H1 第31件　担当交代と消去の境界

対象は設計102と第30件B3。合成PG17専用。設計と試験の順を分け、[第30件の期待表](../deletion-retry/EXPECTED.md) をそのまま使う。SQL24適用前の呼出し契約は次の通り。

## A1　サーバーが消去・停止する箇所

入口は [ライフサイクル](../../../../supabase/functions/account-delete/lifecycle_logic.ts)、[Threads](../../../../supabase/functions/_shared/social/threads_provider_cleanup.ts)、[Xの削除](../../../../supabase/functions/social-mobile-account-delete/delete_logic.ts)。行番号は取り込み直後のもの。担当の印は操作の取得時に返るlease。本人の認証、同意、予約番号、結果の集合の印とは区別する。「同一」はDBの状態確認と対象の変更が同じ取引で行われるかを示す。外部への要求はDBと同じ取引には入らない。

| 経路と関数（publicを省略） | 渡す担当の印 | DBでの確認 | 同一 | 第31件の判断 |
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
| withdraw_kabumori_service（単独・共通） | どちらも本人だけ | 単独手続は開始、プロフィール消去、終了が1取引。共通経路の親担当の確認は直前の別RPC | 単独は一括、共通の親担当の照合は別 | 共通経路に親担当の照合が必要。単独との契約は下記を参照 |
| common_account_ai_ledger_erase | 共通操作と印 | 操作行ロック、本人・種別・印・進行状態・実時刻、利用終了と作業場所の確認 | はい | SQL19を維持 |
| set_owned_common_account_deletion_checkpoint / prepare_owned_common_account_auth_delete | 共通操作と印 | 現担当の操作と各工程の準備を照合 | 各RPC内 | 維持 |
| begin_common_account_deletion_external_step / settle_common_account_deletion_external_step | 共通操作と印 | 対象の外部処理の意図と結果を記録 | 記録のみ | 外部送信と区別し維持 |
| complete_common_account_deletion | 操作番号、本人。印なし | ログイン消失後の操作をロックし、消失・削除意図・残件を照合 | はい | 削除結果の確定。新たな実消去なし |
| X・Appleの失効、セッション失効、Storageオブジェクトと管理Authの削除 | X独自の印／共通担当をDB側で使用。外部には渡さない | 直前の担当確認、結果記録または外部工程の開始記録 | いいえ | 今回のローカルDB消去の対象外。外部処理の原子性は主張しない |

## A2　対象と引数

- SQL18で置換されたThreadsとAIの2件を、操作番号と担当印のあるRPCに切り替える。旧1引数版は service_role からの実行を停止。新RPCの欠落時は終了を中止する。新旧サーバーの混在を安全側に倒す。24は22までと既存の前提に依存し、23を参照しない。取り外す時は新しい入口を閉じて以前の権限へ戻す。
- 単独は x_autopost のサービス操作と担当印。共通削除からそのサービスを終了する処理は、子の操作と担当印に加えて共通の親の操作と担当印も確認する。サービスを登録していない、または終了済みで残ったThreadsを整理する場合だけ、進行中の共通削除の担当を使う。片方の引数が欠けた場合、別経路への切替はしない。
- 本人、種別、利用状態、操作番号、進行中の状態、担当印、有効期限を照合する。操作行の待機を終えた後の実時刻で判定する。各消去の直前にも確認し、期限が切れていれば同じ取引内の途中変更を取り消す。担当不一致は `LEASE_NOT_HELD`。連携の更新中、投稿中、予約残存、消去結果不明といった既存の回答を保つ。印はサーバーからDBだけへ渡し、応答・記録には載せない。

### 共通経路で合意が必要な境界

`supabase/functions/account-delete/lifecycle_logic.ts` の単独の利用終了と共通削除は、同じ `withdraw_kabumori_service(uuid)` を使う。共通経路では親担当の更新の次にこの関数を呼ぶ。基盤SQLの単独処理が内部で作る操作番号は、共通削除の親の担当を証明しない。この関数の契約変更は単独終了にも影響する。

- **案1（推奨）** 第31件にこの関数の共通削除経路も含める。共通削除では親の操作番号と担当印を消去の取引内で確かめ、単独終了は共通削除中でないことを同じ取引で確かめること。本人だけの旧入口を service_role から閉じる時は、単独終了の入口と既存の共通基盤試験も一緒に切り替える。
- **案2** SQL24を設計102で挙げた2関数に限る。この場合は共有の単独終了契約を維持し、共通削除内での他サービスの終了を別件にする。第31件が保証する範囲をThreadsとAIに限定する。共通削除全体の担当保護はその別件が済むまで保留する。

## A3　ロックと交代

**ログイン → アカウント → 利用状態 → 操作 → 作業場所**。ログイン行と共通アカウントは既存のライフサイクル関数で、次に利用権、共通の親操作があれば親、最後に対象のサービス操作をロックする。同じ本人に必要な行だけを対象にする。作業場所のロックと連携・予約の行ロックはその後。期限は取引開始時刻ではなく、ロック待ちの後に clock_timestamp() で確認する。担当照合から消去、検算、コミットまでの間は操作行のロックを解かない。後続の取得はこの取引を待つ。

根拠となる分岐は supabase/functions/account-delete/lifecycle_logic.ts の単独終了（720行付近）と共通削除（984行付近）。共通基盤の `supabase/migrations/20261001150000_common_account_lifecycle_foundation.sql` 1083–1095行で同じ関数がプロフィールを消し、1497行で service_role に実行が許される。既存の共通基盤試験 `supabase/tests/common_account_core_fence_behavior.sql` と `supabase/tests/common_account_deletion_completion_behavior.sql` でも本人のみの呼出しを利用している。

## 導入・検証の条件

固定した第30件の表、2つの経路の中断8件、拒否・交代・同時開始・残件・他人の不変を再使用する。ThreadsとAIそれぞれで交代が消去前、消去中、消去後の3条件。期限内の後任だけが続行でき、消去中は後任が待つことを別接続で確かめる。旧形の拒否、導入・取り外し・再導入、既知の担当条件ごとの回帰、指定のサーバー試験も対象。
PG17は合成専用。W-G4Rの59は原本を編集せず、現行のThreads予約007を指定のSHA256と照合して試験に使う。実サービス、本番と外部通信は対象外。
