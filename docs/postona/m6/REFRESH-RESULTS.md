# M6 Threads期限延長の試験記録

task_id: postona-h2-m6-threads-refresh-20261223-13

原本は /private/tmp/postona-m6-refresh-runs に保持。実行対象は新規の使い捨てPG17（Unix socket、TCPなし、合成値）とローカルモックのみ。

## RESULT.json 一覧

| run | 判定 | SHA256 | 理由 |
|---|---|---|---|
| run-9sisvp_y | PASS | `7fad9d45a4906a0ad291474de30669bb01bbe730dc9c7de6f1bd8e4e81129331` | 初期proof正常・up/down差分0 |
| run-_0srpujb | FAIL | `a435207255729b8c090544ed012f465ba2839d8f22536dd52dfa0d2e894df7ee` | 退会fixtureのclaim前提不足 |
| run-_sur4nbk | FAIL | `c20bf5a178c3632b4feca1cc480944801713503e94e857f491aec159a8246a70` | 診断用・PG正規表現2201Bを特定 |
| run-f1nr3uv8 | PASS | `b1948f153a87dd40421ee04f8f41d69dcca90916d463cc48286d6d26be4f8e93` | 最終proof 16分類成功、up/down差分0 |
| run-izhimbyo | FAIL | `c960c5c5251d07bee7831c9f85d19d90f402dcfabce00780d15ccc23a297efdc` | 受付unavailable |
| run-no98p76u | FAIL | `87679930ec6ae44dfbda76c0ddef30dbe44a02d571962d42a68264c218897262` | 合成leaseの時刻揺らぎによるCHECK拒否 |
| run-sj_4p19c | FAIL | `8ba4199086270e4cb7587ce7b1c9d0d81778f7030de46f78b3da5420a2c3ba94` | 合成generation leaseの時刻揺らぎによるCHECK拒否 |
| run-v8txojzy | FAIL | `3868eca04511e1e273178e96f95127d7fa69f97a35d5973a413a05c0bc65553f` | 受付unavailable再現 |
| run-wj30gpjy | FAIL | `d6366d05e3cd6e79ea7b21b7e425eedd82b7c060085c18957be904b4767af779` | fixtureのowner設定誤り |
| run-x0bwih9d | PASS | `0db9d7d919bfa9be407999207c6d39f7a35edc89df3d8f70559607f57657df2c` | 14分類成功・up/down差分0 |

全runのstop/data_removed/socket_removed=true。

## 最終結果

- PG17 integration 16/16（複数assertをまとめたケース数）、15 up/down・compare PASS、baseline.diff 0 bytes。
- G4判定の指紋は不変。8置換のowner/ACL/config/SECURITY DEFINER/volatilityが不変。down後は指紋も元に一致。
- Deno全回帰 349/350（新規11/11を含む）。型検査 PASS。X、手動予約、即時投稿の既存テストは全PASS。
- 失敗1：旧F4試験のimporters=[]。設計42 §2が指定した新laneによる純粋関数のimport 1件が検出された。旧テストは変更許可範囲外のため変更していない。
- 現行W-G4Rの手動予約fenceはU8と競合するpublish_enabled=trueを要求（設計26のM3cで別担当の修正対象）。preflightのbusy/RELEASEDは防御fixtureでPASS。通常手動予約のpreflight OKと、preflight成功先行の競合証明はM3c結合後に再確認が必要。
- 既存即時投稿のbeginを使って両方向の競合を検証。11分前attemptの続きはauthorizeでBUSY。実release attestation全経路は未検証。
- 実Metaの該当host/90日仕様、独立H3試験、本番は未実施・NO_GO。

ログ（原本、コミットしない）
- regression-20261223.log: `2500f58c8817f2d7e89e11ed1fcd6df22b5faf45dd10135297382b25e0b00680`
- run-f1nr3uv8/logs/integration.log: `015db9b9402df30f68585de34bc7e1a8dbc43ef6ed65948ddf0be2781c42b279`
- run-f1nr3uv8/baseline.diff: `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855`
- run-f1nr3uv8/before-fingerprints.json: `c35207824e27de2908593963bf9b437d719aa442f072bb5c3001a68aaa9fefb6`
- run-f1nr3uv8/after-fingerprints.json: `2d88df7d68ee5c8fee32257ad9e998b65980ac3d23c02d992608f006cee0c772`
- run-f1nr3uv8/restored-fingerprints.json: `c35207824e27de2908593963bf9b437d719aa442f072bb5c3001a68aaa9fefb6`

## 関数本文の指紋（MD5）

| 関数 | before | after | down |
|---|---|---|---|
| postona_ai.start_v2(uuid,uuid) | 6e3f30b18b6aa6ed5d5862d5eda96a15 | 865d411e9a704b7a25ad3d8152926dd5 | 6e3f30b18b6aa6ed5d5862d5eda96a15 |
| postona_ai.ai_overview_v2(text) | 3426480c6f88c0284b8c4f25125b5a79 | 62b81a25b6329b2c27933f8b3cd30e59 | 3426480c6f88c0284b8c4f25125b5a79 |
| postona_ai.service_end_remains_v2(uuid) | 50c310f158d5ac2df4fd84bce7fbc774 | 3d71752a4dd4d7e2c92126ab0e1b2bea | 50c310f158d5ac2df4fd84bce7fbc774 |
| postona_threads_resv.preflight(uuid,uuid) | a4039ae627132b01484e6892274ff7af | 0048946478322b5a0d3232135dfa1128 | a4039ae627132b01484e6892274ff7af |
| public.postona_ai_service_end_erase(uuid) | 82e65a7d34b5b9efd11cf681eb619fec | edff1c615b9385758a3ea26f4ed0e0a7 | 82e65a7d34b5b9efd11cf681eb619fec |
| postona_ai.m4b_connection_v2(uuid,text,text) | a2f3d70a6ec1f8b1396b6737ca9c3e12 | 159c0050335ea421660563ffa7d12c9c | a2f3d70a6ec1f8b1396b6737ca9c3e12 |
| postona_threads_resv.claim_due(text,integer,integer) | e30ea308b94345a0b2dff8bdd0cfb207 | 9076723c7fc3a147cab65a452f8cdcd2 | e30ea308b94345a0b2dff8bdd0cfb207 |
| public.threads_manual_publish_authorize(uuid,text,boolean) | f31f16d6ccbb4fc64946337325e93a35 | dc1b4c547b67c10db6dc008e20d02c0d | f31f16d6ccbb4fc64946337325e93a35 |
| postona_g4_credential.threads_publish_credential_verdict(uuid,text) | fb93a0ad84c44c6781521eec4618fff4 | fb93a0ad84c44c6781521eec4618fff4 | fb93a0ad84c44c6781521eec4618fff4 |
