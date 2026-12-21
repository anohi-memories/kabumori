# 隔離B stage 07 / 98b の基準カタログ比較

**HOLD / NON_APPLY。** 新しいowner別基準の前後比較を、合成の固定観測で試す。
`before_forward07` と `after_rollback98b` はこの候補で対にする検査点。
旧98bが単独でこの検査点へ戻すという前提は採らない。既存Bの段階順とB先行を維持する。

## 固定入力

`SOURCE-AUDIT.jsonl` にデータの出所、完全コミット、パス、blob、SHA-256、照合した
書庫内の実ファイルを記録した。21a5cad4の2本、9846c0f、G3 stage 13、
cd375652のG5 auth-only 12の計5本を照合した。

- 固定されたG5認可3関数について、完全シグネチャ、結果型、言語、本文指紋、実行属性、
  ownerに限るEXECUTEを照合する。auth-only関数を観測した場合は同じ条件で検査する。
- G3のclaimと日次contextの識別にはstage 13の呼出契約を使う。合成基準でのG3本文指紋、
  owner名/OID、依存、付与権限と実効権限は、固定fixtureの値。stage 07直前の実際の
  G3本文やroleを推定せず、実際の日次contextの有無も採択しない。
- 対象6関数名ごとに観測の有無を明示する。空の結果は観測済みの不在を表す。
  キー欠落・余剰オーバーロード・重複証拠は拒否。ACLのNULLと明示値を区別する。
  認可で対象にする実効EXECUTEは、fixtureに固定した役割集合の比較に限定する。

ベースラインの期待SHA-256は呼出元が事前に固定する。両スナップショットをそれぞれ
固定ベースラインと照合し、同じ別定義への変更も拒否する。B識別、観測主体、phaseを
照合し、同じsnapshot識別子の使い回しを拒否する。依存・ACLリストの要素順は無視し、
内容を比較する。依存は渡された両方向の観測レコードを比較する範囲。

## 再現

Mac内の既存固定書庫のバイト照合と合成試験を実行する。

    python3 -B source_audit.py
    python3 -B -m unittest -v test_catalog
    python3 -B check_catalog.py \
      --baseline fixtures/baseline.json \
      --baseline-sha256 "$(cat fixtures/BASELINE.SHA256)" \
      --before fixtures/before.json --after fixtures/after.json

正常時は `SYNTHETIC_CATALOG_MATCH`、不一致は終了1。どちらも
`authorizes_execution=false`、実行リストは空、物理PG17は `NOT_RUN`。

## 残る固定ソースと実証

旧07 / 98bの原本は未回収で、本工程の再探索対象外。新しいowner別基準の採択には、
固定forward / rollbackと両チェックポイントの定義、正式な同意・共有受領・ロックwriter、
完全な日次stage 12とG3との接続、実owner・実効ACLが必要。合成fixtureにはこれらの
正式入力を入れていない。実際のカタログ取得とCONNECT境界、ロール到達性、
本文からの暗黙依存、証跡の真正性も未測定。Bの実適用・撤回・原点照合後にAを別承認し、
X・Threads同時通しを実施する。
