# 同一パスの異なる版

候補のファイルを最後に変更したcommitの日時を比較した。複数tipに同一blobがある場合は同じ内容として扱った。mainの2ファイルについては12月に固定された依存元のスナップショットを指定どおり採用した。H1の統合時にPR側との整合を確認する必要がある。独立した系統の異なるルートSQL・証跡は個別の名前空間に保全。

## apps/social-mobile/src/domain/schedule-planner.ts

採用: B12 (173bca91759ceb3ce744f93f91d1bd637afd73ec|2026-12-13T05:33:22+09:00)。理由: newer archived path snapshot; pinned dependency closure for H1 integration。

| 系統 | head | 最終パス変更commitと日時 | SHA-256 |
| --- | --- | --- | --- |
| origin/main | 6ddb725c47fda021e2648b265d787a9dcd24eeae | a9b7cd2032169ae375a4b9f3e3086e6b3a2f3ff7\|2026-10-11T23:30:47+09:00 | eaf30584e3ffbb8f7d7014f169a457cdecfc4fc4e53a2ffd891e8b081fbefc00 |
| B12 | a62d7318c06fb1e3d07cde0f40ff7f16b908a547 | 173bca91759ceb3ce744f93f91d1bd637afd73ec\|2026-12-13T05:33:22+09:00 | d712b9ebc857229a59fffc198c9af72c06dcdd566daff2faf7e2abc85597187f |

## supabase/candidates/postona_ai_personal_save/personal-daily-a09-issuance-recovery.NON_APPLY.ts

採用: B20 (1144bf5b70586e220a032e98a5e25870e1762a03|2026-12-13T07:26:44+09:00)。理由: newest last path commit。

| 系統 | head | 最終パス変更commitと日時 | SHA-256 |
| --- | --- | --- | --- |
| B12 | a62d7318c06fb1e3d07cde0f40ff7f16b908a547 | e7f7c10bc2b25832add115f16b5f243a61c6e769\|2026-12-13T07:01:39+09:00 | fd78e91986c681883aeaf69f6ed2ff7dd845f8599dff2ec4f7fc0a5cd045ee8e |
| B13 | 4668091032a019ca3e467e2a5b5b84ab9de095a1 | 31bcd7df404d7bbcea56e74b8c43905daf08b060\|2026-12-13T06:27:13+09:00 | 4f517321acc5ae54b909950cd739fe83d84b6dd63e803b4ce9caf525b931520c |
| B14 | 8b39ab7c0eaf729d5996fd3d82b8053d44cd386c | e7f7c10bc2b25832add115f16b5f243a61c6e769\|2026-12-13T07:01:39+09:00 | fd78e91986c681883aeaf69f6ed2ff7dd845f8599dff2ec4f7fc0a5cd045ee8e |
| B20 | 829ae3f38e1925bd21f544d8b94408eef5cbdbf1 | 1144bf5b70586e220a032e98a5e25870e1762a03\|2026-12-13T07:26:44+09:00 | 02c75696fe2c8df9eb2918c5ad7ce583e284888858f77a03ef8d0849a5d890ba |

## supabase/candidates/postona_ai_personal_save/personal-daily-a09-issuance-recovery_test.ts

採用: B20 (1144bf5b70586e220a032e98a5e25870e1762a03|2026-12-13T07:26:44+09:00)。理由: newest last path commit。

