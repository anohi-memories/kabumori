# H4 M5 台帳接続・URL検査

- TASK: postona-h4-m5-ledger-20261223-09
- 指示: https://github.com/anohi-memories/kabumori/issues/331#issuecomment-7984474334
- 推薦モデル: Codex Sol（極高）
- 作業場所: ~/Developer/postona-m4b-db / postona/m5-generator
- 起点: d09eefa178fb56e79db45b07ede8328da839e66c
- 返却先: くろちゃん（POSTONA設計責任者・Claude Code）／C4
- 判定: ローカル合成・実SQL結合試験合格。受入レビュー待ち。production_permission: NO_GO

## 5行報告

1. URL検査の誤判定を設計35 §2.4どおり修正。通す例と断る例22行の表を実生成検査で確認。
2. 14とdownで、G5 ownerの日次4関数、内部WORLD_OWNERの台帳接続、L1→受付→消去共通の共有ロック→台帳の順を実装。共通台帳migrationは無変更。
3. 既存台帳3 migrationを本物のSQLのまま使ったPG17検証、日次への台帳表・直接関数アクセス拒否、本人帰属、停止・同意・設定・サービスの再検査と429限定を確認。
4. TSアダプターと生成factoryを同じ生成・検査経路に接続。合成AIで二重受付の送信1回、mark応答喪失・停止等の送信0回、退会後の費用確定と匿名化を確認。
5. ローカル候補に全証跡を保存。静的無効、有料AI0回、実SNS・実OAuth・共有/本番DB・deploy・push・PR・main変更なし。

## 設計と既存の台帳

| 入力 | SHA256 |
| --- | --- |
| 35 v1.0 | b51f80e71e2d9f4b3caa516771b34030c282ff475ae517b777d64b840a539cb5 |
| 31 | 9cdaa7124b9e096747cc76c800ac81cc9e6cf4df766caf1fc06d7a718d59fe3e |
| 29 | bd8610a505fc77a8814243ba4d697ee0858422a79f5c99559813288cc753683e |
| 26 | 3e6289edb552e3cde562d4dde43024c2e39fb6c9e1a4eb000edd6c9ec5254f3a |
| 26a | f1dbd103623396ae5eec52380d086adfa2ceb9f3f4727ab5c05ba07dd0c30749 |
| 20261010050613_ai_provider_budget_ledger.sql | 680aeb3f2e540b184476b0c1e3534d8586b4857ec29856e40793ed44eff35737 |
| 20261017120000_ai_consumer_call_store.sql | 83348599d46324e797032ee77c3ef4b074b61ab7cfc5aae4cf6675b9e8d75072 |
| 20261017150000_ai_ledger_user_erasure.sql | a9ecd9828cf5e8bd8a3863381e29a9de1c0911dab0dd544cd9cd93e3a9c82166 |

## URLの通す例・断る例

実生成検査の表（生成したX本文に投入。各行で通信は合成で1回、誤った出力の再生成も行わない）。

| 本文 | 期待・実結果 |
| --- | --- |
| `1.朝ごはん` | 通す |
| `Mr.田中さん` | 通す |
| `散歩.楽しかった` | 通す |
| `data: 今日は記録の日` | 通す |
| `data: ` | 通す |
| `1.2.3.4` | 通す |
| `3.14` | 通す |
| `https://example.com/a` | 断る |
| `ftp://example.net/file` | 断る |
| `www.example.org` | 断る |
| `mailto:someone@example.jp` | 断る |
| `example.com` | 断る |
| `example.dev/path` | 断る |
| `日本語.jp` | 断る |
| `例え.com` | 断る |
| `xn--r8jz45g.xn--zckzah` | 断る |
| `192.0.2.1/path` | 断る |
| `192.0.2.1:8080` | 断る |
| `[2001:db8::1]:443` | 断る |
| `ｅｘａｍｐｌｅ．ｃｏｍ` | 断る |
| `ｅｘａｍｐｌｅ．[U+200B]ｃｏｍ`（実際は不可視文字） | 断る |
| `ｈｔｔｐｓ：／／example.com` | 断る |

TLDは明示した定数の一覧。既存のNFKC・不可視文字除去は維持。一般的なTLD、punycode、`://`、`www.`、`mailto:`、パス/ポート付きIPを拒否する。

## SQLとTSの安全境界

