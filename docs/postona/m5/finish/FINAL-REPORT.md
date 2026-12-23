# H4 M5仕上げ｜設計39

- TASK: postona-h4-m5-finish-20261223-10
- 指示: https://github.com/anohi-memories/kabumori/issues/331#issuecomment-7985999667
- 推薦モデル: Codex Sol（高）
- ブランチ: postona/m5-generator
- 起点: c48e3f80ce3d2e867e429ab3acbc53a4853621f7
- H1/H3向け先行HEAD: e4cee35e373bde0c589c172e74865665f273f7c0
- 先行報告: https://github.com/anohi-memories/kabumori/issues/331#issuecomment-7986183502
- 返却先: くろちゃん（POSTONA設計責任者・Claude Code）／C4
- 判定: ローカル試験合格・品質確認準備完了。受入待ち。production_permission: NO_GO

## 5行報告

1. URL検査の数字だけのラベルと日本語ラベルの境界を修正。指定全例および追加の重複ドメイン・全角・不可視回避を含むURL表36件を確認。
2. 12のm4b_connection_v2でpendingをNULLにし、X・Threadsの本物の名前、空名、接続判定を保持。先行コミットをH1/H3向けにIssueへ投稿・読み戻し。
3. Deno77 PASS、PG17の仮名18（fixture6件含む）・M4b回帰126 PASS、ACLと全13 down差分0。旧仮名の変異を検出。
4. 品質確認の架空20組（安全3）、X/Threadsの採点40行、見積・実行ゲート、7合成試験を整備。現在の価格表でLuna $0.02750895、Sol $0.55017800（20組各1回の上限）。
5. 有料AI0回、文章品質評価0件、静的無効、本番・実SNS・共有DB・OAuth・deploy・push・PR・main変更なし。

## 設計入力

| 設計 | SHA256 |
| --- | --- |
| 39 | ec8df17a7d25741f6417c24d8cbe06a514b658165f0b0276b957841000dc4547 |
| 37 | 56db7ee214df0dbd7b851a97248de2a2e4c99d166d9ba17b2fe3d9067ea31ae6 |
| 35 | b51f80e71e2d9f4b3caa516771b34030c282ff475ae517b777d64b840a539cb5 |
| 31 | 9cdaa7124b9e096747cc76c800ac81cc9e6cf4df766caf1fc06d7a718d59fe3e |
| 29 | bd8610a505fc77a8814243ba4d697ee0858422a79f5c99559813288cc753683e |
| 26 | 3e6289edb552e3cde562d4dde43024c2e39fb6c9e1a4eb000edd6c9ec5254f3a |
| 26a | f1dbd103623396ae5eec52380d086adfa2ceb9f3f4727ab5c05ba07dd0c30749 |

## 結果と引継ぎ

- 設計39 §2.1、§2.2はH1/H3へ先行返却済み。URLの数字ラベル、日本語ラベルの許可TLD、複数ラベルの重複候補を検査。SQLの仮名は値の完全一致pendingをNULLへ変換。元の値と権限、接続状態は変更なし。
- 初回PG17試験は合成fixtureの書き込みが既存providerガードで拒否。既存の所有者ロールに変更した試験fixtureで再実行・合格。共有のガードは変更せず、初回失敗結果も保存。
- 品質試験の上限は実M5生成関数による費用予約要求を、常に拒否する合成台帳で収集して算出。モデルの条件は試験用の仮設定、現行価格表の見積値。本番用モデル設定ではない。
- 品質の実行道具は明示注入の合成依存だけを使う。許可印なし、費用上限なし・不正、全体見積超過では通信・鍵読取とも0。20ケースの文章は実際に生成していない。合成500の異常系テスト1呼出だけで、再試行せず停止を確認。実通信接続・実費用記録は別に承認が必要。
- NOT_RUN: 実文章品質、人による判定、実AI、実キー、共有/本番台帳、本番設定、実SNS/OAuth、deploy、merge/push。H1/H3の統合・独立試験は各枠担当。
- 証跡: finish/evidence、quality/evidence、qualityの2プランJSON、review-sheet.csv、README。既存の全台帳migration・共通AI・H2/H3/H5ソースは変更なし。
