# Xの日次発行を同じ取引の証拠で照合する候補

**HOLD / NON_APPLY**。固定基点 `9e9ab26d1945cd730bdcb533138a6fb19bf67295`。G5・G3の独立した読取関数案と、COMMIT応答不明時だけ動くA09の無通信Worker結線を追加した。既存v1・actor・ロール・権限・writer・Threads／通常予約／手動投稿には差分がない。

## 原典で確認できたもの

| 固定入力 | 照合できた内容 |
| --- | --- |
| 72932b37の冷再現入力、レビュー7517953205 | 既存G5容量台帳の `receipt_id/generation_run_id/issuer_xid`（容量DDL 24–45行）と、G5 provider linkの `provider_run_id/capacity_receipt_id/issued_xid`、一意制約（c433 link DDL 18–31行）。共有生成受領の `issuer_xid` とX子発行の `issued_xid` は別の取引。 |
| 34b8a28の固定差分、レビュー7531942050 | raw stage 08の22–30行はG3の `schedule_id` 一意、`run_id`、`writer_xid xid8`、writer PID/LOGIN。raw stage 10の72、193–224行は元runをINSERTし、同じ statement で同じ XID の発行証拠を保存して G5 binder を呼ぶ。新しい証拠DDLが必要かは、未照合の原本と実効カタログが揃うまで未決。 |
| dccb7988の固定差分、レビュー7532898207 | raw stage 13のclaim呼出・返却。G5定刻DDL/読取とstage 09のX binderはレビュー投影まで。stage 09投影134–136行はlink XIDの意味を示し、既存readerは239–265行で保存XIDを内部照合する。投影は生SQL・設置済みカタログの証拠に使わない。 |

対応する完全commit、Git blob、SHA-256、raw／投影の別は `sql/x-issuance-recovery/SOURCE-PINS.NON_APPLY.json`。固定原本8本を機械照合した。候補が参照する列は G5 容量13・link8、G3 runs11・発行証拠8。G3 prelock proof の読取21キーと stage 10 が生成する全35キー、固定 claim → stage 02 → 13 の署名と前後の本文指紋も照合した。G5 定刻と X binder は原本未照合としてマニフェストに記録している。

## 差分の境界

- G5案 `private.postona_x_issued_run_recovery_v1(uuid,xid8)` は、確認済みG5共有受領・X linkを読み、それぞれのXIDの確定／可視性と定刻投影に対する本人・workspace・アカウント・世代・受領の一致を条件にする。定刻の表・列・ownerを投影だけから採択せず、owner内の定刻読取箇所はNULLで閉じたまま。解除にはrawの定刻DDL／writerとX binderの照合、正式owner・カタログの採択が必要。
- G3案 `private.postona_x_issued_run_evidence_read_v1(uuid,xid8)` は保存 `schedule_id/writer_xid` で証拠を引き、元runと不変の事前証拠を照合する。返却するXIDは保存列由来。現行runのFORCE RLSは維持し、不可視や一意な行が取れない場合はNULL。G5の表を直接参照しない。
- どちらも文書用のforwardと正確な閉鎖定義だけを撤回する `DROP FUNCTION ... RESTRICT` を分けた。常時拒否の先頭ブロック、NULLの実読取設定、新設関数のPUBLIC既定EXECUTEの撤去と作成後閉鎖確認を持つ。reader `postona_x_issuance_recovery_reader` の正式LOGIN・最小EXECUTE/USAGEは `MANIFEST.NON_APPLY.json` の未採択項目。実際のGRANT・ロール作成を含まない。
- Workerは元claimのCOMMIT応答不明の時だけ専用の合成接続を借り、`REPEATABLE READ READ ONLY` の1文でG5/G3を呼ぶ。接続実測に相当する観測はLOGIN、PID、物理接続、ローカルprimary、DB OID、system identifier、postmaster起動世代、reader XID未割当、claim XIDの確定と同じsnapshotでの可視性。両者の元定刻・元run・保存XID・本人/workspace/アカウント・接続世代・共有受領を照合し、確定情報だけを返す。開始許可や生成・追加消費・保存・送信は起動しない。実claim側からこの独立照合に必要な起動世代と元scopeを捕捉する正式な供給元は未接続。

## B先行とA受入の関所

