"""Inspect only selected local POSTONA Git objects for the requested raw SQL."""
import hashlib
import os
from pathlib import Path, PurePosixPath
import re
import subprocess
import tarfile
import zlib

ROOT = Path(__file__).resolve().parent
DEV = Path("/Users/yuya/Developer")
INBOX = Path("/Users/Shared/autoreview/inbox")
WORK_TMP = Path("/private/tmp")
COMMIT = "dccb7988b10d566f36527d55d202fa77b3ec6d21"
BLOB = "f2a6374c504822c790406c2e01e557eefc36dff9"
ORIGIN = "8dfc228c62e9f00fdb51469f6e14b05c15a48ff7"
SQL = "checks/x-atomic-issue/atomic-final/sql/12-g5-orchestrate.NON_APPLY.sql"
EXPECTED = "ff89cbdacb118e256d4f06a4b23f5d8fbb1596186e9d9c3419b36e1bf49449c6"
ENV = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
ENV.update(GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull,
           GIT_TERMINAL_PROMPT="0", GIT_ALLOW_PROTOCOL="", GIT_OPTIONAL_LOCKS="0")
GIT = ["git", "--no-replace-objects", "--no-lazy-fetch", "-c", "protocol.allow=never",
       "-c", "core.hooksPath=/dev/null"]


def git(*args, **kwargs):
    return subprocess.run([*GIT, *args], env=kwargs.pop("env", ENV), capture_output=True, **kwargs)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def need(ok, why):
    if not ok:
        raise RuntimeError(why)


def probe(repo, description, env=ENV):
    wanted = [COMMIT, ORIGIN, COMMIT + ":" + SQL, BLOB]
    proc = git("--git-dir", str(repo), "cat-file", "--batch-check",
               input=("\n".join(wanted) + "\n").encode(), env=env)
    need(proc.returncode == 0, f"Git read failed for {description}: {proc.stderr.decode().strip()}")
    entries = proc.stdout.decode().splitlines()
    need(len(entries) == 4, f"incomplete Git result for {description}")
    print("STORE", description, sep="\t")
    print("OBJECT/TYPE", *("present" if not n.endswith(" missing") else "missing" for n in entries), sep="\t")
    if not entries[3].endswith(" missing"):
        print("BLOB-DETAIL", entries[3], sep="\t")
    if entries[0].endswith(" missing") or entries[2].endswith(" missing"):
        return False

    tree = git("--git-dir", str(repo), "ls-tree", "-z", COMMIT, "--", SQL, env=env)
    need(tree.returncode == 0, "tree lookup failed")
    expected = f"100644 blob {BLOB}\t{SQL}\0".encode()
    if tree.stdout != expected:
        print("REJECT", "requested commit path did not match the pinned blob", sep="\t")
        return False
    content = git("--git-dir", str(repo), "cat-file", "blob", COMMIT + ":" + SQL, env=env)
    need(content.returncode == 0, "blob read failed")
    oid = hashlib.sha1(f"blob {len(content.stdout)}\0".encode() + content.stdout).hexdigest()
    need((len(content.stdout), oid, sha(content.stdout)) == (20190, BLOB, EXPECTED), "raw identity differs")
    (ROOT / "12-g5-orchestrate.RAW.sql").write_bytes(content.stdout)
    print("RECOVERED", description, COMMIT, SQL, str(len(content.stdout)), oid, EXPECTED, sep="\t")
    return True


