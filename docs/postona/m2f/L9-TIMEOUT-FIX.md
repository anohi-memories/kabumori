# M2f L9 timeout fix (v2.6 §13.9.6)

Task: postona-h2-m2f-l9-timeout-fix-20261222-03

Base: 65074ef4122b0c6612c50e0f75aa238b7cc94d36

Design SHA256: 455aacc4cc6000a505705e5925ab910f0ee35fd1c9e671c3b393e20ef29addc2

The only product candidate change is in 05_g4.sql. Both X and Threads enclose the existing L9 share-lock and source steps in an inner PL/pgSQL exception block. The exact original lines, including indentation, remain unchanged. Lock timeout/deadlock inside this block yields CREDENTIAL_BUSY; other errors yield CREDENTIAL_UNAVAILABLE. Begin and finish remain outside; pre-issuance failure thus goes through the existing finish transition (not_sent, failed, X quota released). No credential is returned on refusal. Early begin timeout remains a SQLSTATE error, with no state transition. A retry using the same synthetic attempt succeeds only once.

The W-G4 runner runs the existing 237 assertions and four timeout cases. H3's committed fixture, audit and lock-observer helpers are reused read-only at fca55c615f25438354632f640001e286b8a0ded5. Each lock case uses synthetic users and two sessions, and the observer verifies the actual blocking relationship. The two source_lock_timeout cases verify direct and outer L9 behavior, null credential, failed/not_sent, released quota and refused reissue. The two begin_timeout cases hold the reservation L7 lock; a test-only invoker probe translates only lock_not_available to a fixed marker, verifies no state change, and retries the same attempt to prove a single issuance. Only boolean/code observations appear in test logs.

The manifest digest for 05 is updated. The prior survey and v2.5 RESULT artifacts are kept. W-IR12 01–07 remains unchanged except 05. No production, shared DB, managed Vault, real API, or network is used. The H3 negative N25 and independent full concurrency suite are separate review work; spontaneous deadlock and begin/finish external worker handling were not exercised directly.