BはAのデータ・fixture・証拠を持ち込まず、既存の空構造に対して別承認で同版の所有者・ACL・前進／撤回・原点カタログ一致を採取する必要がある。順序は候補レビュー上のG5→G3、逆はG3→G5。従来のB段階表や既存ランナーへの実行登録は含まない。AはそのB実測後に、G5定刻正本・X binder・発行時scope捕捉、G3 FORCE RLSの実効可視性、Bと別の実接続とreader ACLを照合し、隔離AのX/Threads併走を確認する。

## 権限と撤回の候補条件

固定 stage 08/10 は非super LOGIN から G3 owner と前段 owner への SET 到達を拒否する。既存承認済みの所有者経路を原本・実効ACLで採択するまで **HOLD**。A/B の所有者分離を維持する。独立 reader の直接 LOGIN と owner への所属・SET 到達なしは未実測。

暫定SET・恒常SET・superuser経路は未採択。撤回手順の前提は Worker の `issuanceRecovery: null` の明示、またはジョブ停止の後に行う、別主体による静止確認。既に処理中の読取が閉じたことを独立確認するまで撤回を進めない。不明な元試行は `unknown` のまま保持する。プロパティ欠落／`undefined` は既存 reader 選択の入力として扱う。続いて、この追加だけの EXECUTE と不可欠な USAGE を外して実効閉鎖を確認する。その後、所有者別に発行回復の G3 → G5 の限定定義を撤回し、別接続で不在を確認する。実 LOGIN、ACL、実カタログ、Unix socket と再起動世代、FORCE RLS、共有模擬容量の受入は HOLD。

## system_identifier の型条件

ローカル PostgreSQL 17.11 の bootstrap catalog `share/postgresql@17/postgres.bki` の
`pg_control_system`（OID 3441）の第3 OUT 引数 `system_identifier` は OID 20。
同カタログの OID 20 は `int8`（signed bigint）。候補 SQL はその列を text で返す。
この入口が既に要求していた正の10進正規形を維持し、最大値を 9223372036854775807 に制限する。
符号・先頭ゼロ・空白・数値への暗黙変換を受け付けない。
この根拠はインストール済みの静的カタログ原本。物理 PG17 の属性・volatility・ロック挙動は未観測。

## SQL の信頼アンカー

候補とは別に保存済みの e7f7c10 書庫を必須入力とする。書庫の完全 SHA-256
`6df7964cf43ec4fc95b01fbfdf2aad8deefb960f4cdd39e30fe6121ab2e4f31f`、
完全 HEAD と tree を照合し、G5/G3 の正逆4本をヘッダ・本文込みで全バイト比較する。
4本は起点 31bcd7d の固定SQLと同一。候補側で更新された指紋はアンカーにならない。
書庫、固定ID、または必要メンバーに不一致・欠落があれば拒否する。ACL／停止契約も全キーと値を固定して照合する。
`verify.py` は候補ディレクトリのSQL名をサブディレクトリまで列挙し、
固定された4本の通常ファイルと一致する場合だけ比較に進む。余分・欠落、大小文字だけが異なるSQL名、SQLまたは下位ディレクトリのシンボリックリンクは拒否する。
この一致は固定SQLの同一性だけを示す。字句検査は既知の読取構造の補助で、SQLの一般的な安全判定は行わない。

## 無通信再現

```sh
dir=supabase/candidates/postona_ai_personal_save
python3 -B sql/x-issuance-recovery/restore_sources.py \
  --archive-dir "$local_archives" --output "$new_scratch_source_dir"
python3 -B sql/x-issuance-recovery/verify.py --trusted-sql-archive "$trusted_e7f7c10_archive" --ecpg "$installed_ecpg" \
  --verified-sources "$new_scratch_source_dir"
deno test --no-config --no-remote --cached-only \
  "$dir/personal-daily-a09-issuance-recovery_test.ts" \
  "$dir/personal-daily-a09-stage09-claim-xid_test.ts" \
  "$dir/personal-daily-a09-stage09-read_test.ts" \
  "$dir/personal-daily-a09-x-claim-recovery_test.ts"
```

ecpg 17.11は外側SQLの構文を検査。Worker の試験は実際の候補入口で claim/borrow/BEGIN/SELECT/ROLLBACK/discard と代替 reader の呼出を捕捉する。拒否時に開かなかった接続と実際に送った文を順序込みで比較する。新しい読取経路が選ばれた後は旧経路へのフォールバックがない。発行、消費、保存、送信の実ポートは未接続。実カタログの副作用は採取していない。PL/pgSQL内部のDB実行、SQL適用/撤回、実カタログ/ACL、物理B/A、投稿は **NOT_RUN**。
