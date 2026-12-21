# G5 forward 12 P2 認可部分

**HOLD / NON_APPLY。再レビュー対象。**

## 基点と範囲

受付に残った書庫 `postona-g5-forward12-9ee1316-static-review-NON_APPLY.tar.gz` の29,299 B、SHA-256 `dee10b6bd892bd9a4891f601e8485691310ffcc18c78c424f72f632a16a22bec`、全入力の指紋を照合した。書庫が指す旧HEAD `9ee1316b1e58a641d96f883e60e44606671bcea2` と旧base `d7b29c9d9e633b1654a963ffd21464d610e78ed9` は、確認したMacローカルのGit保管先に無かった。収録された10ソースファイルの実バイトから、独立した検証基点 `d4b9cf5d4daeef03772f073c183bc63449f51634` とブランチ `non-apply/g5-forward12-p2` を作成した。差分3点はこの新しい基点からのGit出力。

この候補で提供するのは `private.postona_x_daily_g5_lifecycle_v1(uuid,text,bigint)` の認可部分だけ。G3 13 が要求する完全stage 12の `private.postona_x_generation_context_lock_v1(uuid)`、07、98b、X解除の接続は未採択。X解除候補はG4ワークスペース先行で、同じG5ロックの保持を確認できていない。

## P2修正

- **P2-1**。設定OFF／内部OFF、v5同意確定、A observer、共有生成枠発行の4 rawファイルを、正式なバイト数・Git blob・SHA-256で照合し、5関数のprosrcを固定値と照合。照合済みのcommit・path・blob・ファイルSHA-256・本文SHA-256を `G5-WRITER-PREFIX.NON_APPLY.json` に記録。rawの不在・不一致や本文ピン不一致では、writer採用結果を出さず終了コード2で閉じる。
- **P2-2**。宣言は正規化した全文で戻り型、PL/pgSQL、VOLATILE、SECURITY INVOKER、空のsearch_pathまで照合。SQL postflightも同じ属性、関数種別、引数名・既定値、prosrcと既存owner/ACL条件を要求する。旧検証器がSTABLE改変を受け入れることを再現し、新検証器が拒否することをテストした。SQLのファイル指紋を更新した。adapterの本文は既存の固定ハッシュ `b1157de7d83072108f809347adcafed06fcd7bbe62b1b6d79e6a78f837e8dbfe` を保持している。
- **P2-3**。日次依存とwriterの検証器を実行し、実行コマンド・終了コード・出力を `evidence/` に記録した。Bオーバーレイはdccb7988書庫から対象ファイルだけを抽出再構成し、正式blobとSHA-256が一致した。照合コードは原典上のアンカーの順序までを確認する。未列挙のロック、呼出の完全性、Common Stopから先の競合、実効ACLとownerの来歴は別の証拠が必要。

## ローカル再実行

元書庫・rawをGitに同梱していない。Macの既存ローカル保管先を読み取り、別の一時ディレクトリへ固定ピン付きで復元できる。

```sh
python3 -B restore_g5_review_inputs.py --archive-dir /Users/Shared/autoreview/inbox --output ../review-inputs-local
python3 -B verify_g5_forward12_daily_dependencies.py --archive-dir /Users/Shared/autoreview/inbox --b-overlay ../review-inputs-local/B-OVERLAY.REFERENCE.json
python3 -B g5_writer_prefix_evidence.py --git-store /Users/yuya/Developer/kabumori --raw-dir ../review-inputs-local
python3 -B test_g5_writer_source_pins.py --git-store /Users/yuya/Developer/kabumori --raw-dir ../review-inputs-local
python3 -B -m unittest -v test_verify_g5_forward12 test_g5_writer_order_model
```

ecpgは外側のSQL文の構文処理のみ。実PG17、PL/pgSQLのサーバーコンパイル、SQL適用、GRANT・実効ACLは **NOT_RUN**。この資料は採用や実行の承認を示さない。
