# 基点 BASE-SOURCE-PINS の照合

40行（重複する同一pinはまとめた）。一致 13、4照合先に見つからず 27。元の欠落した履歴は復元していない。Git treeのblob SHAを照合し、`git cat-file -e` で対象のcommit・blobとtree上のpathを確認。存在するblobはSHA-256も照合した。

- origin/main: `6ddb725c47fda021e2648b265d787a9dcd24eeae`
- #703: `afbf183009b0a787eea0b35bb0a4eac2cdb54502`
- #709: `b718b9b8aa513093a6c5846cad1d90e5b66a4cef`
- #704: `f2520aa4ae75cc48f2774ec9bf11936cd3f752b3`

| ファイル | 期待blob | 期待SHA-256 | 照合先 | blobオブジェクト存在 |
| --- | --- | --- | --- | --- |
| apps/social-mobile/src/domain/reservation-flow.ts | a5a197b8c02bf7a5e77f8484197d47d495b149b5 | f3ba507a3a0977b5d3acebb1edc185414d9ad2df684c46e3013f4b9269ddfbdc | なし | なし |
| apps/social-mobile/src/domain/schedule-planner.ts | 9d8b76d47521aa1bb988aacda48bb432450a14dd | d712b9ebc857229a59fffc198c9af72c06dcdd566daff2faf7e2abc85597187f | なし | なし |
| supabase/candidates/postona_ai_autopilot_offline/ai-prepared-attempt.NON_APPLY.ts | 34381d6b9ac76d25cbdaf9ba2bff68183af76691 | 8024a1c66885166ed7995f77762d3cf08191e75ad7b6923c182abe8a1e91c691 | なし | なし |
| supabase/candidates/postona_ai_autopilot_offline/auto-off-writer.NON_APPLY.ts | 8fda7bb7ed0e1b21a6f4b4a92235c163eec89db1 | 1edadc1668d353bd3c3ce005a3da543d46ccc8832403bc73a5e9bb2c22924811 | なし | なし |
| supabase/candidates/postona_ai_autopilot_offline/automation.ts | 8386f52daea8584e7a5a3b729e458f1bb338117d | bc1190cf0385e94ba7620e161ce9157755808382e54715a3a2c4cbf0fa858505 | なし | なし |
| supabase/candidates/postona_ai_autopilot_offline/g3-ai-save.NON_APPLY.ts | f292bf9ff5ed0eeadf80b167986398537bc8a098 | 32b4512ad80cc567010b1debc418062278e4d9159f4e52a0c81c28430d382c6a | なし | なし |
| supabase/candidates/postona_ai_autopilot_offline/g4-ai-verdict.NON_APPLY.ts | 16d102ef03a63baafe8aa755afdeb1298500f85e | 297a321c7cdf62b0b2dc9540fc8ea2e21f44fc96deef6b3749f8c299d82c4c5b | なし | なし |
| supabase/candidates/postona_ai_autopilot_offline/g5-ai-start.NON_APPLY.ts | 77a126f2ca31ace976c608fe259df436174eb3e9 | 7a362aed39a19f700acf813a47ad2102217174c53a0240caa25f9c754f30183c | なし | なし |
| supabase/candidates/postona_ai_g5_consent/owner-consent.NON_APPLY.ts | fbc943d1a6ef23a81cc11f2eb8b2e1240e155bc0 | 3109d221342e10d3aa9182d82719235833205a3d23a2625aeb65dabe1717bb7f | なし | なし |
| supabase/candidates/postona_ai_personal_save/daily-slot.NON_APPLY.ts | bb138d3a28fe88c4b5cbd3808808bddfc7880115 | 1dc522b1075f6fcc05c021e521e5ed1968bd29d2a2509d779d9720bb822b6455 | なし | なし |
| supabase/candidates/postona_ai_personal_save/durable-consent-worker.NON_APPLY.ts | edf92ba23ac279c32a1341f81a955fe6b334f58d | 0beac6af46fbd4409b713b42169da594f06f2646423f1ab0252d8deeffc80a29 | なし | なし |
| supabase/candidates/postona_ai_personal_save/durable-save-intent.NON_APPLY.ts | 04567d37d2346e2824cf942702b014df1dc21062 | 7d9af665fca6ce2f22e5f7885c96eacd1fd7bce8915a4ee29e5b010280964d9c | なし | なし |
| supabase/candidates/postona_ai_personal_save/independent-receipt-read.NON_APPLY.ts | 1bfed57f24ca945c0cfb7e362281e2a8edcb0c47 | 59660d560501d07552b4f4fccda0bdbabb040e7c7c327cd6a614e8b8a93afa66 | なし | なし |
| supabase/candidates/postona_ai_personal_save/personal-ai-disclosure.NON_APPLY.ts | 3318fefeb91b6a63a92489c38e6bbf36f39d66b6 | a3485d6d8fd20515b2fc64245b35699b788ebc247b45aacc38d3748377d7cdb0 | なし | なし |
| supabase/candidates/postona_ai_personal_save/personal-daily-a09-libpq.NON_APPLY.ts | 1dd7e836017c41a71fbab73eaa8680f02edf8738 | 0477b4b1e15ff1ede1ca30d7a22ffdbafd663520727bdde950afcb7ebb3663be | なし | なし |
| supabase/candidates/postona_ai_personal_save/personal-daily-a09-worker.NON_APPLY.ts | c45078e4ef62fecedfe26ca00349c2536c7066da | 8cacf3b1f78912aff4e5a395e694ad3baaf673d5dbece5fe2585e44e80b54bb4 | なし | なし |
| supabase/candidates/postona_ai_personal_save/personal-daily-pg17-mock-start.NON_APPLY.ts | a1ec79e489f732fa165fd9b7cc1dbe618aef0419 | 6d9d31c77fa49071863ff8172ae92cf5524ef9c41efb603113896d58ccddebae | なし | なし |
| supabase/candidates/postona_ai_personal_save/personal-daily-receipt.NON_APPLY.ts | 62297661665bf595f5b3c77fea4c3a698155d489 | 77e7a2e918025eefab256156f07a508ad82bf4a090a1fed3e8603985a1a1ddfa | なし | なし |
| supabase/candidates/postona_ai_personal_save/personal-daily-x-quota.NON_APPLY.ts | bc9ad2ede5b8b6c86861330490ee43699e8e1e89 | 716ddd979c16c0eb74e44b5c5695cc65505007964399ac503d6c23cd9bf72bc8 | なし | なし |
| supabase/candidates/postona_ai_personal_save/personal-posting-consent.NON_APPLY.ts | 88a79ec07f18f6352681aa8399b3d4b81f5e3047 | 05ad7d05995e04b1a4e6316a8768b3ae367bee24cd9a45c4a43b2df987dbd10a | なし | なし |
| supabase/candidates/postona_ai_personal_save/personal-save.NON_APPLY.ts | 775a92a7f44ba914f535e8b4355cefb661318df1 | 2bf5699824e15191bbaa17e000692540ad2412a212c92ea24ef9b3161242d549 | なし | なし |
| supabase/functions/_shared/ai_provider/budget.ts | 22f7122cd492f3493015f6041ddc53bbba3c6a39 | 08c37029fdb7ec990e47ca3f8b2be14d2cf4b79d1bc835e7ab88e92a0ee1062c | origin/main, #703, #709, #704 | あり |
| supabase/functions/_shared/ai_provider/types.ts | e103fda47ecc857af72782b08485fe68ceededcc | d8037b379aa0e4ed4abb176ec771b81c17ac03b973ae182f0a8d7fc000f41ee6 | origin/main, #709, #704 | あり |
| supabase/functions/_shared/brand/brand_context.ts | 547957dc7b0b0664918da3fe869da0ad823cd78b | 28a74306bc09e48a9326f6f63a6abe6a27646697e580f035e8935c87d52839cd | origin/main, #703, #709, #704 | あり |
| supabase/functions/_shared/brand/brand_post_generator.ts | e0e7a824b21b96aaeabf60373b805f599dc98f75 | dd3151b3b00081af584cf35c1ea5853633c55e6b0b2b468b9f486683f975294a | なし | なし |
| supabase/functions/_shared/brand/brand_profiles.ts | 13c366af5ddd4cfe6248c631a45923f0de141579 | 2f4e90221e9647b7353be2c0daaeffb440309b1d9ee687e39e887a26a3b89220 | origin/main, #703, #709, #704 | あり |
| supabase/functions/_shared/brand/post_length_policy.ts | 799504b13ff9f0999e823ca38862f03f2c64d1be | 5b0bc4e2008bb20cef261934053df99e15bb41a6d625fc68aa61240abb53683e | origin/main, #703, #709, #704 | あり |
| supabase/functions/_shared/brand/publish_guard.ts | c23b18a5418e5ff9ffd5d65533d546dc4533fee1 | 49af5c41d3b026b42246845c31894cdfb4fb451a1354c02b23d58db2e47da52e | origin/main, #703, #709, #704 | あり |
| supabase/functions/_shared/brand/social_mobile_content_settings.ts | 3318920589ad9c572c647342d2dd40c166680065 | 37b8718a41e0c12a71f8d9596a39a39ed137ba99c705dec51a2abddeeeaa23f3 | origin/main, #703, #709, #704 | あり |
| supabase/functions/_shared/kabumori_voice.ts | 953b40cd40bcb7b9c5f9848cf6b5d7f3328b70eb | 9b1150a8a4f2560cb2834076e40c13bacaa748d1a4530b83b53394db37378022 | origin/main, #703, #709, #704 | あり |
| supabase/functions/_shared/postona_reservations/api.ts | 14fb641d019bbba2857f9bd1179a44bc92bc5b1e | 05a63852374da7a0a93508206aa77335838e63e41a3d200ada7e5a26f821ed6c | なし | なし |
| supabase/functions/_shared/postona_reservations/credential_generation_derivation.ts | 3f620aca1b60e2c2575a61e45608389a7f973528 | ad4868bd7eee8246737f21b32ebac14b741732d25e0ddfcba4ef6776f76faa9d | なし | なし |
| supabase/functions/_shared/postona_reservations/postgres_db.ts | 1f60d346200c8b4800af8633cef9af032e3f91fd | a0712a6f35399469337674d501c9770d7b3561840fa01b331301e57b99f99a4a | #703, #704 | あり |
| supabase/functions/_shared/postona_reservations/postgres_delivery_store.ts | 2db6ea02e24162b00634998d826da8acc7ff2447 | 50d6ceadb61e9d74b2b16451a94aeecabaa8f0edb9ee8a0fd8b7d31665da04b6 | #703, #704 | あり |
| supabase/functions/_shared/postona_reservations/worker.ts | de3611024232cc7cec8bc6ba0e419a90498268b3 | 5c266075ebf4a2a6fbc10396c0d5d62aa0f0039c273bf4af4c7219a72b4a2534 | #703, #704 | あり |
| supabase/functions/_shared/postona_reservations/x_bound_delivery.ts | 3e0fe0d8c1490168c997a6df91a30f11752b4abd | 00939a1bdd2d19b6cbd1c4a94ae8aa5e81e387ea43bed6c989da8149fdffd0d3 | なし | なし |
| supabase/functions/_shared/postona_reservations/x_credential_generation.ts | 930823de6c3d318364f60fdf8751325acb2eff80 | 994a5c769667cc0313b27fe160bc4297df460fc54c535d9ef38fa83bf058f01b | なし | なし |
| supabase/functions/_shared/postona_reservations/x_publisher.ts | 5310900329f306f3fb8a305423077918934a09c1 | a61d476eaa3588968bb15472f290d51973849723bfd5b41ad7e2e6d08c3ad5be | #703, #704 | あり |
| supabase/functions/_shared/social_ai_model_policy.ts | e7e72d42635c8d52646ccec3d9141eb29d353ef2 | b9824945e69f74eac53051bfe96ba642904236c470a27c3a2734bf8d588b31b8 | origin/main, #703, #709, #704 | あり |
| supabase/functions/postona-x-reservation-worker/http.ts | 73cbd492c7458e23ed65f8d9ff1d72286928c73d | 4af478b0db3de5e8c244ce90c759f4133f98aede784f8d89861b263daf1f7be5 | なし | なし |

