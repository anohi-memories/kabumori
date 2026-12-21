# POSTONA X 発行回復・発行時 scope の B 照合

`HOLD_NON_APPLY`。この入力で実行可能な段階は0件。B ランナーと固定段階表はそのまま。A のデータ・資格・証拠は B に入れない。PG17 は `NOT_RUN`。

- 段階表は既存 B overlay `dda191f120ee0f3dda1543e6be57b4d5281f0b08`。発行回復の正逆4本は `31bcd7df404d7bbcea56e74b8c43905daf08b060`、発行時 scope の forward 2本と差分は `007e07fd0b2606ca156d9c58f17c7f3588d2fec2`。全 SHA-256、SQL の Git blob、`prosrc`、owner lane と期待カタログは `MANIFEST.NON_APPLY.json` に記載。
- 前進の照合位置は X atomic forward 13 の直後、`threads/acl-observe` の前。候補順は回復 G5 → 回復 G3 → scope G3 → scope G5。G5 は共有容量受領・SNS別リンク、G3 は元 run・発行証拠を読む。G5 回復の定刻正本 `v_schedule` は未結線。scope G5 が定刻表を直接読むという前提は置かない。
- 撤回は `closure-and-handoff` の閉鎖区間で scope G5 → scope G3 → 回復 G3 → 回復 G5。対象入口を閉じ、依存する caller の撤去を確認する。新候補の同じ版に対する独立閉鎖証跡を取り直し、既存 98a が要求する前段を維持する。98a 以降の writer と参照元の撤回順は固定表どおり。scope の逆定義2本は未作成で、対象・owner・本文・閉鎖 ACL の照合と `DROP ... RESTRICT` の候補が必要。
- 期待は owner 限定の閉鎖作成、PUBLIC と無関係の LOGIN の実効 EXECUTE 不許可、既存 RLS 保持。実 owner、ACL、claim/独立 reader の LOGIN と物理接続、稼働世代、B 基準カタログ、確定・再封鎖の独立証跡は未確認。候補内では回復の A 専用の実体と scope の caller は未設定。B の構造検査から A の実行許可を作らない。
- 同じ版の原本が揃っていないのは定刻 01・07・09 binder・12・B 98a・B 98b。98b は B 生成 SQL の指紋を指す。旧 template やレビュー投影は採用できない。原本と同じ指紋を提示できても、この検査では収録可否の確認まで。

保存先の `B-OVERLAY.REFERENCE.json`、`007e07f.patch`、`stage09.TEST-PROJECTION.sql` はオフライン検査入力。最後のファイルは拒否対照専用。保存先から復元した作業コピーで次を実行できる。

```sh
python3 -B sql/x-b-issuance-review/guard.py --plan "$review/B-OVERLAY.REFERENCE.json" --scope-diff "$review/007e07f.patch"
python3 -B sql/x-b-issuance-review/test_guard.py --plan "$review/B-OVERLAY.REFERENCE.json" --scope-diff "$review/007e07f.patch" --stage09-projection "$review/stage09.TEST-PROJECTION.sql"
```

正常な照合の終了コードは `0`、入力の拒否は `1`。どちらも `authorizes_execution=false` と空の実行リストを出す。静的な関係の照合は PostgreSQL の実カタログや実効 ACL の観測を代替しない。
