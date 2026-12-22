# 継続に必要な確認事項

## 1. 既存前提の初期化とハーネスの責務

`tools/postona-pg17/bootstrap.sql` は10行目で `auth`、32行目で `vault` を作成する。一方、既存の最初の前提 `supabase/tests/social_mobile_account_deletion_fixture.sql` は12行目で `auth`、20行目で `vault` を新規作成する。既存の `brands` / `social_accounts` の全基礎DDLは選択した候補の前提worldにあり、GitHubのmigrationだけから同じ初期状態を再現する手順は確認できていない。

H3と設計責任者に、既存SQLを改変せず適用できる初期化方式（既存のworldを指定できるハーネスの入口など）を確認してほしい。既存のハーネスや前提SQLには手を加えていない。

## 2. 既存候補の所有者条件とrollback境界

静的確認: X 001 の43〜46行、Threads 007 の80〜82行は、実行者がSUPERUSERであれば拒否する。現在のharnessは `postgres` の接続で適用する。既存world用の非LOGIN非SUPERUSER所有者として前提を作る方法が必要。実際のこの拒否までは未到達。

また、harnessのbaseline取得は全up SQLより前であるため、既存前提まで含めた全体rollbackと、v2だけのup→down差分0を区別する必要がある。H3での初期化・baseline境界の判断と、H2/H3で同一worldを使えることの確認を求める。

## 3. 独立したACL期待表

着手時、`postona/m2-tests` に期待表のコミットは存在していなかった。前提world確定後、H3の設計由来の期待表と照合する。実際のACLに合わせて期待表を作ることはしない。

以上の前提が確定したあとM2aから進める。M2-coreのSQL実装や受入条件の達成を表明するものではない。

## 再開後（v2.2.2、前提worldは解決済み）

1. **X枠のL2取得済み証明。** PostgreSQL `pg_locks` は全行ロックを列挙せず、「当該all行をこのTxがFOR UPDATEで取得済み」の証明には使えない。`x_quota_claim_v2` の中で既取得を証明するための信頼できるtransaction-bound witness（または設計責任者が認める別方式）と、それを確認するSTOP_OWNERの内部関数の契約を決めてほしい。GUCのみを信頼する方式は避けたい。L2の取り直しやSH→UPDATEへの昇格はしない。現状quota関数・worker EXECUTEは未実装。
2. **G4資格読み取りのW-IR12契約。** worldの `vault.secrets` は `id,secret` のみ、`vault.decrypted_secrets` は `id,decrypted_secret` のみ。#709の名前/purpose照合はこのfixtureで実現できず、実G4の資格判定も範囲外の列/候補を必要とする。v2.2.2の許可はロック専用関数だけ。合成世界で許される資格検証/戻り値（fake tokenまたは非機密の合成値）と本番前NO_GOを設計で明記してほしい。既存Vaultの実値取得やACL変更はしない。05は未作成。
3. **同一送信の最大1回と失敗時の枠解放。** §5.6はstartedをFOR SHAREで読む契約で、同じattemptの資格取得を繰り返すことがDB側で拒否されない。クライアント側の1回限定と、DB側not_sentの証明（完了コード自己申告だけで枠を解放してよいか）の契約を確定してほしい。現状unknown/failed枠を自動解放する経路は追加していない。
4. **独立ACL期待表。** 必要な補助入口は現在 `initialize_controls_v2(uuid,text)` (STOP_OWNER→G5)、`lock_controls_v2(uuid,text,text,boolean)` (STOP_OWNER→G5)、`insert_reservation_v2(uuid,text,text,text,uuid,uuid,timestamptz,text,bigint)` (G3_OWNER→G5)、`save_internal_v2(uuid,text,timestamptz,jsonb,xid8)` (G5_OWNERのみ)、`social_account_share_lock_v2(text,text,text)` (WORLD_OWNER→G5/G4)。H3が承認済み設計から期待表を更新するまではcontract_complete=false。その他の付与/既存RLSを独立確認する必要あり。
5. **片provider失敗とlock順。** 事前のplan/stop/consent/version拒否はskipped。L9で発見した資格変更は現状全保存rollbackとなる。1providerだけ失効で他providerを保存するか、L7→L9の順序を保ちつつどう処理するか要確認。既存G3予約の親/子行のFKとアカウント行ロックの関係もH3試験で確認する。
6. **既存のAI行の別worker入口。** 04では設計指定のclaim_dueだけを変更した。既存X reschedule/reconfirm/finish/release、Threads preflight/record/release等がv2行へ届かないことを追加でレビューする。必要な境界変更に設計の承認を求める。現時点でM2を有効化しない。

前提の問題はH3コミットと合成W-IR12で解決したが、以上の設計と権限点が残る。H2を未完了として保全し、次の指示で続行する。

## v2.3の続行結果

上記6質問について設計 §13.6 による決定を実装済み。H2が残す主な確認依頼は次のとおり。

- H3独立ACL監査（a1027709）で、既存17組のEXECUTEを集合比較する際のOID型の不一致が疑われる。H3に修正と再試験を依頼。H2は監査・期待表を変更しない。正式contract_complete未達。
- H3がquota競合を試すため6個のX予約を同じJST日で保存すると、設計§8.2の5件の事前判定により6個目はskipped/拒否になる。H3は合成quota直接呼出し試験に必要な予約IDの用意方法を設計に沿って確認してほしい。また、試験による時刻変更はG3の本番列権限に含まれないscheduled_atのUPDATEを必要とするため、試験専用のfixture手法を独立して検討してほしい。製品ACLを試験都合で広げない。
- M2eの手動quota結線・M2fの実資格sourceは別TASK。特にv2の取得元は常にCREDENTIAL_SOURCE_NOT_READY、NULL。G4の固定世界と本番までの承認は後続工程。
- §13.6.2で上限超過をfailedとする点は設計上の仮決定で、ちゃの確認待ち。
- 既存候補のTCP HTTP回帰、C10の削除完了、C12、M2e、全並行/負例は未検証。M2-coreの正式受入はH3の独立検証と設計責任者の確認まで保留。

## M2e v2.4

M2-coreはくろちゃんREVIEW #7933705474およびちゃACCEPT #7933955071で受入済み。H3のOID比較・fixtureはf7cb9cb5で解決。上限超過で予約/AIをfailedとする判断も§13.8.1で確定。

M2eの候補は§13.8どおり完成、H2機能・旧回帰・TypeScript・独立ACLおよびrollback合格。H3のC12（pre_publish_checkとAI start、双方順序）と手動同士の並行、N13–N16ほか独立検証を待つ。M2f実資格取得元、M3の全部入り世界（015は今回のW-IR12より後の前提、先に適用し07を最後にする）、実サービス削除完了、TCP HTTP試験、本番の適用は未実施。
