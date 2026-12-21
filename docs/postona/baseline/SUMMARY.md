# POSTONA M1 基準試験の要約

H4 第32TASK / postona-h4-m1-baseline-tests-20261221-01

fresh origin/main `6ddb725c47fda021e2648b265d787a9dcd24eeae`。6HEADの独立worktreeで基準試験を完了。H1が統合後の同名試験と比較するための結果。

| 系統 | HEAD / 詳細 | npm ci / TSC / lint | Node P/F/S | Deno P/F/S |
|---|---|---|---:|---:|
| origin/main | [6ddb725c](BASELINE-6ddb725c.md) | PASS / PASS / PASS | 277/0/0 | 1202/1/0 |
| #703 G1/G2/G5 | [afbf1830](BASELINE-afbf1830.md) | PASS / PASS / PASS | 1124/0/0 | 1694/3/0 |
| #696 G5 | [ce1ad609](BASELINE-ce1ad609.md) | PASS / PASS / PASS | 277/0/0 | 1191/1/0 |
| #697 G2 | [505334ad](BASELINE-505334ad.md) | PASS / PASS / PASS | 1113/0/0 | 1694/3/0 |
| #709 G4 | [b718b9b8](BASELINE-b718b9b8.md) | PASS / PASS / PASS | 326/0/0 | 1429/1/0 |
| #704 G3 | [f2520aa4](BASELINE-f2520aa4.md) | PASS / PASS / PASS | 342/0/0 | 1376/1/0 |

P/F/S = 合格/失敗/スキップ。全6HEADでNode試験は全件PASS、Denoでは既存の失敗を観測。

## 既知の失敗（統合前）

- 全6HEAD — `_shared/brand/ai_lab_event_dedupe_test.ts` の `(22) cross-brand fingerprint block still stops before X and releases the claim`。Missing expected rejection。
- #703・#697 — `_shared/ai_provider/isolation_test.ts` の `Provider scope: the scan is complete: every file read, no symlink, every import followed, no specifier remapping` と `J1 R1b / R1c: code is read as tokens; literals and comments can neither fake nor hide an import`。functionsからcandidatesへの2 importが未解決扱い。
- ルート起動・指定import map・ループバック専用実行で初回の実行条件由来の失敗は解消。各詳細に初回失敗名と最終コマンドを記録。

## 衝突予測・migration

- PR間重複 **927パス**（最終blob/mode同一 876、異なる **51**）。変更行数一覧 [OVERLAP.md](OVERLAP.md)。
- migration追加は固有 3 件（#703/#697共通）、別パスの時刻重複 0、merge順逆転 0。[MIGRATION-ORDER.md](MIGRATION-ORDER.md)。

## 残る試験範囲

DB/PG17・実OAuth・SNS・有料API・実機E2E・migration適用、Deno型検査はNOT_RUN。製品コード変更0。本番NO_GO。
