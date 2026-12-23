# 設計42 §1 URL先行修正

TLD com/net/org/jpは数字・日本語を含む直前ラベルでも拒否。他TLDは直前の連続ASCIIラベルに英字がある場合、または非日本語のUnicodeラベル末尾を拒否。be/to/gg/ee/so/im/cc/fm/eu/link/page/store/newsを追加。既存のNFKC・不可視文字除去・明示URL・IP検査を維持。

指定18例と既存全例を含むURL表54件、Deno全102件PASS。通信・環境変数権限なし。静的停止維持。
