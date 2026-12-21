# G5 stage 12 → G3 stage 13 の取引証拠

判定は **HOLD / NON_APPLY**。P2 認可候補 `cd3756520c5c785b24c2f8fed2e89266b18de127` と、既存の閉鎖境界 `e2210897835d73050847c5dc9dd7a5690758fe9c` を基点とした検査差分。原典は既存の固定書庫と B overlay から読み取り、原本を新候補に同梱しない。容量・観測の原本は `a10a2db9424db036520081e797febec60c36b631` で照合した入力と同じフルピン。証拠 JSON にパス、commit、blob、SHA-256、確認状態を記録した。

## 固定ソースの契約

- G3 13 の 13–16 行は G5 の `private.postona_x_generation_context_lock_v1(uuid)` に VOLATILE / SECURITY DEFINER / 空 search_path と本文 SHA-256 `73c82aace742cadb189fd6f25e38a5e2b5aa90e24948e19a381093c502326630` を要求する。51–69 行の SECURITY INVOKER claim は既存引数名 `p_intent_id` のまま G5 の定刻バインド UUID を渡し、返った JSONB の8項目を投影する。G3 側の claim LOGIN は未設定。B/A の stage 12 は G5、13 は G3 の計画上の担当であり、現在 DB の proowner は未観測。
- 容量原本の 24–58、133–141、224–237 行。受領は不変の singleton で、共有生成IDと受領IDはそれぞれ一意。保存された `issuer_xid xid8` は DB が取得した取引 ID。発行直後の `inserted_pending_commit` は取引の確定を意味しない。stage 12 の投影は、前の取引の受領・承認・該当する既存リンクに対して committed・snapshot 可視・現在 XID と別の三条件を検査する。`pg_xact_status` と可視性は COMMIT 時刻を提供しない。
- 容量原本の 116–129 行が要求する A 観測関数3本の本文ピンは真正な観測原本と一致。観測原本の 157–201、286–299 行では INVOKER が Common Stop controls と G4 接続・関連行を直接ロックする。この経路を G5 側の所有者別 handoff へそのまま流用する根拠はない。
- 旧 stage 12 のレビュー投影では、既存分岐は受領ロック下で確定リンクを読み、G5 witness の書込みより前に戻る。ここでの `postona_x_claim_committed_read_v1(uuid)` 呼出は claim LOGIN の READ COMMITTED / read-write 取引内。COMMIT 応答喪失後の別LOGIN・別物理接続・RR READ ONLY の回復は、この呼出だけでは証明できない。stage 09 の raw 本文と呼び分けを確認する必要がある。
- 新規分岐の投影は、G5 上位確認と共有受領の `FOR NO KEY UPDATE` の後に、同一 schedule / トップXID / backend / SESSION_USER の witness を作る。Common Stop 経由の G4 証拠の scope・世代・親ハッシュを確認し、耐久 state → consent を保持してから G3 writer を呼ぶ。投影で G3 呼出後に見えるのは同一 witness の掃除・最終時刻判定。stage 10 の G3 writer と stage 09 の G5 binder の本文、および例外捕捉時の実際の巻戻しはこの検査では証明できない。容量発行入口の明示呼出は当該投影にない。
- 07 と旧 98b テンプレートのレビュー投影では復元する関数本文が一致する。投影の本文 SHA-256 は `57f25c5e3a30e39c922575e4c434dd2f240832dcc072513850ec96796bead828`、実定義に期待する復元先の本文ピンは `688e84cc9e47da5165e7d59a8dcd7178f46a25bb836408c90920b6d11d44c906`。物理 B の 98b は 98a の独立証跡を要求する別の生成 SQL。実行の判断には正逆原本と実カタログが必要。

## 実行対象になる前の不足

G5 12 の期待 raw blob `f2a6374c504822c790406c2e01e557eefc36dff9` / SQL SHA-256 `ff89cbdacb118e256d4f06a4b23f5d8fbb1596186e9d9c3419b36e1bf49449c6` または独立レビューを経た新しい 12/13 の両ピンが必要。加えて、正式な定刻バインド・週序数・同意の供給元と全 writer の上位順、stage 09/10 の正本、同一 XID の writer と ACK 不明時の独立 reader の呼び分け、実 owner/LOGIN/実効 ACL、B の 07/98b 原本と独立 98a 証跡が未確認。既定の SQL 拒否を保ったまま、変更はオフライン検証のみに限定。

## 再実行

```sh
python3 -B restore_g5_review_inputs.py --archive-dir "$local_archive_dir" --output "$new_raw_dir"
python3 -B verify_x_generation_context_contract.py \
  --archive-dir "$local_archive_dir" --b-overlay "$new_raw_dir/B-OVERLAY.REFERENCE.json"
python3 -B test_x_generation_transaction_evidence.py \
  --archive-dir "$local_archive_dir" --b-overlay "$new_raw_dir/B-OVERLAY.REFERENCE.json"
python3 -B -m unittest -q test_x_generation_context_model
```

証拠には既存/新規の静的分岐確認、CLIの原本欠落・投影代用拒否、共有発行の挿入・同一取引ガード除去・G3後の上位再ロックの静的否定例を保存。実 PG17、SQL 実行・適用、実効 ACL、実 SNS は NOT_RUN。
