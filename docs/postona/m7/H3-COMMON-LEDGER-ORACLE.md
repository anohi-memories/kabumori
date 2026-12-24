# H3 共通削除の費用台帳・独立期待表

設計76 v1.0 §5 のみ。第4候補に対する事前固定。

JSON SHA256 bb81bf0ac65e0a18ea8751330fc73871f112860d18042d3e045a710eee7cae45

固定 46件。5段階は所有権、両利用終了、未確定、消去後残数、成功の順。本人の条件を複数満たす負例では前の拒否が優先する。

- **ZERO** 台帳、呼出し、ユーザー紐付け、ブランド紐付け、処理記録、所有権の永続差分0。途中消去は全て復元。
- **ERASE** 本人の呼出し紐付けを忘れ、専用ブランドだけを対象にして本人の費用を仮名化。既存の金額・件数を保持。別人、無関係システム、共有ブランドのシステム行は全列不変。
- **STABLE** 追加の本人紐付け・二重消去なし。金額・件数、別人、共有ブランド、無関係システムの差分0。
- **ONCE** 重複効果なし。片方だけの実行と同じ足跡・総額・総数。
- **ISOLATED** 無関係な主体の変更0。
- **READ** 観察対象への書込み0。
- **EDGE** 合成の内部経路で順序・副作用を計測。
- **SERVICE** 本人のサービス終了だけ。
- **GATE** 公開門を維持。
- **STOP** 専用と確定できない対象の消去0。

## 固定した観測

