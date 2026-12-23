# H4 M5 先行修正（設計39 §2）

- URL検査はTLD直前のラベルが数字のみなら通し、日本語を含む場合はcom/net/org/jpだけをURLとして拒否。従来の判定、正規化、不可視文字の除去を維持。重なるラベルも検査。
- 12のm4b_connection_v2でpendingをNULL。同じX・Threadsの実名は保持し、接続途中でも仮名を出さない。
- Deno 77 PASS、PG17 handle 18 + reader回帰126 PASS、ACLと全13 down差分0。初回は合成fixtureの書込ロールが既存ガードに拒否されたため、所有者ロールに修正して再試行。全RESULTを保持。
- 静的無効、本番・実AI・実SNS・共有DB等の操作なし。

再現: `PYTHONDONTWRITEBYTECODE=1 python3 docs/postona/m5/finish/run-handle.py`（Unix socket専用）
