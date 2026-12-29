# Threads手動予約の配信候補（H2 第29件・公開不可）

## A1 再利用
- 007（現行）・009・013と04・15の手動専用claim_due、preflight、record、release_unsentをthreads_worker_store.tsから呼ぶ。AIは別のstart台帳。Xの日次枠は使わず、Threadsにpublish_enabledを求めない。
- threads_worker_http.tsの閉じた入口、認証、件数だけの応答とthreads_dispatch.tsの世代比較、結果不明、期限切れ処理を使う。e2etestは合成試験専用で製品には取り込まない。
- AIのthreads_sender.tsは作成と公開が別で、呼ぶ側が間を確認する。手動用には既に同じ二段送信とbeforePublishを持つsocial/threads_send_port.tsを使う。AI開始用RPCはAIの権限と台帳が必要なので呼ばず、共通の08の資格読取と15の更新判定を使う。

## A2 足りないもの
1. SQL20とx_manual_source.tsの予約＋リース指定に相当する手動Threads用の23とdown。発行済みの印は資格を含めず予約行のリース単位で残す。
2. credentialForへの予約ID・リースの引き渡し、worker権限での取得と既存の二段送信の接続。
3. 専用Edge入口。公開スイッチはfalse。自動起動・デプロイは対象外。テストは合成データ・ローカル限定。

## A3 渡す条件と停止
予約をロックし、手動、時刻到来、claimed、担当と期限、一致するアカウント、未発行を確認。本人・作業場所と接続、サービス世代、資格世代、更新中でないこと、資格期限を既存の判定で照合する。全条件を満たした時だけ一度発行。送信開始前とコンテナ準備後に同じ予約・リース・世代で再確認する。資格や本文は記録しない。公開結果が不明ならuncertain、記録不能ならリース失効後の回収に任せる。どちらも再送しない。