def stores():
    roots = [
        ("/private/tmp/postona-x-b-cold.WtrmjTgq", "git-receiver"),
        ("/private/tmp/postona-x-b-cold.zsZ7J3MA", "git-receiver"),
        ("/private/tmp/postona-x-b-integrated-readback.fEqgFSd3", "receiver"),
        ("/private/tmp/postona-b-scope-integrated-NON_APPLY.hYXPnNlG", "candidate"),
        ("/private/tmp/postona-x-issuance-recovery-NON_APPLY.8nAyK6EO", "candidate"),
        ("/private/tmp/postona-x-issuance-recovery-NON_APPLY.8nAyK6EO", "receiver"),
        ("/private/tmp/postona-g5-stage12-13-NON_APPLY.4yCxGv7L", "receiver"),
        (str(DEV / "postona-a09-p3-integrated-20261213.moX7QdJY"), "work"),
    ]
    seen = set()
    for directory, checkout in roots:
        p = Path(directory) / checkout / ".git"
        if not p.is_dir():
            print("UNAVAILABLE", p, sep="\t")
            continue
        p = p.resolve()
        if p in seen:
            continue
        seen.add(p)
        objects = p / "objects"
        if not objects.is_dir():
            print("UNAVAILABLE_OBJECT_DIRECTORY", p, sep="\t")
            continue
        if ((p / "commondir").exists()
                or (objects / "info" / "alternates").exists()
                or (objects / "info" / "http-alternates").exists()):
            print("EXCLUDED_EXTERNAL_STORE", p, sep="\t")
            continue
        loose = sum(1 for entry in objects.glob("[0-9a-f][0-9a-f]/*") if entry.is_file())
        packs = list((objects / "pack").glob("pack-*.pack"))
        without_index = [pack.name for pack in packs if not pack.with_suffix(".idx").is_file()]
        need(not without_index, f"{p}: unindexed local pack needs separate recovery")
        print("STORE_INVENTORY", p, f"loose={loose}", f"packs={len(packs)}", sep="\t")
        yield p


def archive_paths():
    allowed = ("postona-72932b37-cold-review-NON_APPLY.tar.gz",
               "postona-section6-a63cc16-NON_APPLY.tar.gz",
               "postona-a09-a7e1758-deadline-b-NON_APPLY.tar.gz",
               "postona-a09-60661b2-rereview-NON_APPLY.tar.gz",
               "postona-a09-three-designs-a3458d5-NON_APPLY.tar.gz",
               "postona-a09-90661cc-review-7575637640-NON_APPLY.tar.gz",
               "postona-a09-p3-b432278-integrated-NON_APPLY.tar.gz",
               "postona-x-issuance-recovery-31bcd7d-diff-NON_APPLY.tar.gz",
               "postona-x-issuance-recovery-e7f7c10-p2-NON_APPLY.tar.gz",
               "postona-x-issuance-recovery-1144bf5-followup-NON_APPLY.tar.gz",
               "postona-x-issuance-recovery-f4da0cc-SQL-evidence-NON_APPLY.tar.gz")
    for name in allowed:
        yield INBOX / name
    for directory in ("postona-b-owner-route-4668091-NON_APPLY",
                      "postona-x-b-issuance-integrated-a960225-NON_APPLY",
                      "postona-x-b-issuance-map-225ebbf-NON_APPLY",
                      "postona-x-issuance-recovery-829ae3f-SQL-inventory-NON_APPLY",
                      "postona-x-issuance-recovery-f4da0cc-sql-anchor-NON_APPLY"):
        yield DEV / directory / (directory + ".tar.gz")


def bundle_packs():
    for prefix in ("g5-stage12-13", "g5-forward12-p2", "x-stage09-claim-xid",
                   "x-stage09-reader", "x-claim-ack-recovery", "b-g5-pair-preflight"):
        for p in sorted(DEV.glob(f"postona-{prefix}-*.bundle")):
            yield str(p), p.read_bytes()
    for prefix in ("postona-x-stage13-capture-2b1766a-NON_APPLY", "postona-x-stage13-pending-scope-007e07f-NON_APPLY"):
        p = DEV / prefix / "candidate.bundle"
        if p.is_file():
            yield str(p), p.read_bytes()