|ID|準備|期待|行効果|
|---|---|---|---|
|L_user|対象が所有者と異なる|{"code": "lease_lost"}|ZERO|
|L_operation|別の操作ID|{"code": "lease_lost"}|ZERO|
|L_lease|別のリース|{"code": "lease_lost"}|ZERO|
|L_expired|期限切れ|{"code": "lease_lost"}|ZERO|
|L_released|返却済み|{"code": "lease_lost"}|ZERO|
|L_none|共通削除の所有なし|{"code": "lease_lost"}|ZERO|
|L_service|単体終了のリースのみ|{"code": "lease_lost"}|ZERO|
|L_reclaimed|交代後の旧所有者|{"code": "lease_lost"}|ZERO|
|priority_lease|所有なし＋サービス有効＋送信中|{"code": "lease_lost"}|ZERO|
|N_postona|POSTONAのみ未終了|{"code": "not_ready"}|ZERO|
|N_kabumori|かぶモリのみ未終了|{"code": "not_ready"}|ZERO|
|N_both|両方が未終了|{"code": "not_ready"}|ZERO|
|N_transition|一方が終了処理中|{"code": "not_ready"}|ZERO|
|N_priority|未終了＋費用不明|{"code": "not_ready"}|ZERO|
|B_call|本人AI呼出し処理中|{"code": "busy"}|ZERO|
|B_charge|本人の費用が未確定|{"code": "busy"}|ZERO|
|B_both|処理中かつ費用未確定|{"code": "busy"}|ZERO|
|R_left|消去後の対象残数が正|{"code": "remains"}|ZERO|
|R_partial|最後の消去だけを拒否、前段は変更可能|{"code": "remains"}|ZERO|
|R_late|複数の確認項目の最後だけ正|{"code": "remains"}|ZERO|
|O_settled|本人の確定行|{"code": "ok", "payload": "件数のみ", "footprint": "すべて0"}|ERASE|
|O_empty|対象0行|{"code": "ok", "payload": "件数のみ", "footprint": "すべて0"}|STABLE|
|O_exclusive|本人専用のブランド|{"code": "ok", "payload": "件数のみ", "footprint": "すべて0"}|ERASE|
|O_shared|他人と共有するブランド|{"code": "ok", "payload": "件数のみ", "footprint": "すべて0"}|ERASE|
|O_outside|別人と純システムの行|{"code": "ok", "payload": "件数のみ", "footprint": "すべて0"}|ERASE|
|O_sum|金額と件数を正確な数で対照|{"code": "ok", "payload": "件数のみ", "footprint": "すべて0"}|ERASE|
|O_replay|同じ有効な所有権で完了後に再実行|{"code": "ok", "payload": "件数のみ", "footprint": "すべて0"}|STABLE|
|O_lost|COMMIT後の応答消失から同じ所有権で再実行|{"code": "ok", "payload": "件数のみ", "footprint": "すべて0"}|STABLE|
|order|本人の対象と本人専用・共有ブランドが混在|["ai_calls_forget_user", "ai_calls_forget_system_brand:exclusive_only", "ai_ledger_erase_user", "ai_ledger_user_footprint:all_zero"]|ERASE|
|race_a|同じ本人・同じ有効リースの2接続、先行=a|両方が有効なまま直列完了できる場合はok→ok、二重消去0、他人差分0|ONCE|
|race_b|同じ本人・同じ有効リースの2接続、先行=b|両方が有効なまま直列完了できる場合はok→ok、二重消去0、他人差分0|ONCE|
|race_other|別人同士、共有ブランドあり|各人の範囲のみ。共有のシステム行の消去0、片方の失敗が他方の変更を巻き戻さない|ISOLATED|
|response|5種の応答文字列と入れ子を照合|失敗はcodeだけ、成功はcodeと件数だけ。本人・別人・操作・リース・ブランドID、仮名、原文、秘密値0|READ|
|rpc_erase|関数の署名とカタログ|public.common_account_ai_ledger_erase(uuid,uuid,uuid) → jsonb、SECURITY DEFINER、search_path空、lock_timeout=3s。引数名p_user_id,p_operation_id,p_lease_token|READ|
|rpc_role|権限表・実効権限・拒否時の行比較|アプリ実行権はservice_roleのみ。PUBLIC・anon・authenticated・その他の業務ロール0|READ|
|rpc_count|public.common_account_ai_ledger_remaining(uuid)|integer。本人の足跡すべて0なら0、残りありなら非0、参照による行変化0|READ|
|bodies|適用前後の既存4関数|呼び出す4関数の本文差分0|READ|
|saga|共通削除の内部手順を合成依存で追跡|かぶモリ終了・ログアウト完了後に消去、次に保管ファイル清掃、Auth削除直前にremaining=0を再確認|EDGE|
|preauth_left|消去成功後に残りが正|ログイン削除0|EDGE|
|preauth_zero|全前提成立・最後のremainingが0|最後の確認を経て初めて合成ログイン削除へ進める|EDGE|
|retry_busy|共通削除の内部経路でbusy|409・時間をおいて再試行の案内。ファイル消去0、ログイン削除0|EDGE|
|retry_lost|台帳COMMIT直後の応答欠落|応答不明の回はログイン消去0、再開時に同じ経済効果のまま最後の再確認を経て続行|EDGE|
|single_postona|postona単独利用終了|erase・remainingとも呼出し0、共通台帳の本人識別情報と費用を保持|SERVICE|
|single_kabumori|kabumori単独利用終了|erase・remainingとも呼出し0、共通台帳の本人識別情報と費用を保持|SERVICE|
|closed|製品の共通アカウント削除入口|HTTP 409、消去呼び出し0、Auth削除0、公開停止継続|GATE|
|brands_lost|終了前に専用ブランド一覧を確保できない|推測で作らず停止・報告|STOP|

## 未決定（判定から除外）

- 本人専用ブランドに属するシステム行を仮名にする指定と「システムの行は1つも変わらない」の境界はどこか。専用分の関数呼出順と、無関係なシステム行の不変だけ固定。
- 専用判定は過去・現在どの時点のどの権限を使うか。共有履歴、終了時点で一覧が消える場合の確保先と寿命はどうするか。
- サービス未登録・利用権なしを終了済みとみなすか。NULL引数・所有権が途中で切れた場合のコードは何か。
- busyの対象は本人だけか、本人専用ブランドや他人と共有中の処理も含むか。費用不明の確定条件は何か。
- 同時実行の待ちが3秒を超えた場合やDB例外の応答、リース更新・再取得の方法は何か。
- 成功時件数のキー、単位、再呼出時に初回件数を再掲するか、残数関数の集計単位と実行権・所有者・各種設定は何か。
- remainingがNULL・読取不能・負値の場合の扱いとHTTPコード、lease_lost / not_ready / remainsのHTTP対応は何か。
- 仮名の生成方式、全体集計以外の内訳維持、期限の正式決定はいつか。13か月は未確定。

## 前回分の申し送り

§4受入の記録のみ。正規退会の対象本人がX片付け権限を持つ間、同じ本人の旧入口直呼びでも本人のXを消せる。送信中の行、別人、ログイン、かぶモリの消去は0。SQL19の合否件数外。
