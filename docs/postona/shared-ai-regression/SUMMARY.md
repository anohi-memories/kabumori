# POSTONA 統合トランク・他製品回帰調査

H4 第33TASK / postona-h4-trunk-shared-ai-regression-20261221-01

基準 main 6ddb725c47fda021e2648b265d787a9dcd24eeae

統合A 58a3cc7f63ed9837a3d9ad2658163e60a819fc6d

統合B dc7e66e5d9c979347205ef0783d0a78ac5e7a1d0（H1のB完了REPORT、Issue #733 comment 7900894471）。

**判定：調査完了。共有挙動の変更と未解決の検査があり、main統合前の判断・修正候補を以下に記録。本番NO_GO。**

| 検証 | main | A | B |
|---|---:|---:|---:|
| Deno 合格 / 失敗 / スキップ | 3825 / 1 / 0 | 4160 / 3 / 0 | 4160 / 3 / 0 |
| Node 合格 / 失敗 / スキップ | 61 / 0 / 0 | 61 / 0 / 0 | 61 / 0 / 0 |

mainから増えたFAILはai_provider/isolation_test.tsの2件（第32TASK #703/#697で既出）。会社員AIラボのcross-brand fingerprint失敗はmainから既出。同名の既存PASSから新たにFAILになったものは0。試験の期待が変わったケースがあり、挙動比較も実施した。

## main統合の前に解決・判断すべき候補

1. **共有AIのimport隔離検査2件（要修正・再試験）** — candidatesへの2経路をunresolvedとする。ソースの存在やローカルcompositionの6/6 PASSと、隔離スキャナーの完全性は別の検査。追跡対象を定め、既存非許可importを許さない形で検査を成立させる。担当候補は共通AI基盤／G6とG4。3HEADで再現結果を保存。
2. **X接続・refresh・全アカウント削除のRPC導入順（要確認・必要な互換性修正）** — 接続にはpersonal profile、個人workspaceのrefreshは専用precheck、全アカウント削除のX cleanupにはx_precheck/stop_xが新たに必要。必要なSQLはcandidateにあり、追加migrationに未収載。既存DBに無い場合は接続503・個人refresh拒否・併用者の共通削除失敗となるソース経路を確認。管理者/固定ブランドへのrefresh追加呼出はない。加えてX sagaが返す新しい未確認投稿数／snapshotは共通account-deleteのxOutcomeOfがdoneへ変換して捨てる（合成応答で独立確認）。併用者への結果通知・確認契約を確定する。G4/G5とくろちゃんで適用順・旧契約との互換性を決め、M2のPG17で非POSTONA含む負例・ロール・復旧を検査。
3. **共有AIエラー時の予算・再実行契約（変更の受入判断）** — 500等が可能課金として上限で計上され、共通層の自動再送が止まる。市場primaryは既に1回制約だが、失敗時$0からunknown/上限に変わることを模擬計測した。業務の予算消費、レポートの失敗/復旧運用、顧客側の再試行までG6・かぶモリ担当と確認。legacy OpenAI経路は同一。SDKヘッダーとledger redirectは安全側変更だが、実環境の必要なヘッダー・接続設定は未検証。
4. **AI ledgerの追加migration（DB検証必須）** — 3件のうち特にuser erasureの既存ledgerトリガー置換が他製品に波及し得る。DB契約・権限・既存データ・正常/未知結果の計上をM2/M3で独立検査。今回のDB接続は禁止のため判断保留。
5. **従来からのAI Lab cross-brand fingerprint失敗（既存不具合として保全）** — 全HEAD同名でFAIL。今回の統合で発生したものではないが、他製品の回帰ゲートで修正・再試験対象に残す。

MICは既存の直接OpenAI実装に共有providerへの新規到達を検出せず647/647 PASS。会社員AIラボの予定投稿・共有ブランド生成にはBでプレビュー分岐が加わるが、予定投稿の同一合成fixtureのrequest/draftが一致。かぶモリUI/ニュース/個人レポートの対象試験は全PASS。実製品での利用状況を網羅する結果ではない。

## 成果物

- [CALLERS.md](CALLERS.md) — 製品別の入口、関数と共有経路。
- [TEST-COMPARE.md](TEST-COMPARE.md) — runner件数、FAIL全名称、第32TASKとの照合、実行条件・NOT_RUN。
- [BEHAVIOR-DIFF.md](BEHAVIOR-DIFF.md) — Aの共有既存M22、BのM23、明示対象のA8と周辺の新規共有コード、migrationの分類。模擬比較値。

製品コード変更0。DB/PG17、実OAuth/実SNS/有料API、実機、Deno型検査はNOT_RUN。本体・trunk・他枠のwrite、push・PR変更なし。判断・受入はくろちゃん／総合指令ちゃへ返す。
