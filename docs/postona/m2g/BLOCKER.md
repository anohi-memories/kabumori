# M2g 小規模検証｜BLOCKED_DESIGN

- TASK: postona-h4-m2g-x-refresh-implementation-20261222-02
- 対象固定HEAD: 65074ef4122b0c6612c50e0f75aa238b7cc94d36（M2f）
- 設計v2.6 §13.10 SHA256: 455aacc4cc6000a505705e5925ab910f0ee35fd1c9e671c3b393e20ef29addc2
- H4の事前調査 f647e611、くろちゃんの指示 Issue #331 comment 7947073676
- 判定: 初期検証の門／beginに権限の不整合。指示2で停止し、3～6の実装へ進んでいない。PRODUCTION_NO_GO。

## 1. W-G4R

W-G4のmanifest（docs/postona/m2f/W-G4.tsv、ファイルSHA256照合）を基に独立した使い捨てPG17を構築した。H3 harness入力は固定8ce89d3a25fc5b0705ebfa7ca898cdd9db497036のGit archiveで取得し、他枠を編集していない。

- W-G4のfixtureのrefresh state/rolloutの代役だけを除き、3本とも固定HEADの実ファイルを無修正で適用した。
  - supabase/migrations/20260925140000_x_account_credential_refresh_core.sql
  - supabase/migrations/20260925150000_x_autopost_phase1i_account_refresh.sql
  - supabase/migrations/20260926032054_x_account_refresh_rollout_authority.sql
- W-G4のG4/G3/G5候補、M2fの01～08はすべて固定ソースのまま適用。05_g4.sqlはH2の並行作業に触れていない。
- Phase1Iの前提として、旧Phase1B/E/F/G/Hの本体も固定HEADから適用。Phase1Dのlegacy claim入口はW-G4が持たないため対象に含めていない。今回の門/更新の試験はその入口を呼ばない。
- PG17のfixture差: Phase1Gが必要とするpublish_claimsのbrand/post_type/date_jst一意制約をfixtureに補った。複数provider候補の厳密なsocial_accounts preflightにPhase1Bが加える一意制約が当たるため、COREとROLLOUTはDELETE前、追加の旧v2キューとPhase1Iは複数provider候補後の順に配置した。候補・migrationの本文もpreflightも変更していない。実Vault/GoTrueではなく従来の合成fixture。
- PostgreSQL 17、各回新規のUnix socket、TCP listen無し。全6回ともpostmaster停止、データ削除、socket削除を確認済み。

W-G4Rの構築自体は成功した。W-G4R境界のup/downは、今回の最終仕様を実装していないため未証明。

## 2. 初期検証で再現した設計不整合

設計§13.10.4の更新候補(a)は「期限条件とplanned予約、AIの行はAIが停止していないとき」を要求する。begin手順1～4ではWORLD_OWNERがaccountとrefresh stateをロックし、L1～L8は取らず、候補の条件を再検査する。

ところが固定M2fでは、STOPの表を所有するのはWORLD_OWNERと異なるpostona_ai_stop_ownerである（supabase/candidates/postona_ai_v2/02_stop.sql:18-30）。RLSが有効、APIロールの直権限は取り消されている。06_grants.sql:19-30はSTOPの既存関数をG5/G3/G4 owner等へ用途を限定して付与するが、WORLD_OWNERに停止状態を読み取る権限を付与していない。02_stop.sql:48-77のlock_controls_v2/stop_lock_v2はL2のFOR UPDATE/FOR SHAREを取る関数なので、account取得後のbeginに転用すると設計§13.10.4のロック順の制約に逆行する。

実証したのは、設計のWORLD_OWNER SECURITY DEFINER門（x_access_expiry_v2、x_access_gate_v2）とbegin手順の前半を新規のローカル検証関数probe_x_refresh_begin_v2に写したもの。AI予約が正当にplannedで開始時刻内、STOP all/xが両方active、G4-007と既存rollout authorityがallowである合成条件を使った。beginはトークン読取・交付を実装する前で止めた。SQL本文は probe/probe.sql に保存した。

| 観測 | 実測 |
|---|---|
| AI due planned | 1 |
| 停止されていないall/x制御の行 | 2 |
| WORLD_OWNER controls_v2 SELECT | false |
| WORLD_OWNER STOP owner membership (inherit:set:admin) | false:false:true |
| WORLD_OWNER stop_lock_v2 EXECUTE | false |
| runnerの検証begin EXECUTE / workerのEXECUTE | true / false |
| G4 007 / refresh authority | allow / allow |
| 門 | ready |
| runnerからbegin → WORLD_OWNERの候補再検査 | SQLSTATE 42501: permission denied for table controls_v2 |
| 終了後state / generation / lease | idle / 7 / NULL |

