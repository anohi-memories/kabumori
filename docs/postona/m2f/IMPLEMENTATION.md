# M2f実装（設計v2.5 §13.9）

task_id: postona-h2-m2f-credential-source-implementation-20261222-02
base: 16fff0cfbc7a6a9798c69abe6aea16a0232c10d3

設計正本のSHA256 `cca40839f146fa03b87db5cf0dc35a2cdc147d32eaeae6536a890e5b82f63dbf` を照合。既存候補と本番は未変更。M2fのsource candidateと専用試験のみ。

## 変更

- 01でWORLD_OWNERの5つの限定窓口を作成。02–04のprivate呼出しとG5のsocial_accounts直接読取を置換し、06では窓口へのEXECUTEだけを限定付与。G5の既存private ACLとRLSは保持。G5とSTOPのauth.uid等の既存権限は保持。
- postona_ai.social_account_ready_v2はXだけpublish_enabledを要求し、Threadsは実2a-2のfalse制約と整合。既存G4判定、AI同意、停止、サービス条件は保持。
- 04のfinishの固定許容codeを追加。05は資格世代NULLの理由取得を含め、設計の許容codeのみを通し、発行前の拒否をnot_sentへ結ぶ。
- 08はG4 001/002/007、G3 013/014の関数・pin trigger、expiry helperのowner/body/configを照合し、既存拒否sourceとfixtureの列を確認した場合のみ候補として適用できる。G4 owner専用の限定取得関数で、既存G4判定、現在の許可、期限、参照整合性、形式を確認。downで既存の常時拒否sourceに戻す。既存のG3/G4/G5候補SQLを変更していない。
- W-G4は旧調査manifestを引き継ぎ、access_expires_atと既存authority tableの最小合成shapeを追加した（実refresh core・authority setterは未適用）。W-IR12では08を除外。H3の試験コード・期待表は変更せず、設計v2.5のレビュー用期待表をこのディレクトリに置いた。
- 正常時に資格を受け取るのは既存の単回発行に拘束された内部worker経路のみ。合成値は試験内でboolean照合し、拒否結果はcredential fieldsすべてNULL、ログ出力はケース名のみ。DB例外の文は固定codeへ変換する。

## 再実行

候補ディレクトリにて以下を実行。H3 worktreeの未コミット変更は使わない。

    ./run-harness.sh /Users/yuya/Developer/postona-m2-tests W-IR12
    ./run-harness.sh /Users/yuya/Developer/postona-m2-tests W-G4

W-G4は固定manifestと入力のSHA256、H3の既存harness/ACLスクリプトを照合。W-IR12とW-G4はそれぞれ専用PG17 Unix socketでapply、tests、ACL監査、down、差分0確認、停止、破棄する。

## 残課題

- H3は並行と負例N17–N24の独立検証を担当。今回はNOT_RUN。一時的ロック待ちのCREDENTIAL_BUSYは既存lock_timeoutと例外分類を実装したが、競合発生の再現はその並行試験で確認する。
- M2gのAI用X refresh入口は未実装。Xの期限切れは安全拒否、期限不明は設計に従う。
- M3の015–018、refresh/rotation全統合、接続更新競合と実送信契約は別工程。
- managed Vault、GoTrue、SNS、OAuth、本番・共有DB・TCP、push/PRは未実施。
