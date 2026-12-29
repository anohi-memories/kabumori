# H2-30｜Meta通知・非公開の候補

指定の候補8から開始。SQL 24までと26、25なし。偽の署名と合成fixture。PG17は一時Unixソケット1つ、TCPなし。Denoは専用キャッシュと --cached-only、外部通信禁止。試験のサーバー接続だけ自分のソケットを許可した。最終回は全項目合格。

|項目|確認|
|---|---|
|C1|本人の手動認可、予約取得、AIの送信資格取得、更新開始を拒否。他人・X・利用状態を比較。|
|C2|対象接続、紐付け、資格保管、OAuth状態、合成の資格を削除後に確認。ログイン、他人、X、サービスの比較一致。|
|C3|更新中・不明、手動送信中・不明、予約結果不明、AI開始・不明・遅着未確定を保留。確定後に同じ受付番号で完了。|
|C4|並列2件、再送、再接続後の再送と古い初着。新世代に操作なし。未知IDも受付。|
|C5|別接続のライフサイクルロック競合、退会開始、サービス終了開始で安全停止。既存の終了処理を維持。|
|C6|受付INSERT・世代記録UPDATEの故障で503、停止と記録の部分反映なし。接続不能・入口閉鎖も503。|
|C7|26前とdown後、upと再upのschema/roles/databasesのバイト差分0。受付ありdown拒否・残存確認。発行時刻、世代、更新、AI、手動、予約不明のガードを各々外すと対照との違いを6/6検出。|
|C8|AI、自動運転、サーバー、通知、追加HTTP契約は順に 167/167、228/228、603/603、9/9、11/11。Deno型検査合格。署名・公開スイッチ不変。参照元の検査リスト追加なし。|

原本の親は ~/Developer/postona-pg17-runs/h2-meta-callback-store-20261229-30/runs/ 。全回停止・dataとsocketの片付けを確認。競合試験のタイムアウトはロックを保持した拒否試験で、実行の時間切れではない。

|試行|原本|状態|説明|
|---|---|---|---|
| first | run-62oim4jv/RESULT.json | FAIL | 合成fixtureの確認日時を直接変更して既存の更新ガードが拒否。実際に秒境界を待つ形へ。 |
| proof2 | run-wzhc6b4n/RESULT.json | FAIL | C3未実装の段階で必須通過印なし。保留と再開の実動作を追加。 |
| proof4 | run-6w617dis/RESULT.json | FAIL | 予約取得の拒否を満たさず。解除取引で予定中の予約を取消し、再接続後にも持ち越さない。 |
| proof5 | run-2t9bnoey/RESULT.json | FAIL | C7未完の段階で必須通過印なし。 |
| proof6 | run-t42ll5wg/RESULT.json | FAIL | 送信中の合成行で必須container_id欠落。合成値を追加。 |
| proof7 | run-60ouzgoo/RESULT.json | FAIL | C7の完了印なし。取得権限と削除読戻しの検査を追加。 |
| proof8 | run-s80wozha/RESULT.json | FAIL | 記録ありdownの拒否後、保持確認のSQL終端不足を修正。 |
| proof9 | run-p5rfp9eg/RESULT.json | FAIL | 条件除去で対象行が消失し試験側の配列が空。存在真偽値で比較。 |
| proof10 | run-i1stpq6z/RESULT.json | FAIL | 本人解除にも同じ保護があり送信中の二重防御が変異を隠した。予約済み手動試行で単独条件を検査。 |
| proof11 | run-3dpm2l9l/RESULT.json | FAIL | 不明予約fixtureで接続IDをUUIDに渡した。合成利用者のUUIDに修正。 |
| proof12 | run-_9jtbdpg/RESULT.json | PASS | 初回の通し成功、条件除去5件。 |
| proof13 | run-9ovh2niu/RESULT.json | FAIL | 利用終了開始後の中断を前提にした試験が失敗。別々の合成人物で終了・退会の処理権をそのまま検査。 |
| proof14 | run-naus3lja/RESULT.json | PASS | 終了・退会の競合を加えて成功。 |
| proof15 | run-iuco0wj1/RESULT.json | FAIL | AIの条件除去試験でfixture作成者に台帳書込権なし。試験取引内で台帳所有者が合成行作成。製品権限追加なし。 |
| proof16 | run-h8jlosdz/RESULT.json | PASS | 最終版。AIの結果不明・遅着と6条件の除去を含む。 |

DB起動前の試験準備・型検査の失敗はRESULTなし。単体試験の初版は同じRequestを再読して失敗し、署名済みRequestを毎回作るよう修正。最終のサーバー・入口試験で再確認。

公開設定、外部サービス、実Meta、状態ページ、共有DBは対象外。確認不能な依頼には完了を返さない。時刻が同秒の場合や再接続済みの保留は運用判断が必要。自動再開や記録の保存期限は未設定。