STOP表を読む候補式は現行ACLでは実行できない。WORLD_OWNERのADMIN membershipだけでは権限は継承されず、EXECUTEも持たない。検証関数はSECURITY DEFINER中で別ロールに切り替える手法を使っていない。候補抽出とbeginの両方でSTOP確認を必要とするので、候補判定を省いたり、その場で権限を拡大したりせず、指示2の停止条件に従った。

## 3. 門とbeginの実際の競合（最終run-oqt3unty）

| 小規模試験 | 結果 |
|---|---|
| 合成期限と状態からgate=ready / refresh / blocked | PASS |
| 実begin検証関数がaccount UPDATE・state UPDATEを保持中 → gateのFOR SHARE SKIP LOCKED | PASS（busy） |
| gateがSHAREを保持 → begin | PASS（pg_stat_activityでLock待ちを観測、gateのCOMMIT後に進行） |
| 両順序のbegin候補行のSTOP照合 | FAIL（42501、同じ権限エラー） |
| deadlocks | 0→0 |
| 終了後の同じアカウント | idle、generation=7、lease NULL |
| 新しい更新資格交付・外部通信 | 0 / 0 |

ロックを保持していることを確実に観測するため、検証関数のロック取得直後にテスト限定の2秒待ちを設定した。候補照合・権限を変更していない。実M2gの開始競合、4呼出元の動作、負例N26～N32はこれで証明していない。

## 4. 設計担当の判断が必要

- 提案A: STOP_OWNERの読取専用STABLE関数を追加し、確認済みのuser/brand/providerに対するall/xの有効性だけをbooleanで返す（行・epoch・秘密を返さず、L2ロック無し、欠落はfalse）。WORLD_OWNERへの当該関数のEXECUTEだけを設計で決める。ACLとdownの期待差、呼出元を確定する。候補とbeginで同じ判定を使う。
- 提案B: WORLD_OWNERに必要列だけのSELECTと限定RLS policyを許可する。STOP表へのアクセス範囲が広がるため、Aとの比較・当該権限の明示決定が必要。
- どちらもロック無しの状態照合なので、確認直後のSTOPと実refresh通信の競合を、投稿開始でのSTOP再検査とどう整合させるかを確定する。旧経路への変更やSTOPの安全ゲートの省略は行わない。

ここでACL変更・W-G4Rの代役による権限回避を採らなかった。指示2の停止条件に従う。

## 5. RESULT.jsonと再現材料

全実行のハーネス原本を results/<run-id>/RESULT.json に保存した。

| ID | 内容 | 結果 |
|---|---|---|
| run-jy9sn3q7 | W-G4R構築初回。旧Phase1Gのfixtureにbrand一意制約がなくpreflight拒否 | FAIL |
| run-q96w4cj5 | 一意制約補完。Phase1Bの追加制約がmulti-providerの固定preflightと衝突 | FAIL |
| run-h_8da2d9 | 適用順調整後。実refresh migration 3本、01～08を含むW-G4R構築のsmoke | PASS（機能・競合試験は空の準備段階） |
| run-1l97r6zk | 初回の権限反例。gate-races stageはまだ空のため試験件数に含めない | FAIL |
| run-0_zkb6aj | 両順序の実競合、ACL不整合再現 | FAIL |
| run-oqt3unty | 門の4状態、両順序、deadlocks、ACL、stateを最終再現 | FAIL（設計ブロッカー） |

probeの各SQL/Pythonは最後の試験で実際に使ったローカル専用材料。probe/README.mdに再現方法。最終probe-permission.log、begin-first.log、gate-first.log、begin-after-gate.logも保存。一切の実トークン、APIキー、秘密値は用いていない。

**NOT_RUN**: 指示3～6（01～07の本実装、08変更、09とdown、TS/偽通信、機能試験6本＋回帰7本、W-G4全試験、W-G4Rの正式up/down、旧経路の全機能回帰、H3の並行・負例N26～N32）。初期の権限不整合の停止条件が理由。共有DB、本番、実Vault/token/OAuth/SNS/AI API、Edge公開/結線、rollout設定変更、push、PR、main変更なし。fixture内rolloutの合成enableは試験のみ。製品コード・SQL候補の差分なし。承認済み設計の修正を待つ。
