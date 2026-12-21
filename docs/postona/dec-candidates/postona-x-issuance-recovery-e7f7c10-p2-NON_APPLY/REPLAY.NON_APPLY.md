# 7660537625 の P2 修正資料

基点と候補の完全 Git ID は BASE.txt と HEAD.txt。差分は DIFF.patch。
SOURCE-FILES.txt は候補ツリーから直接収録。old bundle と組み合わせて復元できる差分 bundle も同梱。
raw-sources の原本8本は SOURCE-PINS.NON_APPLY.json で照合する。
`34-09-g5-binder-and-readback.PROJECTION.sql` は原本拒否の対照専用。

```sh
shasum -a 256 -c SHA256SUMS
python3 -B sql/x-issuance-recovery/verify.py --verified-sources raw-sources
python3 -B sql/x-issuance-recovery/verify_inputs_test.py raw-sources
dir=supabase/candidates/postona_ai_personal_save
deno test --no-config --no-remote --cached-only \
  "$dir/personal-daily-a09-issuance-recovery_test.ts" \
  "$dir/personal-daily-a09-stage09-claim-xid_test.ts" \
  "$dir/personal-daily-a09-stage09-read_test.ts" \
  "$dir/personal-daily-a09-x-claim-recovery_test.ts"
```

HOLD。PG17 物理接続、SQL 適用、GRANT、実 LOGIN、実効ACL、socket、起動世代、RLS、
共有模擬容量を両SNSで使う実受入は NOT_RUN。G5 定刻正本と binder 原本は未照合。
