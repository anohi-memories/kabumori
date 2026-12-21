# 検証結果

作業場所 `/Users/yuya/Developer/postona-dec-ui/apps/social-mobile`。依存は新規worktree内のみ `npm ci --offline --ignore-scripts --no-audit --no-fund`（824 packages）。Node v24.19.0 / npm 11.17.0。

| 状態 | npx --offline tsc --noEmit | node --test tests/*.test.mjs |
|---|---|---|
| #703基点 | PASS（exit 0） | 1124 PASS、0 fail |
| 取込直後 | FAIL（TS2345、QA entryのExpo登録型） | 1124 PASS、0 fail |
| 型引数だけ修正後 | PASS（exit 0、診断なし） | 1124 PASS、0 fail |

型修正 `03578c9f`。新機能の実行試験、実端末・Simulator、ネットワーク、PG17、DB、実OAuth/SNS/APIを起動・実行していない。QA専用の元Denoテスト・nativeビルドは未実行。今回のNode試験は通常appの回帰。

## 入力保護

- 381ディレクトリ名一致。262直下差分のSHA-256は全件前後一致。
- 明示保全対象11ルートrepo＋追加1 repoについて、HEAD、git status、git diff HEAD（name-status）前後一致。11ルートについて保全時インデックスのstatusとも一致。追跡ファイルの未コミット変更なし、未追跡は過去の試験ログ・patch・キャッシュ等。
- `tmp-preserve.SHA256SUMS` 174/174、`developer-archives.SHA256SUMS` 26/26一致。元の /tmp を操作していない。
- 入れ子repoのstatusは102件タイムアウト（うち65のHEADメタデータ取得、37はHEAD未確定）。全入力ツリーの全バイト独立照合は未達。
- 元入力側で書込、commit、stash、checkout、resetなし。H5独立worktreeだけnpm依存とコミットを作成。
- main、postona/trunk、既存worktree、Issue本文、PRを変更していない。pushなし。No DB/PG17/Simulator/OAuth/SNS/有料API。
- `git diff --check` PASS、変更パスは apps/social-mobile と docs/postona/dec-ui のみ。

## 受入判断のための留保

全候補は一覧分類済み。前提の揃わない候補はNOT-APPLIEDに理由を記録した。未確認statusと通常初回同意・AI停止の別系統が残る。H5自身の実装完了宣言を製品全体のPASSとみなさない。設計責任者による判断を待つ。
