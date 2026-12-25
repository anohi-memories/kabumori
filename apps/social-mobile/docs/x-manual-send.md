# Xの手動投稿（すぐ投稿）

## 現在の状態

アプリの `src/lib/x-single-post.ts` にある `POSTONA_X_SINGLE_POST_APP_ENABLED` は **false**。通常ビルドは未接続で、手動投稿の一覧再取得・送信可否確認・送信はいずれも0回。試験時だけ画面を読み込んだメモリ上で切り替えた。本番判断は **NO_GO**。

## 有効にした場合の動き

1. 接続一覧のXを選び、本文を入力する。投稿先の名前・ハンドル、本文、公開範囲がXの設定に従うことを確認し、本人がチェックを入れて送信する。
2. 確認画面を開く時と送信直前に、既存一覧と同じ列（`src/data/supabase-repository.ts:43,55`）を本人の権限で読み直す。対象・所属・X・ハンドル・接続状態が一致し、`publish_enabled` が明示的に true の1行だけを許可する。既存関数への `{ readiness: { socialAccountId } }` が 200 かつ正確に `{ok:true, ready:true}` の場合だけ進む。本文・同意をこの確認に渡さない。欠損・重複・障害時は停止する。
3. HTTPSの同一設定先だけに送る。転送を拒否し、Cookieを使わず、公開キーと現在の本人のセッションを使用する。利用者とログインを再照合し、同じログイン内の更新だけを許す。資格の確認、状態確認、送信の各処理はそれぞれ最長20秒。サーバーは送信直前にも認証と権限を再判定する。
4. 連打は画面と利用者単位の処理中記録で抑止する。送信前に端末にID・投稿先・本文のハッシュ等を記録し、記録できなければ中止する。未確定の送信記録に本文やログイン情報を含めない。返答がないときは自動再送しない。再起動後は同じ本文を再入力し、再同意した場合だけ同じIDで問い合わせる。再照会が拒否されても元の結果は未確認のまま保つ。結果不明ならX上での確認を優先する。
5. 保存済みの投稿IDがあり模擬フラグが明示的に false の成功だけを投稿済みと表示する。処理中、拒否、失敗、模擬、不確定、通信不明を区別する。日次上限は日本時間で利用者あたり5件。開始時の409と送信直前の枠不足の両方に対応する。

## サーバー担当への引き継ぎ

以下の行番号はリポジトリのルート基準。SQLは候補ソースを照合した。本番の適用状況は未確認。

| 対象 | 確認したことと残作業 |
| --- | --- |
| `supabase/functions/postona-x-single-post/index.ts:1–6`、`http.ts:50–62`、`supabase/functions/_shared/postona_reservations/single_post.ts:38` | 配布候補の固定スイッチはOFFで503。設定と専用接続の準備、配布・有効化の承認が別途必要。 |
| `supabase/functions/postona-x-single-post/http.ts:44–45,71–73`、`supabase/functions/_shared/postona_reservations/x_credential_generation.ts:7–18,34–37` | Xの資格と同じ時点の世代を返す実装が未接続。現在は available が false。`single_post.ts:177–191,238–266` の判定により準備確認も止まる。担当側で世代付き取得と更新時の整合を検証する。 |
| `supabase/functions/_shared/postona_reservations/single_post_db.ts:22–31`、`supabase/candidates/postona_x_reservations/006_postona_x_single_post_live_fence.sql:120–136,289–308,319–345` | 既存の読取専用確認と送信・記録・照会の関数が必要。所有者、投稿許可、停止、セッションの実効権限は対象環境で要検証。確認と送信の間に接続先が変更される競合を防ぐため、同意時のX本人IDまたは世代をリクエストに束縛できるかサーバー担当と確認する。 |
| `supabase/candidates/postona_ai_v2/07_m2e_manual_quota.sql:32–36,81–87,125–168`、`supabase/functions/_shared/postona_reservations/single_post.ts:68,199–205,230–232` | 同一リクエストの照合と上限判定あり。readiness は枠を確保しない。開始時の POSTONA_RESV_X_DAILY_LIMIT、最終確認時の PLAN_X_DAILY_LIMIT を表示する。再照会でも受付前の拒否や接続解除が起こり得る。本文を送らず結果だけを確認する専用経路はこの入口にはない。 |

## 試験範囲

`tests/x-single-post-journey.test.mjs` は実際の画面、端末保存処理、送信アダプター、HTTP入口、判定処理、SQL呼出し部を通す。認証・接続一覧・DBの返答・端末環境は合成。成功表示には保存済みIDを模した行を使う。二重タップ時の要求回数と明示的な再確認時のIDを照合した。実DBの排他動作、端末再起動、実際のXへの反映は検証対象外。実機・本番・配布の判断は別途行う。
