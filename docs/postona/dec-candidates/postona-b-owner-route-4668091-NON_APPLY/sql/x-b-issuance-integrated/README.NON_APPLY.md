# 隔離 B の X 発行回復・scope 統合照合

**HOLD / NON_APPLY。実行リストは空。** 225ebbf の固定 B 照合をそのまま参照し、
f45cb81 の scope 撤回2本を同じレビュー位置に照合する。B ランナーと固定段階表は変更していない。

- 発行回復の正逆4本は、再レビュー中 e7f7c10 の同じ署名・owner lane・本文・各SQL指紋で照合。
- scope の forward 2本は 007e07f、rollback 2本は f45cb81。
  225ebbf で未収録だった scope 撤回SQLは揃った。候補の採択・実行許可は HOLD。
- forward は既存 X atomic 13 の後に回復 G5 → 回復 G3 → scope G3 → scope G5。
  撤回は閉鎖区間で scope G5 → scope G3 → 回復 G3 → 回復 G5。
  scope G5 の確定と独立した不在確認の後に scope G3。既存 98a の前に同じ版の閉鎖証跡が必要。
  guard は原本、正逆の署名と本文指紋、既存 writer・元表に対する順序を照合する。

次の B 実適用承認資料に足りない提出物は2種類。

1. 同一版の非投影原本。定刻01、07、09 binder、12、98a、98b の完全 commit・パス・SHA と未加工バイト。
   既知の旧 template やレビュー投影の使用は拒否する。置換する場合は新原本・依存の別レビューと固定が必要。
2. B 固有の owner/LOGIN/ACL 表。実 G5/G3 owner、各段の operator LOGIN と別監査 LOGIN、
   閉鎖対象の claim／回復 reader の実ロール/OID・所有関係・入場条件と、署名ごとの
   PUBLIC／各 LOGIN の明示・既定・実効 EXECUTE、schema USAGE、INHERIT／SET 到達、追加分の撤回対象。

B の基準カタログ、閉鎖・再封鎖、scope G5 COMMIT と独立不在、98a 前の独立閉鎖と同版 B の結果は
物理証跡の欄で NOT_RUN。8b39ab7 は **隔離 A の合成RR試験だけ**。B 証跡に算入しない。
A の実受入は B の後で別途承認が必要。

保存書庫のルートで再現する。ecpg 17.11 は scope 撤回SQLの外側の構文を前処理する。

    shasum -a 256 -c SHA256SUMS
    python3 -B sql/x-b-issuance-integrated/guard.py --plan B-OVERLAY.REFERENCE.json --scope-diff 007e07f.patch

結果 HOLD.json は上記の統合入口の出力。PG17、SQL、ROLE/GRANT、外部送信、本番は NOT_RUN。
