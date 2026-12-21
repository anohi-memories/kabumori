# Migration追加時刻とmerge順序

origin/main: `6ddb725c47fda021e2648b265d787a9dcd24eeae`。各PRのmerge-baseから `git diff --name-only --no-renames --diff-filter=A -- supabase/migrations/` で抽出した追加ファイル。候補SQL（`supabase/candidates`）は対象外。

| 時刻 | ファイル | 系統 | 注記 |
|---|---|---|---|
| 20261017120000 | `supabase/migrations/20261017120000_ai_consumer_call_store.sql` | #703, #697 | 複数系統に同一パス・同一blob |
| 20261017150000 | `supabase/migrations/20261017150000_ai_ledger_user_erasure.sql` | #703, #697 | 複数系統に同一パス・同一blob |
| 20261020154536 | `supabase/migrations/20261020154536_ai_calls_owner_held_rc_guard.sql` | #703, #697 | 複数系統に同一パス・同一blob |

追加は固有パス 3 件、系統ごとの出現合計 6 件。
別パスでの同一時刻 0 件、固有パスのmerge順逆転 0 件。mainの最新migration時刻 20261014100000。既出の同一パスを後続PRが再度含む場合は新たな追加に数えない。

| 系統 | 追加ファイル数 |
|---|---:|
| #703 | 3 |
| #696 | 0 |
| #697 | 3 |
| #709 | 0 |
| #704 | 0 |

適用・rename・DB検証は行っていない。M2の適用順検討時に参照。
