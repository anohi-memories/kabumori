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
