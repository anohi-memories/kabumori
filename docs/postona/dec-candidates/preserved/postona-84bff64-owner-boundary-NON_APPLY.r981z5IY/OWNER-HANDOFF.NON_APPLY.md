# 84bff64 のG5先行ロックとG3呼出の確認

**HOLD / NON_APPLY。** 固定HEAD `84bff64e28a989fc63b1632164947cfb8cd57ffd`。
Macの保存bundleを新規一時領域で復元して読み取った。既存の07 / 98b比較と
G5原本探索は本工程の対象外。

- bundleのstage 12は認可部分。別途収録される
  `private.postona_x_generation_context_lock_v1(uuid)` は拒否本体で、
  本文SHA-256 `ea790a268c45442d2c4c31958886500957c6197eecd575b8034454005b6614c9`。
  固定G3 stage 13が要求する本文指紋は
  `73c82aace742cadb189fd6f25e38a5e2b5aa90e24948e19a381093c502326630`。
  合成モデルも既存runの読取に限定され、先行ロック済みを入力で受ける。
- 固定stage 08/10/13のSQLを既存書庫からblobとSHA-256で照合した。stage 10のG3 writerは、
  schedule・トップXID・PID・LOGIN・親証拠を確認した後にG3側をロックし、元run証拠を
  保存してG5 binderを呼ぶ。G3と前段ownerの分離および限定EXECUTEを要求する。
- stage 09の投影から抽出した `private.postona_x_claim_write_proof_v1(uuid)` と
  `private.postona_x_bind_generation_receipt_v1(uuid,uuid)` の本文SHA-256は、
  stage 10原本の要求ピンとそれぞれ一致した。binderが要求するG3の新規run証拠本文も
  stage 08原本と一致した。この範囲で同一取引の証拠を受け渡す本文を確認できた。
  binder本文に明示的なG5行ロックは見当たらない。stage 09全体の原本、導入済みの
  owner/ACL、リンクINSERTに伴う暗黙の依存・ロックは未確認。
- 既存stage 12の投影ではreceiptがstate・consentより先に来る。state → consent →
  receiptを同じ取引で取得・保持してG3に渡す正本の入口は、84bff64からは確認できない。
  同一取引の証拠や既存runの照合を、実際の先行取得の証拠には使わない。

## 不足するインターフェース

G3 stage 13が呼ぶ、G5 ownerの
`private.postona_x_generation_context_lock_v1(uuid) RETURNS jsonb` の正式定義。
引数は既存の定刻バインドUUID。適用対象・同意と共有受領を正本から解決し、
Common Stop・G4の既存境界を保ったうえで、state → consent → receiptを
同一トップXIDの取得済みの証拠としてG3の初回ロックより前に引き渡す契約が必要。
G3後に呼ばれるbinderまで上位ロックを取り直さないことを固定原本で照合する。
新定義を採る場合は、stage 13の本文ピンとの対応も同じ固定版で採択する。

オフラインの照合コマンドは `python3 -B inspect_handoff.py > AUDIT.json`。
静的照合はPASS。後取り拒否の実装・実PG17・SQL適用・実効ACLはNOT_RUN。
