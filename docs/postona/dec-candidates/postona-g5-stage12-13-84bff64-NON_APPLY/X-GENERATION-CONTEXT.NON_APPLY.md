# X 日次AIの確定済み発行文脈

判定は **HOLD / NON_APPLY**。隔離A向けの既存run読取モデルと、固定G3呼出に形を合わせたG5拒否定義を、P2の固定 `cd3756520c5c785b24c2f8fed2e89266b18de127` から分けた。候補SQLは既存関数を置換せず、先頭の実行ガードと関数本体の両方が `42501` を返す。B段階表と権限の変更はない。

## 固定した境界

- G3 forward 13の原文は5,048 B、Git blob `0a99e23245ed81c3bf608f75d558571ae949b5bc`、SHA-256 `5a34d4c2c7a092f27020c3ce7c6f1af85177b0a2d8615ea4556d87fac6a2382b`。51–59行のINVOKER claimがG5の定刻バインドUUIDを `private.postona_x_generation_context_lock_v1(uuid)` に渡す。60–69行はG5の `jsonb` から結果・run・定刻枠・UTC時刻・同意・設定版・撤回版・既存のG3枠番号を返す。G3で時刻をミリ秒表記にする既存投影は保全した。照合モデルでは元時刻のマイクロ秒を維持した。
- G5の旧12はレビュー投影の20,188 Bを照合。原文は20,190 Bの別ピンで、G3が要求する実装本文を復元済みとして扱わない。投影の115–148行は、前取引で確定した定刻バインド、G5上位ロック、既存共有受領の `FOR NO KEY UPDATE` と承認済み設定の `FOR KEY SHARE` を順に要求する。161–217行は、受領・確定済みのXリンク・現在の同意・元枠を照合して既存読取へ進む。設定OFFの固定原文は有効同意ポインタを消し、固定のproviderリンクは受領あたりSNSごとに最大1件である。候補は生成枠発行関数も子の発行関数も呼ばない。
- G5の定刻読取 `private.postona_x_generation_schedule_binding_v1(uuid)` は旧01のレビュー投影73–106行で、既存の確定・可視性、intentハッシュ、JST基準の週を照合する。実行判断には採択済みの供給元が必要。旧09の `private.postona_x_claim_committed_read_v1(uuid)` はB overlayで署名・ピン・独立読取レーンを確認した。
- G3の要求するG5本文ハッシュは `73c82aace742cadb189fd6f25e38a5e2b5aa90e24948e19a381093c502326630`。今回の拒否定義の本文ハッシュは `ea790a268c45442d2c4c31958886500957c6197eecd575b8034454005b6614c9`。この候補のSQLをstage 12として差し替えると、固定G3 13の照合を通らない。

## 無通信検査

```sh
python3 -B restore_g5_review_inputs.py --archive-dir "$LOCAL_REVIEW_ARCHIVES" --output "$SCRATCH_G5_RAW"
python3 -B verify_x_generation_context_contract.py --archive-dir "$LOCAL_REVIEW_ARCHIVES" --b-overlay "$SCRATCH_G5_RAW/B-OVERLAY.REFERENCE.json"
python3 -B -m unittest -v test_x_generation_context_model
```

合成モデルで、同一取引のG5上位ロック観測、現在の同意と世代、前取引で確定した同じ枠・受領・X runが揃う場合だけ `existing` を返す。OFF、別取引・別世代・別枠、受領欠落や未確定で文脈を拒否。正常を繰り返しても元の固定データを保持する。SQLの拒否解除・GRANT混入・誤ったB入力は静的検査で拒否。ecpg 17.11の検査は4つの外形文に限定。

実入口に必要な未採択事項は、G5定刻バインドと週証拠の正式な供給元、共有受領・同意と全writerを同じ上位ロックで検証する所有者境界、独立読取の実LOGIN・物理接続・実効ACL。実PG17、PL/pgSQL実行、適用・撤回、実カタログは `NOT_RUN`。07、98b、既存Threads・通常予約への変更は含まない。
