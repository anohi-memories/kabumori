# POSTONA 隔離BのG5所有者契約の事前照合

**HOLD / NON_APPLY。** 永続同意・共有生成受領の既存定義を読み、G3 stage 13が要求する
G5先行関数への接続を検査する。既存のstage 07 / 98bカタログ比較の前に置く。

## 固定ソースで確認したこと

| 入力 | 機械照合の範囲 |
| --- | --- |
| 72932b37の固定コンテキスト | 永続同意DDL、v5確定writer、Aの観測関数、共有受領の発行、SNS別リンクを実バイトで照合。a63cc164の容量原本と永続同意2本の完全ピンを、34b8a28、dccb7988の審査資料にも照合した。 |
| 永続同意 | 設定writerはG5の利用権入口 → Common Stop controls → G4 workspace → state UPDATE。v5確定はG5の利用権入口 → controls → 観測 → state UPDATE → 同意INSERT → pointer更新。別のOFF入口はowner内の候補で、未採択の入口を拒否したまま。 |
| A専用の共有受領 | 容量writerはG5利用権入口、Aのcontrols・G4観測、state UPDATE、consent SHARE、receipt UPDATEの順。A観測の2関数の本文指紋を容量writer内の期待値と照合。受領表の不変トリガーとowner ACL、同一取引のSNS別リンクが確定済みの受領を読むことも確認。 |
| G3 stage 13 | 未加工SQLのGit blobとSHA-256を確認。INVOKER claimは、`private.postona_x_generation_context_lock_v1(uuid)` の SECURITY DEFINER、VOLATILE、固定search_path、および本文SHA-256 `73c82aace742cadb189fd6f25e38a5e2b5aa90e24948e19a381093c502326630` を先行条件にする。 |
| dccbのstage 12投影 | G5側contextとG3側writerの別owner条件、consent/stateの同一G5 owner条件、receipt NO KEY UPDATE → Common Stop/G4 → state SHARE → consent SHARE → G3呼出の記述を確認。未加工SQLの照合対象からは除外。writer網羅ピンは未設定。 |

容量writerとstage 12の投影では、receiptとstateのロック順が逆に見える。
両者が先行する同じG5のロックで同じ対象について直列化されるかは未証明。
A観測内のロックと、隔離Bで採択する実owner・実効ACLも別に立証が必要。
SQLの固定バイトと限定アンカーから得た結果で、実DBでの競合、ロックの保持、writerの網羅性は未観測。

## 実行

    python3 -B -m unittest -v test_preflight
    sh check_before_catalog.sh
    python3 -B preflight.py --stage12-raw /path/to/raw/12-g5-orchestrate.NON_APPLY.sql

終了1は入力不一致。終了2は検証済み範囲を記録したHOLD。
現候補では正式なwriter網羅・先行ロック証拠が未採択のため、後段のカタログ比較は
`NOT_RUN`。旧比較器のソースは元のコピーを使う。Bを先に実証し、AのX・Threads通しは別承認。

次の固定入力は `dccb7988b10d566f36527d55d202fa77b3ec6d21` の
`checks/x-atomic-issue/atomic-final/sql/12-g5-orchestrate.NON_APPLY.sql` の未加工バイト。
20,190 B、Git blob `f2a6374c504822c790406c2e01e557eefc36dff9`、
SHA-256 `ff89cbdacb118e256d4f06a4b23f5d8fbb1596186e9d9c3419b36e1bf49449c6`。
入手後はG3の先行本文ピンとの一致を照合する。その後も正式owner・writer網羅と共通ロック
の証拠が揃うまでHOLD。旧07 / 98bの原本探索は本工程の対象外。
