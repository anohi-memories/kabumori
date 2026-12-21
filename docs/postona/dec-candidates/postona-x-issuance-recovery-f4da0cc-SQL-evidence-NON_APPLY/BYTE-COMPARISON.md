# 正逆SQLの全バイト照合結果

| SQL | バイト数 | 候補・アンカー共通の完全SHA-256 | 結果 |
| --- | ---: | --- | --- |
| 01-g5-forward.NON_APPLY.sql | 6703 | `60b50be3684b3f3b4d3c304d66de215f3909cabda1c8fdc32e86d27ce76d4a4e` | 一致 |
| 01-g5-rollback.NON_APPLY.sql | 1545 | `11b19dfb4eb069916bbf6e0334fa8786812e61fe9c005dbf9370e43a69cf3564` | 一致 |
| 02-g3-forward.NON_APPLY.sql | 6728 | `fab4ea4d9253a7e322682ede3ddc1f62f8a745bf66f82783ee92e2df99865751` | 一致 |
| 02-g3-rollback.NON_APPLY.sql | 1555 | `45c9a6973de4956ab957db585f4ca1b08c5892e6735642bc121018f34c2d26b9` | 一致 |

各側のcommit・tree・blobと収録メンバーは SQL-EVIDENCE.tsv。
