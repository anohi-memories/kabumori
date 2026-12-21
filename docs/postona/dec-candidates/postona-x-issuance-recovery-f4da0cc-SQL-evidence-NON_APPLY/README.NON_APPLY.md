# M1 再レビュー用 SQL 原本照合資料

対象 HEAD は f4da0cc08d3581ef4b91092a8b17ff0b4b75e782。許可範囲は G5/G3 の正逆4本の静的な同一性確認。候補のSQLとHEADは未変更。

- candidate/ のSQL 4本は候補コミットのGit blobから取得。anchor/ のSQL 4本は固定 e7f7c10 書庫の正規メンバーから抽出し、同コミットのGit blobとも照合した。
- SQL-EVIDENCE.tsv に、差分の有無、両方のcommit・tree・Git blob・収録メンバー名・バイト数・完全SHA-256を収録。比較結果は4組とも IDENTICAL。
- proof.git は該当2コミットと対象ファイルへ到達するための祖先ディレクトリのGit tree、SQL blob 4個だけを格納した部分Gitストア。元のコミット履歴や他のファイル内容を収録していない。全体checkoutや完全なfsckはこの部分ストアの対象外。

既存アンカー書庫 postona-x-issuance-recovery-e7f7c10-p2-NON_APPLY.tar.gz は 193,030 バイト、SHA-256 6df7964cf43ec4fc95b01fbfdf2aad8deefb960f4cdd39e30fe6121ab2e4f31f。81ファイル中47本がTS/TSXで、このレビューに無関係なモバイル処理・文体モジュール等とGit bundleが含まれるため、元書庫全体は収録していない。anchor/ は既存書庫からの必要最小限の実バイト。再圧縮した代用品は作成していない。

## この書庫だけで行える静的照合

展開ルートで実行する。Gitはローカル部分ストアだけを参照する。

    shasum -a 256 -c SHA256SUMS
    a=e7f7c10bc2b25832add115f16b5f243a61c6e769
    h=f4da0cc08d3581ef4b91092a8b17ff0b4b75e782
    git --no-lazy-fetch --no-replace-objects --git-dir=proof.git rev-parse "$a^{tree}" "$h^{tree}"
    for sql_file in anchor/sql/x-issuance-recovery/*.sql; do
      member="${sql_file#anchor/}"
      git --no-lazy-fetch --no-replace-objects --git-dir=proof.git show "$a:$member" | cmp "$sql_file" - || exit 1
      git --no-lazy-fetch --no-replace-objects --git-dir=proof.git show "$h:$member" | cmp "candidate/$member" - || exit 1
      cmp "$sql_file" "candidate/$member" || exit 1
    done

## 固定検証器の再実行に必要な別入力

変更していない verify.py は、上記の完全なe7f7c10書庫を SHA-256・サイズ・HEAD・tree で固定してから、その内部SQLと比較する。収録した抽出物だけでもM1のバイト同一性は独立確認できるが、検証器自身の入口を再実行するには、別途許可された経路で取得済みの元書庫が必要。元書庫の raw-sources は、追加で連鎖原本も照合する場合の入力。

    python3 -B candidate/sql/x-issuance-recovery/verify.py --trusted-sql-archive "$original_e7_archive" --verified-sources "$original_raw_sources"
    python3 -B candidate/sql/x-issuance-recovery/verify_inputs_test.py "$original_raw_sources" --trusted-sql-archive "$original_e7_archive"

LOCAL-VERIFY.log と LOCAL-CONTROLS.log は、Macに既にあった元書庫を使い、収録した候補側のファイルから実行した結果。レビュー先での再実行は未実施。HOLD / NON_APPLY。実PG17、SQL、GRANT、受付書込、レビュー登録、外部転送は未実施。
