# 使い捨てW-G4R初期検証の再現

このディレクトリのSQLは製品候補・migrationではない。固定HEAD 65074ef4122b0c6612c50e0f75aa238b7cc94d36 の独立worktree、既存M2f manifest、固定H3ハーネスを対象とする。ローカルPG17以外の接続先を使用しない。

実行時の作業ディレクトリは /private/tmp/h4-m2g-impl-probe、source checkoutは /Users/yuya/Developer/postona-m2g-impl。run-probe.pyはこの固定パスを使う。

再現するときは新しい作業ディレクトリを用意し（必要に応じてrun-probe.py内のroot/repoパスを合わせる）、run-probe.py、probe.sql、setup.sql、permission.sqlをコピーする。harness/tools/postona-pg17 はローカルリポジトリで次の固定commitをgit archiveして配置する。

    git archive 8ce89d3a25fc5b0705ebfa7ca898cdd9db497036 tools/postona-pg17 | tar -x -C "$probe_dir/harness"
    /usr/bin/python3 -I -B "$probe_dir/run-probe.py"

先にmanifestのSHA256を照合し、実refresh migrationを合成世界にだけ適用する。run-probe.pyはTCP listenを無効にする既存ハーネスを使い、最後に自分のテストclusterだけを停止・破棄する。現在の固定設計では最後にFAILになることが期待される（42501を検出し設計ブロッカーとして終了）。合成値のログは固定コードとbooleanのみ。製品トークンの交付や通信は検証関数に実装していない。
