# H4 M5 ローカル実装・検証報告

- TASK: postona-h4-m5-generator-20261223-08
- 指示: https://github.com/anohi-memories/kabumori/issues/331#issuecomment-7983554583
- 推薦モデル: Codex Sol（極高）
- 返却先: くろちゃん（POSTONA設計責任者・Claude Code）／C4
- 判定: 合成試験合格・実接続の認可設計確認待ち。production_permission: NO_GO
- ブランチ: postona/m5-generator
- 起点: 1fff5b6f725bac9047973b7af0ff5d73fe986615
- H2取込: fe8e922e21f09dadbb5c02237c3a722b3c2d4242
- 統合起点: 9d76c23aa02e1bcc85f240beab257a344b99622b

## 5行報告

1. 12の失敗理由を修正し、13の受付限定履歴読取、read-only DBアダプター、OpenAI限定の合成TextGeneratorを実装。
2. 受付の期限・状態、日次ロール、所有者とブランド、各SNSの14日・10件、内部番号不返却、12の理由許可一覧を合成PG17で確認。
3. 受付由来の固定台帳番号と共通executeAiRequestを使用し、同時・再実行・課金がありうる失敗時の再送防止、費用上限、台帳障害、資料の分離、出力境界とログ漏えいを合成試験で確認。
4. 既存Gatewayの人間のJWTと本人帰属を必要とする契約に日次受付を接続できない。G5/G6との受付単位の認可・台帳帰属設計が必要。静的停止を維持。
5. 許可範囲の候補・試験だけをローカルにコミット。実AI・実サービスAPI通信・本番操作・push・PR・main更新なし。

## 設計入力

| 設計 | SHA256 |
| --- | --- |
| 31 v1.0 | 9cdaa7124b9e096747cc76c800ac81cc9e6cf4df766caf1fc06d7a718d59fe3e |
| 29 | bd8610a505fc77a8814243ba4d697ee0858422a79f5c99559813288cc753683e |
| 26 | 3e6289edb552e3cde562d4dde43024c2e39fb6c9e1a4eb000edd6c9ec5254f3a |
| 26a | f1dbd103623396ae5eec52380d086adfa2ceb9f3f4727ab5c05ba07dd0c30749 |

## 実装と制約

- 12はX_REJECTED_400/401/403/429を理由許可一覧に追加。不明なfailed理由はJSON null。checking/skippedの従来の安全な既定理由は維持。
- 13はSTABLE SECURITY DEFINER、空search_path、3秒lock_timeout。G5 ownerの既存サービス個体読取関数への最小EXECUTEと日次runnerへの公開実行権限。downで既存ACLと定義を復元。受付のuser/brand、SNS、受付・同意・サービス個体で履歴を分離し、受付のリースを読取前後で確認する。履歴の本文以外の項目を組み立てない。
- generatorは既存のポリシーとモデルカタログからOpenAI・費用上限を検証し、executeAiRequestのpossibly_billed_stops、台帳予約と一回限りのmarkSentを使用。429の明示拒否のみ最大一回再試行。共通実行部品が明示拒否扱いにする503もM5では停止する。台帳settle失敗時は結果採用と再試行を止める。X/Threadsを一度に生成し、出力が不正ならGENERATION_FAILED。
- 自動投稿の本番factoryは静的falseで環境変数・通信・DB接続に触れない。合成factoryはfake transport、fake env、合成台帳を明示注入してのみ試験している。
- db.ts、contracts.ts、generation_lane.ts、ai_provider/、ai_gateway/、H2の送信部品・入口には変更なし。

## 設計確認事項

**P1 — live job authority / ledger subject**。共通APP_FEATURE_CATALOGのpostona:post_generationはsubjectKinds=user、brandRequired=true。既存G5 authorityは有効な本人JWTのセッションを検証する。日次受付には本人JWTがなく、13は内部のuser/brand識別子を返さない。合成台帳でのsubjectは共通実行部品既定のsystem。これを実台帳に適用せず、生成を無効に保つ。推薦はG5/G6で受付の所有者、ブランド、現行サービス個体、同意、プラン、リースをDBで検証し、本人の正しい主体帰属と受付の一回限りのmarkSentを同一の信頼境界で結ぶこと。本人セッションの偽装や生IDをモデルへ渡すことは不要。

