# このブランチの画面と導線

| 画面・導線 | 状態 | 根拠 / ファイル |
|---|---|---|
| 通常投稿履歴・投稿詳細 | #703の画面を維持し、合成QA結果読取ポートを追加 | `src/app/(tabs)/history.tsx`, `src/app/posts/[id].tsx`, `qa/g3-history/results.ts` |
| 履歴一覧・投稿結果カード | コンポーネント候補あり | `src/features/history/history-list.tsx`, `post-result-card.tsx` |
| 設定画面レイアウト | 共通レイアウト候補あり | `src/features/settings/settings-layout.tsx` |
| 自動投稿初回同意／開始終了時間・週頻度・見積・版確認／保存済み確認の照会 | QA専用画面に存在 | `qa/initial-consent/preview.tsx`, `confirmation.ts`, `fixture.ts`, `plan-estimate.ts`, `confirmation-wire.ts` |
| 第三者AIデータ提供の同意・拒否・撤回 | QA専用画面に存在 | `generation-permission.ts`, `preview.tsx` |
| T3 Xの模擬開始直前・終了・確定境界・時間帯版変更 | QA専用の手動定刻操作 | `simulator-band.ts`, `t3-start-window.ts`, `synthetic-occurrence.ts`, `entry.tsx` |
| ThreadsとX切替・Threads画像あり/不明/テキストのみ・応答不明 | QA専用画面に存在 | `entry.tsx`, `threads-scheduled.ts`, `simulator-threads.ts` |
| 模擬結果→既存履歴画面→詳細→設定 | QA専用ルートポートと例示結果 | `route-ports.tsx`, `entry.tsx`, `qa/g3-history/results.ts` |
| 通常アプリ内の初回同意画面、頻度/AI設定変更、AI OFF別系統 | NOT-APPLIED。元候補は保全 | `NOT-APPLIED.md` の通常設定系とAI OFF系を参照 |
| Native起動 | qa/nativeソース、専用プロファイルあり。通常ios構成は未適用 | `simulator-entry.js`, `simulator-profile.json`, `metro.config.cjs`, `native/*` |

実際の画面表示・ビルド・Simulator確認は今回の禁止範囲。通常のpackage.json entryはexpo-router/entry。専用プロファイル `g1-consent-history-offline` は別コピーの入口を想定し、実接続や投稿を行う導線ではない。設計責任者が画面の提示時期を判断する時は、通常画面とQA画面の差、未取込のパッチ、ネイティブ起動前提を考慮する。