- 外側4関数はG5 owner、内部の台帳関数はWORLD_OWNER。日次runnerは外側4関数のみ追加実行できる。別のアプリロールや日次に台帳表・スキーマ、共通台帳RPC、G5内部関数を付与しない。適用前に台帳・call store・RPCのownerを照合。
- reserve/markはREAD COMMITTED、L1→受付のFOR UPDATE、claimed状態と60秒以上のリース、本人とブランド、利用可能な少なくとも1SNSの現同意、設定バージョン、サービス個体、ONと停止を検査。ai_calls:user: の共有ロック後に共通台帳。markは送信許可を返す直前にも期限を検査。lock_timeout 3秒、BUSYで閉じる。
- request_idは受付UUID由来SHA256で旧計算と一致。provider/application/feature/role/subject_kindは固定、user_idはDBが取得、brand_idなし。日次の引数と返値にDB主体・内部予約番号なし。
- 2回目は1回目のsent済み・確定済み・429・failed・measured・費用0の台帳イベントが必要。3回目、500、timeout、未送信の429偽装を拒否。失ったmark応答の再取得は行わない。reserve不明/BUSYだけ同一内容で最大1回再試行。
- settle/releaseは受付の行の存続に依存しない。台帳の対応行から主体を読み、消去共有ロックを取った後に再読。mark済みでなければsettleを拒否。未送信だけreleaseする。既存台帳の消去はin-flightを拒み、正常確定後は費用を残して本人を匿名化する。
- TSは接続、材料、台帳、鍵、通信を注入する。本番factoryの静的falseは依存の値を読む前に停止。本物用と合成用で生成・出力検査は同じ関数。本人JWTや任意の顧客番号は作らない。
- 設計35 §3.5に従い、共通日次ロールが有効な他受付UUIDを既に知っている場合の受付権限の前提を採用。日次の正確な関数の12件の一覧、claimIdを出す関数がgeneration_claim_v2だけであるソース監査、UUIDv4、claim表・直接台帳アクセス拒否を検証。日次runner自体の信頼性は必要。

## 実施結果

- PG17の前提migration適用成功。最終 run-jjh0f6ue、SQL 111 assertion、合成本人fixture 12×2 assertion PASS、TS＋実台帳の13結合試験PASS。ACL適用後/試験後PASS、14 downと全14 downのスキーマ・ロール・DB一覧差分0。
- Deno 63 PASS / 0 FAIL（生成54、材料4、台帳5）。URL表22件を含む。環境変数・通信の権限なし。結合試験のDenoは専用Unixソケットの権限のみ、偽OpenAIを注入。
- 壊したSQL4種（stop/retry/permit/deleted）の合計2巡8件を検出。変異は使い捨てクラスタだけ。
- 初回のSQL試験は過去の合成SNS予約付きfixtureに対しサービス消去境界がPOSTONA_RESERVATIONS_REMAINで拒否した。台帳試験には予約のない実受付fixtureを用い、サービス削除RPCと本物の受付消去を再実行して合格。第2回はカタログ監査が集約関数へのpg_get_functiondef呼出で失敗した。通常関数に限定して修正し、最終合格。候補の共有台帳・サービスSQLは無変更。
- 全実行のRESULT.json、失敗記録、変異検出、合成試験ログ、ACL証跡は evidence/INDEX.json。PG17各起動の終了・data/socket破棄確認済み。

## 残存事項・NOT_RUN

- 本番の予算ポリシー、実OpenAI、価格・文章品質、実SNS、OAuth、共有/本番DB、deploy、H2入口の製品接続、PR/merge/pushはTASK外または禁止。静的false維持。既存の共通migration、ai_provider/、ai_gateway/、generation_lane.ts、contracts.ts、他枠の持ち分は無変更。
- URL判定は設計の一般的なTLD一覧によるローカル検査。未記載のTLDや自然言語で難読化したURLを完全に列挙するものではない。
- 本物の台帳RPCは送信許可をコミットした後にHTTPを開始する。停止はコミット前の再検査で止める。コミット後にすでに得た許可の取消はこのDB契約の範囲外。実運用は未承認。

## 再現

```sh
PYTHONDONTWRITEBYTECODE=1 python3 docs/postona/m5/ledger/run-tests.py
PYTHONDONTWRITEBYTECODE=1 python3 docs/postona/m5/ledger/run-tests.py --mutant stop
PYTHONDONTWRITEBYTECODE=1 python3 docs/postona/m5/ledger/run-tests.py --mutant retry
PYTHONDONTWRITEBYTECODE=1 python3 docs/postona/m5/ledger/run-tests.py --mutant permit
PYTHONDONTWRITEBYTECODE=1 python3 docs/postona/m5/ledger/run-tests.py --mutant deleted
deno test --cached-only --no-config --no-lock --node-modules-dir=none supabase/functions/_shared/postona_autopilot/{generator_test,generation_context_db_test,generation_ledger_db_test}.ts
```

返却先 **くろちゃん（POSTONA設計責任者・Claude Code）／C4**。