**P1 — 受付ごとのworkerの拘束**。13の引数はclaim UUID、実行ロールは全利用者を処理する共通日次runner。通常の利用者JWTや他のrunnerは実際に呼出を拒否され、誤ったuser/brand組合せはnullとなる。日次runnerは有効な別の受付IDを知れば、その受付本人の履歴を読める。現行インターフェースに呼出元workerの受付固有資格がないため、同一日次ロール内部での別受付の拒絶は証明できない。推薦は受付に束縛した一回限りのjob authorityと、履歴読取/送信許可への適用をG5/G6で定めること。

**残存リスク**。共有台帳SQLの実接続と異なるプロセスでの原子的な送信許可は今回の合成RPCモデルに依存する。静的falseにより本番への影響はない。URL検出はローカルの正規化・パターン検査であり、出力の文章品質や意図的な自然言語の回避は別の実AI許可後の検証対象。

## 実行試験

- 合成PG17: 42 assertion PASS（最初の試験41 PASS）、M4b 126 assertion PASS、ACL適用後・試験後の監査PASS、13 down／全13 downの差分0バイト。Unix socketのみ、合成値のみ、全起動の後処理を記録。
- SQL負の対照: lease、owner、limit、reasonの4種類を検出。変異したSQLだけで意図したassertionがFAILし、すべて自分のクラスタを破棄。
- M5 TypeScript: 36 PASS（generator32、context adapter4）。ネット・環境変数権限なし。
- H2回帰: lane10、single_post_reason3 PASS。
- 共通AI回帰: 62 PASS。初回の全体試験は旧Anthropic SDKに必要なANTHROPIC_CUSTOM_HEADERSへの権限がなく、合計84 PASS/27 FAIL。実環境を継承しない空環境で、その合成空変数だけの読取を許可して共通AI試験62 PASS/0 FAILへ復元。実キー、実通信なし。
- 証跡: evidence/ 以下の全RESULT.json、各変異検出結果、テストログ、ACL監査。初回失敗も保存。

## NOT_RUN

- 共有・本番DB、実AI、有料API、実SNS/OAuth、deploy、push、PR、main、共通設定の変更。TASK禁止。
- 本番Gatewayとの統合・受付主体の実台帳への帰属。上記認可契約が未決定。
- 共通台帳SQLを実PG17で動かす試験、PGドライバーを介する13の端から端の接続試験。今回の試験は実SQLをpsql、TS読取境界と台帳RPCを合成で独立検証した。
- AI文章の実出力品質、プロバイダ側の拒否・料金分類の観測。実AIの許可が必要。

## 再現

指定H4 worktree内の候補、既存H4 fixtureと専用PG17ハーネスを使う。JST禁止時間帯とPG17最大4の開始条件を検査し、TCPなし・個別socket・合成値・専用後処理で実行する。

```sh
PYTHONDONTWRITEBYTECODE=1 python3 docs/postona/m5/generator/run-tests.py
PYTHONDONTWRITEBYTECODE=1 python3 docs/postona/m5/generator/run-tests.py --mutant lease
PYTHONDONTWRITEBYTECODE=1 python3 docs/postona/m5/generator/run-tests.py --mutant owner
PYTHONDONTWRITEBYTECODE=1 python3 docs/postona/m5/generator/run-tests.py --mutant limit
PYTHONDONTWRITEBYTECODE=1 python3 docs/postona/m5/generator/run-tests.py --mutant reason
deno test --cached-only --no-config --no-lock --node-modules-dir=none supabase/functions/_shared/postona_autopilot/{generator_test,generation_context_db_test}.ts
```

返却先は **くろちゃん（POSTONA設計責任者・Claude Code）／C4**。