| 系統 | head | 最終パス変更commitと日時 | SHA-256 |
| --- | --- | --- | --- |
| B12 | a62d7318c06fb1e3d07cde0f40ff7f16b908a547 | e7f7c10bc2b25832add115f16b5f243a61c6e769\|2026-12-13T07:01:39+09:00 | 47ab471597b86a77dd44b7f34b78c9ef06efcb0de06891a6dbf8b99a95862a4f |
| B13 | 4668091032a019ca3e467e2a5b5b84ab9de095a1 | 31bcd7df404d7bbcea56e74b8c43905daf08b060\|2026-12-13T06:27:13+09:00 | 05eef87bbd9baf961ff4c219e49f34b49f43361a926d22fa5145800a31538384 |
| B14 | 8b39ab7c0eaf729d5996fd3d82b8053d44cd386c | e7f7c10bc2b25832add115f16b5f243a61c6e769\|2026-12-13T07:01:39+09:00 | 47ab471597b86a77dd44b7f34b78c9ef06efcb0de06891a6dbf8b99a95862a4f |
| B20 | 829ae3f38e1925bd21f544d8b94408eef5cbdbf1 | 1144bf5b70586e220a032e98a5e25870e1762a03\|2026-12-13T07:26:44+09:00 | e6d7ae5b6d5e880836b6c26ab7efe316c00788d704fd3359361a3daa2ef779b5 |

## supabase/candidates/postona_ai_personal_save/personal-daily-a09-worker.NON_APPLY.ts

採用: B12 (e7f7c10bc2b25832add115f16b5f243a61c6e769|2026-12-13T07:01:39+09:00)。理由: newest last path commit。

| 系統 | head | 最終パス変更commitと日時 | SHA-256 |
| --- | --- | --- | --- |
| B12 | a62d7318c06fb1e3d07cde0f40ff7f16b908a547 | e7f7c10bc2b25832add115f16b5f243a61c6e769\|2026-12-13T07:01:39+09:00 | 4a5250b1d81c87ff118ffa661fc0bd2fa7901427471b05ec20f270b41d7e0424 |
| B13 | 4668091032a019ca3e467e2a5b5b84ab9de095a1 | 31bcd7df404d7bbcea56e74b8c43905daf08b060\|2026-12-13T06:27:13+09:00 | fd97f144eb6d9b546000a48b0f3de48a61e06d43f84f24bbcc47d74cc9dd570e |
| B14 | 8b39ab7c0eaf729d5996fd3d82b8053d44cd386c | e7f7c10bc2b25832add115f16b5f243a61c6e769\|2026-12-13T07:01:39+09:00 | 4a5250b1d81c87ff118ffa661fc0bd2fa7901427471b05ec20f270b41d7e0424 |
| B20 | 829ae3f38e1925bd21f544d8b94408eef5cbdbf1 | e7f7c10bc2b25832add115f16b5f243a61c6e769\|2026-12-13T07:01:39+09:00 | 4a5250b1d81c87ff118ffa661fc0bd2fa7901427471b05ec20f270b41d7e0424 |

## supabase/functions/_shared/brand/brand_post_generator.ts

採用: B12 (173bca91759ceb3ce744f93f91d1bd637afd73ec|2026-12-13T05:33:22+09:00)。理由: newer archived path snapshot; pinned dependency closure for H1 integration。

| 系統 | head | 最終パス変更commitと日時 | SHA-256 |
| --- | --- | --- | --- |
| origin/main | 6ddb725c47fda021e2648b265d787a9dcd24eeae | 92884b331043a4ff1e289ac8139a64fd46b6337f\|2026-10-30T21:02:50+09:00 | 1d3e7c2eb9eb7652d50f68fc80d28a1ea1cc28b050f41acaee7193733a14c516 |
| B12 | a62d7318c06fb1e3d07cde0f40ff7f16b908a547 | 173bca91759ceb3ce744f93f91d1bd637afd73ec\|2026-12-13T05:33:22+09:00 | dd3151b3b00081af584cf35c1ea5853633c55e6b0b2b468b9f486683f975294a |

H5の画面側候補とH1のPR統合先は別worktreeである。上記のアプリ・共有依存パスを含め、統合時の競合解消はH1の担当。

## H5との差分

H5 HEAD `3599a90ba7daa68da6aedab61f00ebaa2bef45c6` に `apps/social-mobile/src/domain/reservation-flow.ts` の異なる版が存在する。H1/H5で調整が必要。`schedule-planner.ts` はH5のbaseから変更されていない。H2の対象はバンドル内の2ファイルのみ。
