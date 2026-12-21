# 隔離BのG5適用・撤回ペアの事前照合

**HOLD / NON_APPLY。** 固定統合オーバーレイのSHA-256は `8171ce7a1a39711db16ba6444fecc9110ac9da98b3a6e66fdf23637766ec3139`。`dccb7988b10d566f36527d55d202fa77b3ec6d21` の固定レビュー書庫から確認。既存の `verify_g3_restore_inputs.plan_inputs` でオーバーレイとHOLDを読む。

既存の `build.py` と `verify_b_reverse.py` は13撤回段の順序・各テンプレートとの差分・入場と証跡ガードを対象にしている。今回の追加は、そのうち同じG5関数を置換する **forward 07↔B reverse 93、forward 12↔B reverse 98b** の段をまたぐ照合に限定する。G3の13↔98a、他の撤回段の検査は既存の範囲。

## 固定マニフェストでの結果

- 4段は隔離BのG5レーン。forward 07→12、reverse 98b→93の順と、各行の直前段・撤回側の独立前提を確認した。
- 固定レビュー投影4本を、書庫のベースと差分から再構成し、実バイトと投影のSHA-256を確認した。対象は `private.postona_x_generation_context_lock_v1(uuid)`。前後の本文ピンが対で反転し、07後と12前が一致する。98bの置換本文は投影同士で07の置換本文とバイト一致。各投影で同一ownerとACLの保持ガードを確認した。
- **選択した比較範囲で最初に欠ける原本は forward 07**。`8dfc228c62e9f00fdb51469f6e14b05c15a48ff7:checks/x-atomic-issue/owner-handoff/sql/07-g5-connect.NON_APPLY.sql`、19,084 B、blob `c3faad57fa91da3811a1a089f0335d30803b9a45`、SHA-256 `219cd457bb0837b201a2ecd28ad5983bf65a9941f0191dd297dadf2ca5bc1688` が必要。この書庫にあるのは19,082 Bの投影。B用98bも38,600 B、SHA-256 `183ba80fc0986972a10d3b23b1ae14508a838eac57fd79dada038e048fd403ac` の原本が必要。その他の厳密なパス・指紋はJSONに記録した。

```sh
python3 -B inspect_b_g5_pairs.py --overlay "$FIXED_B_OVERLAY" --archive-dir "$LOCAL_REVIEW_ARCHIVES"
python3 -B test_b_g5_pairs.py --overlay "$FIXED_B_OVERLAY" --archive-dir "$LOCAL_REVIEW_ARCHIVES" -v
```

前者は一致した範囲を出力し、終了値2で閉じる。後者の5試験で順序、所有者、欠損前段、本文ピン、置換本文と所有者ガードの変化を拒否。無加工SQL4本、実カタログ・実効ACL・物理PG17は **NOT_RUN**。原本の正式採択、G5 ownerの実測、直前段の確定・独立観測が揃うまで実行承認に使えない。レビュー済みの `cd37565`、元オーバーレイ、既存SQLは変更なし。
