# POSTONA M1 統合トランク・手順A

- task_id: `postona-h1-m1-trunk-merge-20261221-01`
- Issue #733 / H1-04
- 基点: `6ddb725c47fda021e2648b265d787a9dcd24eeae` (`origin/main`)
- ブランチ: `postona/trunk`
- 状態: 手順A・B統合完了／最終受入待ち／production NO_GO。以下の手順A記録は当時の判断として保存し、手順Bの結果を各末尾に追記。

## 直接取り込みPR

| PR | 固定HEAD | merge commit | 変更パス数 |
| --- | --- | --- | ---: |
| #703 | `afbf183009b0a787eea0b35bb0a4eac2cdb54502` | `782ac1618323d02873e332d9a2ee8027581a114a` | 934 |
| #696 | `ce1ad60972397f768e62c82f84bb3f2b5fab0fbe` | `f3dff45ec4bdc7162667bb2d610d6413e0da023c` | 8 |
| #697 | `505334ad82d5e0d19ab19061efec6ead981aaf52` | `6eb7d08c3028201bb9b990a8a3408218388a5250` | 13 |
| #709 | `b718b9b8aa513093a6c5846cad1d90e5b66a4cef` | `bd992bcf1597cb109789880cc96b830b800202ae` | 43 |
| #704 | `f2520aa4ae75cc48f2774ec9bf11936cd3f752b3` | `63d87df428b1faabc54671c0340f672d5d7fe85e` | 27 |

## 親PRの祖先確認

GitHub refs/pull/<番号>/head の読み戻しと、git merge-base --is-ancestor (exit 0) で確認。

| PR | HEAD | 取込系統 |
| --- | --- | --- |
| #689 | `c7b2ac41913530c574949293da6af87c3c44eedd` | #703 |
| #698 | `77a2cf7a8de20549fcdcf59c2262c402eeb53fba` | #703 |
| #700 | `425908136be0a45eda6d9f3e635bc848b29502eb` | #703 |
| #701 | `1c2b239e86c5b7b56991bdb26105409b317291d2` | #709 |
| #706 | `2bc386b5268b02f27914bc69801ef8eeed3f5160` | #709 |
| #699 | `8ebf3a7b079a79817644a2317139c16cb7465ca4` | #704 |

PR updates/merges/closures: 0.

## 手順B追加系統

| 系統 | HEAD | merge |
| --- | --- | --- |
| H5 postona/dec-ui（ローカル候補、PRなし） | 959cd782ab8ecb89d397791b2670b76d196ab6af | dbe48b1e3b886919ad0b9cc94ec904267f3a556a |
| H2 postona/dec-backend（ローカル候補、PRなし） | db1475d4a595d862ac1086fadfb65e17e0b7a4f7 | 27c155717044fcc1153ed79675ca0bcf86e3913d |

Aの5系統およびBの2系統の固定HEADについてancestor exit=0。直接・祖先PRともクローズ/merge/編集0。最終受入はくろちゃんと総合指令ちゃ。
