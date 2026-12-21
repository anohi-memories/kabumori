# 隔離B 所有者経路の承認前チェック

**候補 NONE / HOLD / NON_APPLY**。基点 a96022521d1a644eb5609b15bcd2ae523ecc4c67。
固定 pin と B overlay、同版の構造資料を読み、既存の承認済み実行経路が立証されているかを判定する。
このチェックは SQL を生成・実行せず、実行リストを作らない。

| 境界 | 確認したもの |
| --- | --- |
| stage 08 / 10 | 固定 raw 原本と B manifest の blob・SHA が一致。実行関数の guard は非super LOGIN から G3 owner／前段 owner への SET 到達を拒否する。インストール側は CURRENT_USER に NOLOGIN owner を要求する。 |
| stage 09 | G5 owner の NOLOGIN／CURRENT_USER 条件は固定投影から読み取れる。B manifest が要求する未加工原本は未確認で、投影は採択対象外。 |
| 発行回復・正逆 | forward は CURRENT_USER が NOLOGIN・非super owner であることを要求。rollback は CURRENT_USER が現存関数の owner と一致することを要求する。 |
| B 入場・閉鎖 | 既存の専用管理用DB経由の隔離 B 受渡し、B の封鎖・排他的な SQL 実行セッション、prepared／別セッション／worker の不在、連続した接続ログを要求する。B manager の閉鎖段は、各 owner の DDL 権限を付与する証拠にはならない。 |

恒常的な SET 到達は stage 08/10 の条件と両立しない。直接LOGINできない owner をログイン役に選べない。
既有の承認済み経路が、段ごとの実 LOGIN・SESSION_USER・CURRENT_USER・実効ACL とともに原本で確認できるまでは候補なし。
stage 09 原本と、同一 B の管理用DB入場・再封鎖、別 LOGIN／別接続・別取引の確認者のカタログ証拠が必要。
worker／reader の停止、当該追加 EXECUTE／USAGE の撤去、対象の閉鎖と静止は独立して確認する。
提案ファイルに OID や SHA を書いても、承認された証拠元の代用にはできない。権限拡張や暫定経路は追加しない。

必要な設計確認は一文で残す。**隔離Bでは既存承認済みのどの経路で非super LOGINからownerへのSET到達を残さず各段のNOLOGIN ownerをCURRENT_USERにできるか、固定原本と別取引で観測した実LOGIN・実効ACL・閉鎖証跡を提示できますか。**

保存書庫のルートで再現する。

    python3 -B checks/b-owner-route/check.py --reference-dir reference
    python3 -B checks/b-owner-route/check_test.py --reference-dir reference --report /tmp/postona-B-owner-route-HOLD.json

実PG17、SQL、GRANT、ロール／HBA、既存候補の再レビュー、外部送信は NOT_RUN。
