# H3 SQL 19 決まった後の追加

設計78 §4・§5。前46件を保持。追加39件。

JSON SHA256 00ffbed1e80dfc2a4ee62697d4a5f5bba2f0910a81773eda77343095535464ea

- O_exclusive は計算名のブランド行が消えた後。残っていれば専用でもnot_ready。対象システム呼出しのみ削除する。
- O_shared・race_other は他人名の共有。本人名で共有中ならnot_ready。本人名を持つ他人行は変えない。
- brands_lost は証明不能なら停止。設計78では終了前一覧の永続化は不要。計算名の不在が証明になり、残存ならnot_ready。
- N_priorityの費用不明はnot_ready優先。上限確定はbusyではない。B_chargeは未確定の予約。
- orderは本人名を関数内で計算。消去対象のシステム呼出しと台帳のシステム行を区別する。

|ID|準備|期待|変化|
|---|---|---|---|
|A_null_user|userだけNULL|lease_lost|差分0|
|A_null_operation|operationだけNULL|lease_lost|差分0|
|A_null_lease|leaseだけNULL|lease_lost|差分0|
|A_absent_postona|postona未登録・他は終了済み|ok|本人のみ、全額・件数維持|
|A_absent_kabumori|kabumori未登録・他は終了済み|ok|本人のみ、全額・件数維持|
|A_absent_both|both未登録・他は終了済み|ok|本人のみ、全額・件数維持|
|A_own_exists|本人名が1人専用のまま残存|not_ready|差分0|
|A_shared_exists|本人名に別人も所属|not_ready|差分0|
|A_past_member|別人の所有する名前に以前所属|ok|元所属ブランドのシステム行と別人行を全列保持|
|A_foreign_live|他人の個人・共有・全体のシステムに処理中あり|ok|対象外の行は全列維持|
|A_foreign_same|本人名の別ユーザー呼出し|ok|別ユーザー行は全列維持|
|A_own_system|本人名の完了システム呼出しと無関係のシステム費用|ok|前者のみ除去、純システム台帳は全列維持|
|A_busy_sys|本人名の処理中システム呼出し|busy|差分0|
|A_reserved|本人予約 reserved|busy|差分0|
|A_sent|本人予約 sent|busy|差分0|
|A_upper|本人の費用不明で上限確定|ok|金額・履歴維持、本人紐付け消去|
|A_claim_lock|別接続で持ち主行をロックし、3秒超保持|busy|差分0|
|A_expiry|取得後の実待機中に期限を越す。3秒未満で解放|lease_lost|差分0|
|A_locked|処理途中に別接続で持ち主行のロックを試す|取得不可|延長・再取得なし|
|A_exception|通常のDB例外を注入|例外伝播|差分0|
|A_POLICY_TEXT_MENTIONS_USER|POLICY_TEXT_MENTIONS_USER|remains|差分0|
|A_POLICY_KEY_CONFLICT|POLICY_KEY_CONFLICT|remains|差分0|
|A_counts|5分類の件数が区別できる構成|ok＋calls, reservations, usage_events, budget_buckets, budget_policies の今回の件数のみ|実際の件数と一致|
|A_second|直後に再実行|ok＋全5件数0|差分0|
|A_null_remaining|remaining(NULL)|NULL|差分0|
|A_sum_remaining|本人と計算した本人名システム分の残数が混在|合計、別人の行を加算しない|差分0|
|A_acl_remaining|残数の実効権限・設定|service_roleのみ、SECURITY DEFINER、空search_path、STABLE|差分0|
|A_late_system|消去後、ログイン削除前に本人名システム呼出しを追加|remaining>0、削除停止|Auth削除0|
|A_http_lease_lost|内部経路 lease_lost|既存の持ち主交代応答|後続のファイル・ログイン削除0|
|A_http_not_ready|内部経路 not_ready|409 SERVICE_CLEANUP_INCOMPLETE|後続のファイル・ログイン削除0|
|A_http_remains|内部経路 remains|409 SERVICE_CLEANUP_INCOMPLETE|後続のファイル・ログイン削除0|
|A_http_busy|内部経路 busy|409 AI_LEDGER_BUSY「AIの処理がまだ終わっていません。時間をおいてもう一度お試しください。」|後続のファイル・ログイン削除0|
|A_remaining_null|最終remaining null|500 FAILED|ログイン削除0|
|A_remaining_negative|最終remaining negative|500 FAILED|ログイン削除0|
|A_remaining_unreadable|最終remaining unreadable|500 FAILED|ログイン削除0|
|A_remaining_positive|最終remaining positive|409 SERVICE_CLEANUP_INCOMPLETE|ログイン削除0|
|A_pseudo|本人識別子の置換|既存ai_ledger.new_erased_subjectを使用|各行の金額、日時、機能名不変|
|A_derive|ブランド入力を設けず既存関数で本人名を計算|既存計算と一致|新しい対応表0|
|A_no_retention|期限付き自動削除|追加0|期限処理を実行しない|