## pinの出所

| BASE-SOURCE-PINS.tsv を含むhead | 行数 |
| --- | --- |
| 007e07fd0b2606ca156d9c58f17c7f3588d2fec2 | 40 |
| 1144bf5b70586e220a032e98a5e25870e1762a03 | 40 |
| 225ebbf6f2cf0b26d9f29176c960de241cb88dad | 40 |
| 2b1766ac4514a1908f21d4145a6a1b6dd9d95208 | 40 |
| 2fcb211b5a17a613763477c799eef5fe319816c2 | 40 |
| 31bcd7df404d7bbcea56e74b8c43905daf08b060 | 40 |
| 4668091032a019ca3e467e2a5b5b84ab9de095a1 | 40 |
| 829ae3f38e1925bd21f544d8b94408eef5cbdbf1 | 40 |
| 8b39ab7c0eaf729d5996fd3d82b8053d44cd386c | 40 |
| 9e9ab26d1945cd730bdcb533138a6fb19bf67295 | 40 |
| a62d7318c06fb1e3d07cde0f40ff7f16b908a547 | 40 |
| a96022521d1a644eb5609b15bcd2ae523ecc4c67 | 40 |
| e7f7c10bc2b25832add115f16b5f243a61c6e769 | 40 |
| ee616110a6fe8d5c42d34a7eaad9a9775ac426d1 | 40 |
| f45cb81a83518bb5cadbb9f45a4946bb132b2e0d | 40 |
| f4da0cc08d3581ef4b91092a8b17ff0b4b75e782 | 40 |

TSVが無いhead: 3e18acf76108e4442b68fe65a6c993535d64336e, d4b9cf5d4daeef03772f073c183bc63449f51634, cd3756520c5c785b24c2f8fed2e89266b18de127, 84bff64e28a989fc63b1632164947cfb8cd57ffd