def read_archives(receiver):
    bundles = []
    for path in archive_paths():
        if not path.is_file():
            print("ARCHIVE_UNAVAILABLE", path, sep="\t")
            continue
        count = 0
        with tarfile.open(path, "r:gz") as archive:
            for member in archive:
                if not member.isfile():
                    continue
                if member.name.endswith(".bundle"):
                    bundles.append((f"{path}:{member.name}", archive.extractfile(member).read()))
                    count += 1
                    continue
                match = re.search(r"/objects/([0-9a-f]{2})/([0-9a-f]{38})$", member.name)
                if match:
                    packed = archive.extractfile(member).read()
                    data = zlib.decompress(packed)
                    oid = match[1] + match[2]
                    need(hashlib.sha1(data).hexdigest() == oid, f"loose object hash differs: {member.name}")
                    dst = receiver / "objects" / match[1] / match[2]
                    dst.parent.mkdir(exist_ok=True)
                    dst.write_bytes(packed)
                    count += 1
                elif re.search(r"/objects/pack/pack-[0-9a-f]+\.(pack|idx)$", member.name):
                    name = PurePosixPath(member.name).name
                    target = receiver / "objects" / "pack" / name
                    target.write_bytes(archive.extractfile(member).read())
                    count += 1
        print("ARCHIVE_GIT_MEMBERS", path, count, sep="\t")
    return bundles


def index_bundles(sources):
    recognized = {}
    for label, data in sources:
        header, separator, pack = data.partition(b"\n\n")
        need(separator and header.startswith((b"# v2 git bundle", b"# v3 git bundle"))
             and pack.startswith(b"PACK"), f"unexpected bundle format: {label}")
        digest = sha(data)
        if digest in recognized:
            print("BUNDLE_DUPLICATE", digest, label, sep="\t")
            continue
        recognized[digest] = label
        yield label, digest, pack


def main():
    print("CHECK_ORDER", COMMIT, ORIGIN, COMMIT + ":" + SQL, BLOB, sep="\t")
    local = list(stores())
    receiver = ROOT / "git-receiver"
    result = git("init", "--quiet", "--bare", "--template=", str(receiver))
    need(result.returncode == 0, "temporary Git receiver init failed")
    for repo in local:
        # Several retained directories have objects but no Git HEAD. Read the
        # object directory directly through our isolated metadata.
        env = dict(ENV, GIT_OBJECT_DIRECTORY=str(repo / "objects"))
        if probe(receiver, str(repo / "objects"), env=env):
            return
    source_bundles = [*bundle_packs(), *read_archives(receiver)]
    # Borrow only from the independent, read-only stores already probed above.
    env = dict(ENV, GIT_ALTERNATE_OBJECT_DIRECTORIES=os.pathsep.join(str(r / "objects") for r in local))
    pending = list(index_bundles(source_bundles))
    while pending:
        remainder = []
        for label, digest, pack in pending:
            result = git("--git-dir", str(receiver), "index-pack", "--stdin", "--fix-thin",
                         input=pack, env=env)
            if result.returncode:
                remainder.append((label, digest, pack, result.stderr.decode().strip()))
            else:
                print("PACK_INDEXED", digest, label, sep="\t")
        if len(remainder) == len(pending):
            for label, digest, _, error in remainder:
                print("PACK_UNRESOLVED", digest, label, error, sep="\t")
            break
        pending = [(label, digest, data) for label, digest, data, _ in remainder]
    if probe(receiver, "isolated local object receiver", env=env):
        return
    positives = [
        "84bff64e28a989fc63b1632164947cfb8cd57ffd",
        "e7f7c10bc2b25832add115f16b5f243a61c6e769",
        "d1bdb7da0cd91961dc2193a774765b994ac5c009",
    ]
    result = git("--git-dir", str(receiver), "cat-file", "--batch-check",
                 input=("\n".join(positives) + "\n").encode())
    actual = result.stdout.decode().splitlines()
    need(result.returncode == 0 and len(actual) == 3 and
         all(value.split()[1] == kind for value, kind in zip(actual, ("commit", "commit", "blob"))),
         "positive controls failed in the isolated Git receiver")
    for value in actual:
        print("POSITIVE_CONTROL", value, sep="\t")
    print("RESULT", "RAW_NOT_RECOVERED_IN_CHECKED_SCOPE", sep="\t")


if __name__ == "__main__":
    main()
