# POSTONA M2g v2.8 再接続修正の検証

- TASK `postona-h4-m2g-reconnect-fix-20261223-04`
- 指示 [Issue #331 comment 7956631136](https://github.com/anohi-memories/kabumori/issues/331#issuecomment-7956631136)
- 前版 `b109be0df9342d772875f365a870ab4484623d5a`
- 検証した修正HEAD `c64a80caa4b79fd49856de701a315622ef0b10b2`
- 設計 v2.8 §13.10.9、SHA256 `17402778a7f2b58edafe3372bd859d10bced4e8d64f37fc1abc41bcbbdca5e31`

## 実装と検証

09にWORLD_OWNERだけが実行できる `x_refresh_connection_replaced_v2(uuid)` を追加し、ロック済みの操作のverified_atとconnection_epochをNULL安全に比較する。commitは接続の入れ替わりを検出した既存の不一致経路で新しい資格を書かず、操作には本来のuncertainとコードを残す。releaseは新しい接続の状態をidle、エラーをNULLにし、操作には実際の結果を残す。sweepは既存のreleaseを利用する。downで新関数を削除する。接続が同じときの判定・解放・通常の更新は従来の契約を維持する。

W-G4Rの前版79確認と新規71確認が合計150 PASS、最終up/down差分0。旧更新経路7関数の本体ハッシュも一致した。新関数の所有者・STABLE・SQL・SECURITY DEFINER・空search_path、および所有者以外の明示・実効EXECUTE 0を確認した。

| 追加場面 | 結果 |
|---|---|
| 再接続後、旧commit | PASS、旧操作account_changed/uncertain、新接続idle |
| 再接続後、旧invalid_grant | PASS、旧操作reauth_required、新接続idle |
| 再接続後、旧uncertain | PASS、旧操作uncertain、新接続idle |
| 再接続後、旧400のその他 | PASS、旧操作not_rotated、新接続idle |
| 再接続後、旧sweepと遅延commit | PASS、旧操作uncertain、遅延commit lease_lost |
| 切断後、旧invalid_grant | PASS、unconnected、エラーなし |
| 同じ接続でinvalid_grant | PASS、reauth_required、従来のエラー |
| 同じ接続でX本人IDだけ変更 | PASS、account_changed/uncertain、資格値更新なし |

再接続5件は既存G4の実SQL begin/consume/completeをauthenticatedの合成セッションから実行し、切断は既存のuser RPCを使用した（合成DBのsavepoint内で切断許可を一時有効にした）。OAuthの外部通信は行っていない。再接続5件では最新の資格の両方を維持、世代7のまま、connection_epoch 3のまま、エラーなし、G4 precheck allow、gate ready、旧操作の正しい履歴、lease解放を確認。G4の再接続RPCは投稿許可をOFFにする既存仕様を持つため、その不変も検査した。合成fixtureで本人の投稿許可ON後を再現し、実manual now開始とG4資格読取で新しいアクセス資格と世代7を受け取った。実SNS送信は未実施。verified_atだけの変化とNULLも追加検査した。

## 記録

| run | 固定HEAD | 結果 |
|---|---|---|
| [run-1lf_5frl](results/run-1lf_5frl/RESULT.json) | c64a80ca | 150 PASS、差分0 |
| [run-zxnnfaon](results/run-zxnnfaon/RESULT.json) | b109be0d | 期待されたFAIL。commit後にuncertain / X_REFRESH_ACCOUNT_CHANGED |
| [run-z1rs4dc7](results/run-z1rs4dc7/RESULT.json) | b109be0d | 期待されたFAIL。invalid_grant後にreauth_required / failed |

commitの最終負の対照と修正後の実行のcombined_functional SHA256は完全一致。releaseの負の対照は同一の追加試験の順序だけを変えた。途中4実行も含む全7 RESULTは [RUN-INDEX.json](RUN-INDEX.json) に一覧化した。初回release優先実行ではsavepointの文字列抽出がRELEASE SAVEPOINTを拾ったためcommitを先に実行した。抽出位置を修正してreleaseの反例を独立再現した。全7クラスタの停止と専用data/socket削除を確認済み。

## 再現条件

固定PG17 harness `8ce89d3a25fc5b0705ebfa7ca898cdd9db497036` のGit archive（run.pyとworld.pyを照合）と、前版のW-G4 manifest、既存機能試験を使用する。09とdownは指定SHAから読み込み、その他の候補SQLとrefresh移行3本・前提B/E/F/G/Hは固定前版と一致を確認する。TCPを無効にした使い捨てPG17と合成Auth/Vaultのみ。旧証跡は変更していない。

例（独立した空のscratchを用意してから実行）

```sh
python3 -B docs/postona/m2g/reconnect-v2.8/run-reconnect.py c64a80caa4b79fd49856de701a315622ef0b10b2 --scratch /private/tmp/h4-m2g-reconnect.OE5eSS
```

`--repo` と `--harness` で同じ固定Git入力にアクセスできるローカルパスを指定する。旧版のrelease反例は前版SHAと `--release-first` を指定。保存ログはpsql表示の行末空白のみ正規化（RESULT、差分、ハッシュは元のまま）。ログに合成トークン値の出力がないことを確認した。

## NOT_RUN

- 01〜08（down含む）・TypeScriptは前版同一なので、指示に従いW-IR12、W-G4、Denoは再実行していない。
- H3の正式な全並行順序、deadlock、N26〜N36は独立試験に残す。
- §13.10.9のM3事項はそのまま。beginの応答消失、手動claim順序、サービス削除時の操作行削除。
- W-G4Rの旧Phase D入口、実Supabase/Vault/OAuth/SNS・外部API、本番、共有DB、公開・結線・rollout変更は未実施。
- 製品候補の変更は09とdownのみ。設計との新しい不一致は発見していない。PRODUCTION_NO_GO、H3正式試験と受入待ち。
