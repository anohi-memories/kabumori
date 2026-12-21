# 隔離 B の X 発行時 scope 撤回候補

**HOLD / NON_APPLY**。基点 225ebbf6f2cf0b26d9f29176c960de241cb88dad。
対象は 007e07fd0b2606ca156d9c58f17c7f3588d2fec2 に固定済みの scope 2関数。
B の closure-and-handoff 内で G5 → G3。既存の後続段と証跡は固定のまま。

| 順 | 所有者レーン | 撤回対象 | 前段の証拠 |
| --- | --- | --- | --- |
| 1 | G5 | private.postona_x_pending_claim_g5_scope_v1(uuid,xid8) | Worker / reader と当該追加権限の閉鎖、G3 の固定定義が現存 |
| 2 | G3 | private.postona_x_pending_claim_g3_scope_v1(uuid,uuid,xid8) | 同じ B・同じ版で G5 の確定と独立不在観測を受領、G5 側の同名定義なし |

両ファイルは開始直後に無条件拒否し、末尾は ROLLBACK。変更候補はその段で指定する署名の
DROP FUNCTION ... RESTRICT 1文。関数の owner、署名・属性、本文指紋、元テーブルの owner と
RLS、直接 ACL・実効 EXECUTE・別 LOGIN の SET 到達、被参照依存、事前観測と一致する
出方向の pg_depend 指紋を照合する。PL/pgSQL 内の呼出元をカタログ依存だけで証明できないため、
Worker と reader の停止・追加 EXECUTE/USAGE の撤去・B の排他的な段階入場を別主体の証拠で要求する。

証跡の正式な取得元と検証者、実 owner / operator、独立監査 LOGIN、同じ B の DB と稼働世代、
実カタログの出方向指紋、G5 の確定と不在を束縛する受領は未採択。SQL 中の入力は NULL で固定し、
自己申告・GUC・作業用 fixture を認可に使用しない。将来の受領は固定版・対象 OID・独立主体・
稼働世代と結び付いたものが必要。受領 SHA は PostgreSQL の UTF-8 jsonb::text を基準とする候補で、
実値・真正性・同時変更がないことは未観測。追加分の USAGE だけが対象で、既存権限には触れない。
この候補の検査結果を既存の後続段の証跡へ流用しない。

    python3 -B sql/x-pending-scope-withdrawal/verify.py
    python3 -B sql/x-pending-scope-withdrawal/verify_test.py

Python は原本2本・撤回2本・固定 B 照合 map の入力と拒否条件を検査する。
ecpg は外側5文を前処理する。内部 PL/pgSQL の評価・実効権限・依存・実DBの結果は NOT_RUN。
