# AutoReview 7660982215 の追補

基点 e7f7c10bc2b25832add115f16b5f243a61c6e769。
既存のローカル書庫 postona-x-issuance-recovery-e7f7c10-p2-NON_APPLY.tar.gz
SHA-256 6df7964cf43ec4fc95b01fbfdf2aad8deefb960f4cdd39e30fe6121ab2e4f31f。
同書庫の raw-sources を原本入力として使用する。依存と候補SQLは同じ e7f7c10 の Git ツリーを使用。
この書庫には差分・変更済みファイル・固定ピン・差分 bundle と無通信ログを収録。

作業コピーを固定 HEAD に復元し、原典を展開した後に実行する。

    python3 -B sql/x-issuance-recovery/verify.py --verified-sources "$raw_sources"
    python3 -B sql/x-issuance-recovery/verify_inputs_test.py "$raw_sources"
    dir=supabase/candidates/postona_ai_personal_save
    deno test --no-config --no-remote --cached-only --deny-net --deny-ffi --deny-run --no-prompt \
      "$dir/personal-daily-a09-issuance-recovery_test.ts" \
      "$dir/personal-daily-a09-stage09-claim-xid_test.ts" \
      "$dir/personal-daily-a09-stage09-read_test.ts" \
      "$dir/personal-daily-a09-x-claim-recovery_test.ts"

既存承認済み所有者経路の原本と実ACL採択まで HOLD。候補SQL・Worker本体は固定のまま。
物理PG17、volatile／LOCK、実ACL、writer静止、権限剥奪、レビュー送信は NOT_RUN。
