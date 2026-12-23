# M5 通し試験（設計39 §1・§6）

H1の固定統合候補を対象とする。実の生成・送信HTTP handlerを直接呼び、実の生成部品・台帳・組み立て・送信部品を通す。HTTPの待ち受けは作らず、通信部品だけ合成する。実の設定/同意も合成本人のAPIで保存する。DBは、新しい使い捨てPG17のUnix socketのみ。

## 実行手順

H1専用統合worktreeか、必要な固定commitオブジェクトを持つ専用コピーで実行。Python、PG17、Denoのキャッシュと、world manifestで固定されたGitオブジェクトが必要。JST 23:50〜00:09には開始しない。H1のクラスタは同時最大2つ。

```sh
scratch=$(mktemp -d /private/tmp/h1-m5path.XXXXXXXX)
python3 -B docs/postona/m5/path/run.py --scratch "$scratch"
```

- W-FULL-M3の81手順、固定SHA256の共有台帳3本、G3の17手順、01〜14を入れる。厳格ACL表を使い、日次ロールの直接台帳アクセスと内部関数へのアクセスも拒否されることを前後確認する。
- 生成→実AI部品（合成transport）→費用確定→保存→実送信部品（合成transport）→履歴を確認。X・Threadsの投稿番号、本人費用1回、再実行で追加0回を検査。仮の接続名pendingを隠す実読取と、「1.AIを使う」を含む本文の保存も確認。
- 途中の全体停止、AI応答消失、Threads公開応答消失を別の合成本人で確認。返事のない送信はcheckingとして読む。部品なしの入口はDB前に拒否する。
- 実サービス終了処理で対象の設定・同意・受付・run・startを消去。結果不明の証跡の90日保存とdown拒否、期限前purge 0件を検査。独立の掃除入口から期限切れ合成250件だけを消去し、期限前の証跡は保護することを確認。該当する合成行だけを試験用に期限経過とし、実purgeで消してから全候補を戻す。
- `RESULT.json`、`logs/m5-path.log`、監査JSON、2つのrollback差分を確認。異常でもPG17の自分のdata/socketだけを停止・破棄する。

秘密や実の鍵、外部API、共有DBへの接続は不要。Denoはキャッシュ限定、当該Unix socketだけを許可する。
