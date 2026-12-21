"""Run the offline verifier against altered copies of pinned source inputs."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile


def refuse(command, label, expected):
    reply = subprocess.run(command, capture_output=True, text=True, check=False)
    if reply.returncode != 1 or expected not in reply.stderr:
        raise SystemExit(f"{label}: wrong refusal or exit code: {reply.stderr}")
    print(f"{label}: refused (exit 1)")


def changed_sql(directory, direction, before, after, repin):
    plan = directory / "MANIFEST.NON_APPLY.json"
    fixture = json.loads(plan.read_bytes())
    stage = fixture["stages"]["g3"]
    sql = directory / stage[direction]["path"]
    old = sql.read_bytes()
    replacement = old.replace(before.encode(), after.encode(), 1)
    assert replacement != old
    sql.write_bytes(replacement)
    if not repin:
        return
    stage[direction]["sha256"] = sha256(replacement).hexdigest()
    if direction == "forward":
        body_pin = sha256(replacement.split(b"$recovery$")[1]).hexdigest()
        reverse = directory / stage["rollback"]["path"]
        reverse_bytes = reverse.read_bytes().replace(stage["candidate_prosrc_sha256"].encode(), body_pin.encode())
        reverse.write_bytes(reverse_bytes)
        stage["candidate_prosrc_sha256"] = body_pin
        stage["rollback"]["sha256"] = sha256(reverse_bytes).hexdigest()
    plan.write_text(json.dumps(fixture))


def mutate_record(directory, filename, keys, replacement):
    file = directory / filename
    data = json.loads(file.read_bytes())
    target = data
    for key in keys[:-1]:
        target = target[key]
    target[keys[-1]] = replacement
    file.write_text(json.dumps(data))


def review_controls(verify, work, common):
    manifest = "MANIFEST.NON_APPLY.json"
    pins = "SOURCE-PINS.NON_APPLY.json"
    # Harmless whitespace or comments, exercising byte identity independently
    # of the candidate's own rewritten full-file and function-body hashes.
    header = ("LANGUAGE plpgsql STABLE", "LANGUAGE plpgsql  STABLE")
    body = ("  RETURN v_result;", "  -- non-executable review comment\n  RETURN v_result;")
    mutations = (
        ("harmless header whitespace", "forward", *header, False),
        ("harmless body comment", "forward", *body, False),
        ("header plus rewritten candidate pin", "forward", *header, True),
        ("body plus rewritten forward/prosrc/rollback pins", "forward", *body, True),
        ("rollback whitespace plus rewritten pin", "rollback", "BEGIN;\n", "BEGIN;\n\n", True),
    )
    evidence = ("source_evidence", "xid_and_scope_evidence")
    flags = (
        ("unclassified source pin", pins, ("extra_input",), {}, "SOURCE-PINS coverage"),
        ("overlapping source classification", manifest, (*evidence, "unverified_raw", "g5_binder"),
         ["34-09-g5-binder-and-readback", "capacity"], "SOURCE-PINS coverage"),
        ("missing unverified source", manifest, (*evidence, "unverified_raw", "g5_binder"),
         [], "SOURCE-PINS coverage"),
        ("unverified source promoted", pins, ("34-09-g5-binder-and-readback", "raw_verified"),
         True, "raw/unverified evidence classification differs"),
        ("unverified source with observed result", pins, ("34-09-g5-binder-and-readback", "observed"),
         "catalog", "raw/unverified evidence classification differs"),
        ("binder approval claimed", manifest, ("source_evidence", "g5_x_binder_raw_verified"),
         True, "unverified evidence marked conclusive"),
        ("real ACL observation claimed", manifest, ("reader_acl", "role_membership_candidate", "observed"),
         {}, "complete reader ACL/stop contract differs"),
        ("operator SET permission proposed", manifest,
         ("reader_acl", "role_membership_candidate", "future_operator_to_owner"),
         "SET TRUE", "complete reader ACL/stop contract differs"),
        ("owner route prematurely approved", manifest, ("reader_acl", "existing_owner_route", "approved"),
         True, "complete reader ACL/stop contract differs"),
        ("recovery stop without explicit null", manifest, ("reader_acl", "disable_recovery"),
         {"method": "explicit_null_or_job_stop", "observed": None}, "complete reader ACL/stop contract differs"),
        ("extra ACL contract key", manifest, ("reader_acl", "approval_override"),
         "fixture", "complete reader ACL/stop contract differs"),
    )
    for index, (label, direction, before, after, repin) in enumerate(mutations):
        copy = work / f"sql-{index}"
        shutil.copytree(verify.parent, copy)
        changed_sql(copy, direction, before, after, repin)
        refuse([sys.executable, "-B", str(copy / verify.name), *common], label,
               f"g3 {direction}: independent SQL anchor bytes differ")
    for index, (label, filename, keys, replacement, expected) in enumerate(flags):
        copy = work / f"flag-{index}"
        shutil.copytree(verify.parent, copy)
        mutate_record(copy, filename, keys, replacement)
        refuse([sys.executable, "-B", str(copy / verify.name), *common], label, expected)
    return len(mutations) + len(flags)


def candidate_inventory_controls(verify, work, common):
    cases = (
        ("extra top-level SQL", "extra.NON_APPLY.sql", "extra", "undeclared candidate SQL"),
        ("extra nested mixed-case SQL", "nested/extra.SQL", "extra", "undeclared candidate SQL"),
        ("missing declared SQL", "01-g5-forward.NON_APPLY.sql", "missing", "missing candidate SQL"),
        ("declared SQL as a symbolic link", "01-g5-forward.NON_APPLY.sql", "link",
         "candidate directory symbolic link"),
        ("linked candidate subtree", "nested", "link", "candidate directory symbolic link"),
    )
    for index, (label, name, action, expected) in enumerate(cases):
        copy = work / f"inventory-{index}"
        shutil.copytree(verify.parent, copy)
        target = copy / name
        if action == "extra":
            target.parent.mkdir(exist_ok=True)
            target.write_text("-- benign inert inventory fixture\n")
        elif action == "missing":
            target.unlink()
        else:
            if target.exists():
                target.unlink()
            target.symlink_to(verify.parent / name if name.endswith(".sql") else verify.parent)
        refuse([sys.executable, "-B", str(copy / verify.name), *common], label, expected)
    return len(cases)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("sources", type=Path)
    parser.add_argument("--trusted-sql-archive", type=Path, required=True)
    parser.add_argument("--ecpg", default="ecpg")
    args = parser.parse_args()
    verify = Path(__file__).with_name("verify.py")
    prefix = [sys.executable, "-B", str(verify)]
    common = ["--ecpg", args.ecpg, "--trusted-sql-archive", str(args.trusted_sql_archive)]
    command = prefix + common
    positive = subprocess.run(command + ["--verified-sources", str(args.sources)],
                              capture_output=True, text=True, check=False)
    if (positive.returncode != 0 or positive.stdout.count("full bytes match independent anchor") != 4
            or "HOLD_NON_APPLY" not in positive.stdout):
        raise SystemExit(f"fixed reference did not reproduce: {positive.stderr}")
    print("fixed original archive: four full-byte matches; HOLD_NON_APPLY (exit 0)")
    cases = (
        ("g3_week.sql", "g3_claim.sql", "g3_week: raw Git blob"),
        ("dccb-13-g3-invoker.RAW.sql", None, "dccb-13-g3-invoker.RAW.sql"),
        ("34-09-g5-binder-and-readback.RAW.sql",
         "34-09-g5-binder-and-readback.PROJECTION.sql", "unadopted source in raw slot"),
    )
    with tempfile.TemporaryDirectory(prefix="postona-issuance-p2-inputs-") as directory:
        for index, (target, replacement, expected) in enumerate(cases):
            scratch = Path(directory) / str(index)
            scratch.mkdir()
            for source in args.sources.glob("*.sql"):
                shutil.copyfile(source, scratch / source.name)
            if replacement is None:
                (scratch / target).unlink()
            else:
                shutil.copyfile(args.sources / replacement, scratch / target)
            refuse(command + ["--verified-sources", str(scratch)], target, expected)
        work = Path(directory)
        refuse(prefix + ["--trusted-sql-archive", str(work / "missing.tar.gz")],
               "missing independent archive", "independent SQL anchor archive is missing")
        altered = work / "altered.tar.gz"
        data = args.trusted_sql_archive.read_bytes()
        altered.write_bytes(data[:-1] + bytes([data[-1] ^ 1]))
        refuse(prefix + ["--trusted-sql-archive", str(altered)],
               "modified independent archive", "independent SQL anchor archive SHA-256 differs")
        reviewed = review_controls(verify, work, common)
        inventory = candidate_inventory_controls(verify, work, common)
    print(f"{len(cases) + reviewed + inventory + 2} refusals; physical PG17 NOT_RUN")



if __name__ == "__main__":
    main()
