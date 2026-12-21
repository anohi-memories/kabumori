"""Restore only the fixed issuance-recovery reference files from existing local review archives."""
import argparse
from hashlib import sha1, sha256
import json
import os
from pathlib import Path
import subprocess
import tarfile

ROOT = Path(__file__).resolve().parent
COLD = ("postona-72932b37-cold-review-NON_APPLY.tar.gz",
        "9f18306d0dc2aa7005dc7e2dd6e25a58c84190c35bb7e00f9e4a5aea51ae6856")
PATCHES = (
    ("34", "postona-a09-34b8a28-NON_APPLY.tar.gz",
     "6560f8859ea52f23e830f3a58830111bbf63a7d8a42ee24a1e7090ef892044aa"),
    ("dccb", "postona-a09-dccb7988-rereview-NON_APPLY.tar.gz",
     "994075207d4d76e7a83164de9b1a2d2898b80d66ad07b126f634e462d872250f"),
)


def verify(raw, pin, projection=False):
    prefix = "projection_" if projection else ""
    if (len(raw), sha256(raw).hexdigest()) != (pin[prefix + "bytes"], pin[prefix + "sha256"]):
        raise SystemExit(f"reference bytes differ: {pin['path']}")
    if not projection:
        blob = sha1(f"blob {len(raw)}\0".encode() + raw).hexdigest()
        if blob != pin.get("blob", pin.get("oid")):
            raise SystemExit(f"reference Git blob differs: {pin['path']}")


def open_fixed(directory, name, digest):
    path = directory / name
    if sha256(path.read_bytes()).hexdigest() != digest:
        raise SystemExit(f"archive digest differs: {name}")
    return tarfile.open(path, "r:gz")


def member(archive, name):
    info = archive.getmember(name)
    if not info.isfile():
        raise SystemExit(f"expected regular member: {name}")
    return archive.extractfile(info).read()


def restore_patch(archive, output, label, pins):
    manifest = json.loads(member(archive, "inputs/PINS.json"))
    patch = member(archive, "inputs/reviewed-to-target.REDACTED.patch")
    if sha256(patch).hexdigest() != manifest["projected_patch_sha256"]:
        raise SystemExit("review patch digest differs")
    changes = {r["path"]: r for r in manifest["changed_paths"]}
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    env.update(GIT_ALLOW_PROTOCOL="", GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL="/dev/null")
    for key, record in pins.items():
        if not key.startswith(label + "-"):
            continue
        pin = record["pin"]
        path = pin["path"]
        row = changes[path]
        if row["after"] != pin or record["raw_verified"] != (not pin["redacted"]):
            raise SystemExit(f"review source classification differs: {key}")
        destination = output / label / path
        destination.parent.mkdir(parents=True, exist_ok=True)
        if row.get("before"):
            baseline = member(archive, "inputs/base/" + path)
            verify(baseline, row["before"], row["before"]["redacted"])
            destination.write_bytes(baseline)
        subprocess.run(["git", "--no-lazy-fetch", "--no-replace-objects", "apply", "--include=" + path, "-"],
                       input=patch, cwd=output / label, env=env, check=True)
        data = destination.read_bytes()
        verify(data, pin, pin["redacted"])
        kind = "PROJECTION" if pin["redacted"] else "RAW"
        (output / f"{key}.{kind}.sql").write_bytes(data)
        print(key, kind, pin["projection_sha256"] if pin["redacted"] else pin["sha256"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive-dir", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True, help="new scratch directory")
    args = parser.parse_args()
    pins = json.loads((ROOT / "SOURCE-PINS.NON_APPLY.json").read_bytes())
    output = args.output.resolve()
    output.mkdir()
    with open_fixed(args.archive_dir, *COLD) as archive:
        context = {r.get("key"): r for r in json.loads(member(archive, "inputs/INPUTS.json"))["context"]}
        for key in ("g3_claim", "g3_week", "capacity", "c433_link"):
            pin = pins[key]["pin"]
            if any(context[key][field] != value for field, value in pin.items()):
                raise SystemExit(f"cold source manifest differs: {key}")
            raw = member(archive, "inputs/payloads/" + pin["sha256"])
            verify(raw, pin)
            (output / (key + ".sql")).write_bytes(raw)
            print(key, "RAW", pin["sha256"])
    for label, name, digest in PATCHES:
        with open_fixed(args.archive_dir, name, digest) as archive:
            restore_patch(archive, output, label, pins)


if __name__ == "__main__":
    main()
