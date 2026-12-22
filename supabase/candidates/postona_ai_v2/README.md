# POSTONA AI DB v2 candidate — NON-APPLY

Local H2 M2-core and M2e candidate for design v2.4, §13.8. M2-core at 3cfb98a4 was accepted; the M2e changes add the shared X daily cap to the two existing manual posting entrypoints. The seven up and matching down SQL files implement the synthetic W-IR12 contract. M2f (real credential source) remains separate; the source in this candidate always refuses. No shared or production use is authorized.

For the H2 functional + independent M2e ACL + rollback entrypoint, use the reviewed, committed H3 worktree:

```sh
./run-harness.sh /Users/yuya/Developer/postona-m2-tests
```

The harness uses a new PG17 cluster, Unix socket only, and cleans its own cluster. The manifest determines the prerequisite order; no prerequisite files are altered. See `docs/postona/m2-core/{IMPLEMENTATION,TEST-RESULTS,OPEN-QUESTIONS}.md`.

M2e H2 functional 6/6, legacy SQL suites 7/7, single-post mock tests 14/14, independent M2e ACL contract_complete=true and zero up/down diff. H3's separate concurrency and mutation verification remains pending.
