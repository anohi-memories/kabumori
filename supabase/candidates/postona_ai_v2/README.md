# POSTONA AI DB v2 candidate — NON-APPLY

Local H2 M2-core candidate for design v2.3, §13.6. The six up and matching down SQL files implement the synthetic W-IR12 contract. The real credential source always refuses; M2e (manual quota linkage) and M2f (real credential source) remain separate tasks. No shared or production use is authorized.

For the complete H2 functional + independent ACL + rollback entrypoint, use the reviewed, committed H3 worktree:

```sh
./run-harness.sh /Users/yuya/Developer/postona-m2-tests
```

The harness uses a new PG17 cluster, Unix socket only, and cleans its own cluster. The manifest determines the prerequisite order; no prerequisite files are altered. See `docs/postona/m2-core/{IMPLEMENTATION,TEST-RESULTS,OPEN-QUESTIONS}.md`.

State: functional 5/5 and seven legacy SQL suites pass with zero up/down catalog diff. H3 independent ACL has a remaining comparison failure; overall acceptance is pending.
