# POSTONA M6｜Threads長期トークン期限の調査

2026-12-23 JST、H2 `postona-h2-maintenance-20261223-06`、設計39 §4。ソースと公開資料の調査。実装・実認可・実トークン・provider API実行なし。production NO_GO。

## 1. 公式仕様と既存設計との差

Metaの [Threads long-lived access tokens](https://developers.facebook.com/documentation/threads/get-started/long-lived-tokens) と [公式Postmanコレクション](https://www.postman.com/meta/threads/documentation/dht3nzz/threads-api) を2026-12-23に読んだ。

- 短期トークンは1時間、長期トークンは60日。発行後24時間以上で有効期限内かつ `threads_basic` の許可があるときに延長可能。延長で新たな60日の有効期間になる。
- 延長はGET `/refresh_access_token`、`grant_type=th_refresh_token` と有効な長期トークン。応答の `expires_in` から実期限を計算する。失効したものの延長はできない。
- **権限付与は別に90日間。公開プロフィールでは延長が権限付与の期限も更新するが、非公開プロフィールでは更新されないため本人の再認可が必要。** 60日の更新だけで無期限運用できるとは限らない。
- 今の公式ページの例は `graph.threads.com`。Metaの公式Postman例は `graph.threads.net`、既存コードも後者を固定。ホストは次工程で公式の互換性を確認して固定し、リダイレクトを追わない。
- トークンの文字列が更新で変わるか・旧文字列が無効になるか、通信結果不明時の再呼び出しの安全性は、この資料で確定できない。既存のエラー分類も設計上の仮定を含む。

## 2. 今のコードでできること

| 項目 | 確認したソース・結果 |
|---|---|
| 接続時の期限 | `supabase/candidates/postona_threads_auth_runtime/runtime.ts` が交換応答の期限を保存用の `tokenExpiresAt` に渡す。 |
| 保存 | `supabase/candidates/postona_threads_publish/threads_credential_custody_candidate.sql` の `public.threads_account_credential_custody`（`social_account_id`, `vault_secret_id`, `expires_at`, `recorded_at`, `recorded_by`）。`record_threads_credential_custody` は接続を確定した同一取引内、(現在, 現在+61日]。`threads_account_credential_expires_at` は確認時刻・対応する資格参照が一致する場合のみ期限を返す。`recorded_at` は確定記録時刻であり、Metaの発行時刻そのものではない。 |
| 送信前の期限 | `postona_g4_credential_verdict/001_threads_publish_credential_verdict.sql` は期限切れを拒否。`postona_ai_v2/08_m2f_credential_source.sql` も期限不明または残り5分以下なら `CREDENTIAL_EXPIRED` で資格を渡さない。 |
| 既存延長部品 | `_shared/social/threads_token_refresh.ts` は既定OFF。14日前から延長、24時間未満は見送り。`RefreshStore` のclaim/commit（比較交換）/要再接続/releaseを抽象化し、通信を注入する。入口からのimportも定時実行も確認できない。 |
| SQL候補 | `threads_credential_rotation_candidate.sql` はアカウント単位最大60秒のリース、owner・サービス・資格版・期限・手動投稿の進行中を確認し、rotate時に再照合する。Vaultと期限の原子的更新は別途必要。`postona_threads_rotation_lease_invalidation/001_rotation_lease_invalidation.sql` は記録時刻衝突で古いrefreshが新しい接続を上書きする問題の修正候補。どちらも現行M5のW-G4R manifestには含まれない。 |
| 現行自動送信との競合 | G4の現行verdictはThreads refresh leaseを確認しない。`REFRESH_IN_PROGRESS` は予約コードのまま。既存手動予約候補にはrefresh_in_progress確認があるが、AIの `start_v2` / 資格発行 / `publish_check_v2` とすべての手動公開経路へ統一的なリース柵が必要。既存rotation候補だけでは穴が残る。 |
| 画面 | `apps/social-mobile/src/domain/threads-connect.ts` は接続済み以外で再接続案内へ。`features/reservations/x-write-view.ts` はThreadsの接続記録がconnectedなら「接続済み」と表示。現在の期限/RPC verdictと画面の連携は未完成。 |

## 3. 推薦するM6構成（設計案1つ）

XのM2gと同じ独立したレーン・DBの狭い操作だけを公開する方式を採用し、Threads固有のトークン契約は既存の `threads_token_refresh.ts` を再利用する。

1. 1日1回の独立したrefresh入口。初期は静的OFF。対象は有効なサービス・本人の接続・`threads_basic` を満たす、有効期限14日以内の資格。発行・更新の信頼できる時刻を別途確認し、24時間条件を満たすこと。公開/非公開と権限付与期限の扱いも別に設計する。期限不明は安全に保留し観測する。
2. 既存M2gのclaim→通信→commit / release→sweepを参考に、アカウント・接続世代に結び付いた専用リースを採用。クレデンシャルの直接閲覧権をworkerに配らず、専用の最小権限関数で認可・期限・サービス・本人を再検証する。既存refreshリースの時刻衝突保護を取り込み、資格版は再接続と通常延長で区別する。SQLは別TASKで設計・権限レビューする。
3. 同じアカウントの別refresh・手動/予約/AI投稿が進行中なら処理を延期。逆にrefresh中は生成済み予約を破棄せず、送信開始・資格発行・公開直前の柵で待たせる。退会・切断・再接続・期限切れ後のcommitは拒否。既存のロック順を維持し、外部通信中にDB取引を保持しない。
4. 成功時に新資格と期限を同一取引で保存。確定拒否は固定理由、期限切れ/明確な失効・権限失効は本人へ再接続を案内。通信断・429・5xx・不正応答は不確定として資格を勝手に置換せず、同一操作を自動再送しない。次回の更新可否は資格状態とMeta仕様を確認したうえで判定。リース期限切れの回復と返答消失時の監査票を用意する。
5. appへ返すのは資格状態と必要な案内、件数のみ。トークン、参照ID、URL内の認証値、raw応答はログ・画面・報告に出さない。期限切れ・権限失効時は既存再接続導線へ。単なる通信障害は「確認中」と区別する。

次工程の受入条件は偽通信・使い捨てDBで二重claim、送信中/refresh中の相互排他、期限境界、再接続とのCAS、サービス終了・退会、応答消失、権限期限、失敗画面を試験すること。実機・実OAuth/APIは別途承認。

## 4. 共通AI台帳の回復経路（39 §3）

`ai_ledger_recover_stale` は `supabase/functions/_shared/ai_gateway/recovery.ts` の `reconcileUnknownCalls` が apply モードで呼ぶ。候補のテスト (`supabase/tests/common_ai_gateway_recovery*`, `ai_call_store_maintenance_mock*`) から呼ぶことは確認したが、現在のcheckoutの製品Edge入口やschedulerからこの関数を呼ぶ経路は見つからない。既存G6設計自身も未配備・定時実行なしと明記する。稼働本番の構成は未確認。新POSTONA maintenanceからは呼ばず、共通基盤側の別途承認で接続する。
