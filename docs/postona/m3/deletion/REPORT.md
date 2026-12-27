# M3a H4 実装・試験報告

- TASK `postona-h4-m3a-service-end-20261223-06`
- 指示 [#331 7980580773](https://github.com/anohi-memories/kabumori/issues/331#issuecomment-7980580773)、追補 [7980877816](https://github.com/anohi-memories/kabumori/issues/331#issuecomment-7980877816)
- 起点 `e9c8451e29e61fa02974428cb41e1b0cdb2cc46a`、専用worktree `~/Developer/postona-m3a`、branch `postona/m3a`
- 推薦モデル Codex Sol（極高）
- 設計 SHA256 照合済み
  - 26 v1.0 `3e6289edb552e3cde562d4dde43024c2e39fb6c9e1a4eb000edd6c9ec5254f3a`
  - 26a v1.1a `f1dbd103623396ae5eec52380d086adfa2ceb9f3f4727ab5c05ba07dd0c30749`
  - 06 v2.8 `17402778a7f2b58edafe3372bd859d10bced4e8d64f37fc1abc41bcbbdca5e31`
- 返却先 くろちゃん（POSTONA設計責任者・Claude Code）、完了コード **C4**
- 判定 実装・独立試験完了。設計責任者の受入待ち。**PRODUCTION_NO_GO**

## 実装

| ファイル | 内容 |
|---|---|
| `01_schema_roles.sql`、down | WORLD_OWNERの`service_instance_v2`、G5専用の実行権 |
| `03_g5.sql` | `service_started_at NOT NULL`、同意作成時の利用世代保存、save/start contextの旧世代拒否 |
| `06_grants.sql`、down | G5へのEXECUTEと対になるREVOKE |
| `10_m3a_service_end.sql`、down | claimed予約の削除フェンス、所有者別消去、G5リース・残存・timeoutの検査、終了・Auth削除のガード、90日証跡と期限消去、証跡残存時のdown拒否 |

従来の役割・所有権・RLSを維持。WORLD_OWNERからSTOP/G3/G5の個別内部関数へのEXECUTEだけを追加し、他所有者の表権限の付与は0。新しい公開消去RPCはservice_roleのみ。各機能で空search_pathを設定、消去・証跡・purgeのlock_timeoutは3秒。権限表は本ディレクトリのJSONと `public-acl.sql`、H3試験の原本変更は0。

証跡の対象は両予約表から削除されるuncertain行。AI・手動を区別し、既存subject関数で仮名化する。期限内の同一予約の証跡を再度挿入した場合は1件のまま。両予約表のUUIDは別々のPKなので、異なるSNS/利用者/メタデータの証跡と衝突した場合は `POSTONA_UNCONFIRMED_EVIDENCE_CONFLICT` で削除全体を止める防御を加えた。追補の必須条件「予約だけ消えて証跡がない状態を作らない」を守る。実証済み。eraseの返却件数は現在有効な当該subjectの全証跡（過去90日分を含む）。証跡表は終了ガード・消去の対象から外した。

## 前回調査との比較

前回の固定版 `83884eae740e335c0ef4ea7d0af2ca5d270c05f8` のH4実行 `run-u9ztljgs` （調査コミット `d0dfd4923cfc8ca6a27e584ca3cd835e97a180e5`）と、修正後 `run-1se59dz3` の比較。合成値のみ。

| 場面 | 前回調査 | 修正後 |
|---|---|---|
| X refresh中 | `CREDENTIAL_REFRESH_IN_PROGRESS` | 同じ。消去側も同じコードで全行を保持 |
| Threads claimed後のcleanup | LOCAL_REMOVED、予約0、遅いcomplete CONFLICT | BUSY、予約1、資格発行後のcomplete ok |
| X claimed | 実stop_xがPOSTING_IN_PROGRESS | 同じ。X AIの直接DELETEも55P03で拒否 |
| AI一時停止／OFF、X切断 | 一時停止で開始拒否、OFFで同意取消、切断で接続世代変更 | 同じ。X切断後の新しい資格発行も拒否 |
| 利用終了の直前 | v2 10表すべて本人行あり | 同じ合成fixtureで全10表を埋めた |
| 消去漏れのG5 finish | endedになりv2 10表残存 | `POSTONA_AI_DATA_REMAINS` |
| 消去漏れのAuth行削除 | 削除でき、v2残留 | `POSTONA_AI_DATA_REMAINS`、消去完了後にAuth行削除可 |
| 消去と利用終了 | 10表すべて本人行残存 | 10表すべて0、二度目のeraseもok、終了とAuth行削除後も4証跡のみ保管 |
| 再開・別X接続 | 同じaccount ID/epoch 2、旧同意でsave/start/資格発行ok | 終了コミットと再開は別トランザクション、activated_at更新。同じaccount ID/epoch 2を再現し、合成旧同意を故意に復元してsave/startはCONSENT_REVOKED、資格発行なし |
| かぶモリだけの人 | 合成Auth行削除可 | 同じ |

旧同意試験は消去後に残存0を確認したうえで、古い同意・設定・runを合成fixtureとして意図的に復元した二重防御の試験。旧時刻の書き換えをせず実際に再登録した。

## 最終版の重点試験

| ケース | 結果 | 実行ID |
|---|---|---|
| 実終了・実再開・Auth FK・前回調査との差分 | PASS | run-1se59dz3 |
| 拒否5種、全行fingerprint不変、inactive grant、claimed X、refresh live/expired/orphan、リース期間中失効、optional claims、かぶモリ単独 | PASS | run-_hu80gpt |
| erase×start／save／credential、Threads cleanup×start、3秒BUSY、強制デッドロック、消去成功後の待機者拒否 | PASS | run-x7bsk7oi |
| 手動/AI、X/Threads、アカウント削除のG5所有手順、Threads切断、途中例外巻戻し、同一証跡冪等、別SNS UUID衝突、手動Threads claimed、非uncertain 4状態、ACL、仮名・列、90日、purge上限、down拒否 | PASS | run-h1zpbsq2 |
| W-G4R M2g v2.8機能とreconnect回帰・ACL・down | PASS | run-2dy9m42j |
| W-IR12 機能6本（05の旧期待2箇所だけ試験コピーで追補） | 6 PASS | run-xtk8u5se |
| W-IR12 7系統の旧予約回帰（X/Threads） | 7 PASS | RUN-INDEX.json |
| W-IR12 37既存並行ケース | 原本35 PASS、2ケースは期待コードのみ追補してPASS | run-40klhjkl（C10 91/91）、run-orv52xie（service_gate） |
| W-G4R M2g 34既存並行ケース | 原本33 PASS、begin_startの試験後片付けをsweep→DELETE→合成期限消去の順に変更した試験ラッパーでPASS | run-ebs2eo6q |
| 既存変異 W-IR12 N1–N16（N7廃止）、W-G4R N26–N36 | 26/26 を指定の独立assertion/ACLで検出 | 各MUTATION-RESULT.json |
| 既存client recovery oracle | 5 PASS | evidence/recovery-oracle.log |

拒否5コードは `DELETION_NOT_IN_PROGRESS` / `POSTONA_POST_IN_FLIGHT` / `CREDENTIAL_REFRESH_IN_PROGRESS` / `POSTONA_RESERVATIONS_REMAIN` / `POSTONA_AI_DATA_REMAINS`。各拒否の本人v2行全列、予約、refresh state、証跡をfingerprintで比較し全一致。リース途中失効も同じ。競合試験は実ロック待ちを観測、消去が待機中に返すBUSY、予約→L1とL1→予約の循環を強制してSQLSTATE 40P01を固定BUSYに処理。相手は再開、STOP行保全。実資格発行後Threadsの削除拒否と完了後の再試行、erase成功に待機させたstart/saveが新しい行を作らないことも確認した。

証跡試験は、実G5のサービス終了と全アカウント削除の両方で各SNS・各originを1件ずつ保持した。Threadsの既存切断RPCは合成DBのrollback内で静的ゲートを開いて試験し、AI/手動の2件を保持。X切断RPCは既存設計のとおり予約を維持し、uncertain予約2件はそのまま照合可能。従って切断時のDELETEトリガー発火は0件、後の実X purgeで各1件になる。設計 §2.5 と追補の「消えるとき記録」の両方を適用した。

期限前はpurgeが0、期限を過ぎた合成行は件数から除外、1件ずつ/残り3件を削除。downは証跡が4件ある状態で実際に失敗し、期限消去後は正常down。証跡に本文・本文SHA・生user_id・SNS account ID/資格の列や値がないことを確認した。

## H3に返す試験変更点

H3の `world/`、`tests/`、`tools/postona-pg17/` に編集0。grep相当の複数行検索（SQL/Python/TS）では `consents_v2` への直接INSERTは製品の `03_g5.sql:295` のみで、既存試験に列追加対応が必要な直接INSERTは0件。H4試験の合成旧同意再注入は全列コピーで新列も含む。

| H3原本 | M3a追補対応が必要な点 |
|---|---|
| `tests/functional/05_refusals_quota_sweep.sql:98,106` | suspended/deletingでstartはCONSENT_REVOKED（新設計）。ロールバックする拒否とsaveのSERVICE_NOT_ACTIVEは既存どおり |
| `tests/concurrency/run.py:411–427` | C10のconsent競合にSERVICE_NOT_ACTIVEを許可。その他の応答・91組・deadlock検査は保持 |
| `tests/concurrency/v23_cases.py:161` | deletion/endedのstartはCONSENT_REVOKED、owner変更はSERVICE_NOT_ACTIVE |
| `tests/concurrency/v23_cases.py:33–45` | begin_startの旧fixture後片付けがclaimed AI予約を直接DELETE。期限切れを実sweepでuncertainにした後にDELETEし、合成証跡を期限消去してからdown |
| H3 ACL期待表 | 本ディレクトリの2つの期待表と公開RPC/証跡のACL検証をM3-worldへ取り込む。証跡表にuser_id列なし |

## 証跡・再実施

`evidence/RUN-INDEX.json` と各 `evidence/<run-id>/RESULT.json` に試行全件を保存。173クラスタ実行（通常PASS 135、通常FAIL 12、指定の変異検出26）。通常FAILには初期試験のfixture/期待値/ロック待機器の診断を含む。最終対象の通常ケースは上表のとおり。すべてのクラスタ停止・専用data・socket削除を確認。最大同時数4、TCP listenerなし、JST禁止時間帯の開始0。各完走のbaseline schema/role/database diffは0。RESULT.jsonと観測ログの原本（psql表の空白含む）を保持した。変異は実行ディレクトリ内の1ファイルだけを置換し、指定のassertionまたはACLの違反を検出した。意図したFAILとは別の障害も全RESULTに残した。

通常FAIL内訳
- run-hdi01tf6（IR12旧固定コード）、run-nph2u997（参考M2fの旧60秒期待をM2g W-G4Rで試したため不一致。適合世界はW-G4）
- run-2m6myex0（Threads cleanupの返却キー）、run-ycglhyq4（psql変数構文）、run-bv1xvvc5（Threads資格発行前のpublished完了）、run-6yv0jil1（2待機者のPGロックキュー順）を試験側で訂正
- run-m48k7vpi / run-jjvxkpio（開始済み行の旧fixture teardownを新ガードが拒否）
- run-rr7oobnt / run-3b2q00en（C10 consentとservice_gateの旧期待）、run-_1ze81rj / run-gr9qqfnb（追補テスト用ラッパーのimport順）。最終追補試験は上記PASS

実行スクリプトはこのディレクトリ内。専用worktreeのまま、`python3 -B docs/postona/m3/deletion/run-tests.py deletion` 等で再現できる。合成PG17と固定Git objectが必要。JST 23:50–00:09の開始禁止、最大4クラスタ、実機/共有DBを接続先に指定しない。実行前に自分のscratchを指定または確認する。 `batch.py` は対象試験名を引数に指定して実行、`run-tests.py` は `--repo` と `--scratch` を受け付ける。 `INPUT-SHA256.txt` は最終製品SQLと実行スクリプトの識別用。

## NOT_RUN・残存事項

- W-G4専用の先行変異N17–N25（今回指定されたW-IR12/W-G4Rの外。N7は既存設計で廃止）。今回は指定2世界の既存の機能・並行・変異を再実施した。
- M3統合全体（H1の018/007修正、H2の11/実generation_claims表・purge配線、H3の全部入り世界）の試験は各担当・統合で実施。optional claimsはG5所有の合成互換表で存在時・他利用者残存を証明した。EdgeからのG5終了直前のerase実配線、Meta通知、managed GoTrue/Apple/X/Meta遠隔処理、Storage・公開policyは次工程。
- Xの普通の切断は既存仕様で予約を保持するため、切断だけで証跡を即時複製する仕様が必要なら設計責任者の判断が必要。推薦は§2.5と追補のDELETE時記録を維持し、消える時点で証跡に引き継ぐこと。
- 期限切れrefreshの解決には設計指定どおり既存の全体sweepを使用。本人のstarted期限切れがある場合だけ呼び、他利用者も既に期限切れのPOSTONA leaseがあれば既存sweepがuncertainへ解決する可能性がある。消去対象行は本人に限定し、拒否時はsweepも同一サブトランザクションで巻き戻る。
- 予約ID衝突の安全拒否を設計受入時に確認してほしい。仮名証跡の90日保持はプライバシー説明・運用手順に反映が必要。期限消去のスケジューラ配線と利用者への件数表示は次工程。公開・本番は禁止継続。

実API・SNS・OAuth・本番/共有DB・.env/秘密値・push/PR/main・旧J/TASK/履歴・他slotのworktree・Issue本文の操作は行っていない。受入・本番判断はくろちゃん/ちゃに返す。
