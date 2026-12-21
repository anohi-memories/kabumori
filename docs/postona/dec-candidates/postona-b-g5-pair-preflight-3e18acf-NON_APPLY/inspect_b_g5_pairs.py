"""Small offline supplement to the fixed B overlay's existing reverse verifier."""
import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile

from verify_g3_restore_inputs import B, CALLEE, PLAN_SHA, fixed_definition, plan_inputs, require, sha
from verify_g5_forward12 import verify_bytes
from verify_g5_forward12_daily_dependencies import member, open_archive

FORWARD_07 = B + "forward/owner-handoff/07-g5-connect"
FORWARD_12 = B + "forward/atomic-final/12-g5-orchestrate"
REVERSE_98B = B + "reverse/atomic-final/98b-g5-orchestration-restore"
REVERSE_93 = B + "reverse/owner-handoff/93-g5-restore"
PAIR_ORDER = (FORWARD_07, FORWARD_12, REVERSE_98B, REVERSE_93)
PATCH = "inputs/reviewed-to-target.REDACTED.patch"
PACKET_HEAD = "dccb7988b10d566f36527d55d202fa77b3ec6d21"


def restore_projections(inbox, pinned):
    """Materialize only the four pinned review members in an empty directory."""
    with open_archive(inbox, "review") as packet:
        index = json.loads(member(packet, "inputs/PINS.json"))
        patch = member(packet, PATCH)
        require(index["target"] == PACKET_HEAD and sha(patch) == index["projected_patch_sha256"],
                "fixed review patch drift")
        changes = {r["path"]: r for r in index["changed_paths"]}
        env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
        env.update(GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL="/dev/null", GIT_ALLOW_PROTOCOL="")
        result = {}
        with tempfile.TemporaryDirectory(prefix="postona-b-g5-pair-") as work:
            for stage, row in pinned.items():
                expect = row["review_source"]
                path = expect["path"]
                rec = changes[path]
                after = rec["after"]
                require(expect["sha256"] == after["sha256"] and
                        ("blob" not in expect or expect["blob"] == after["blob"]),
                        "manifest/review source disagree: " + path)
                require(after["redacted"] is True, "unexpected input state: " + path)
                destination = Path(work) / path
                destination.parent.mkdir(parents=True, exist_ok=True)
                before = rec["before"]
                if before is not None:
                    raw = member(packet, "inputs/base/" + path)
                    require((len(raw), sha(raw)) == (before["projection_bytes"], before["projection_sha256"]),
                            "review predecessor projection drift: " + path)
                    destination.write_bytes(raw)
                subprocess.run(["git", "--no-lazy-fetch", "--no-replace-objects", "apply", "--include=" + path, "-"],
                               input=patch, cwd=work, env=env, check=True)
                projected = destination.read_bytes()
                require((len(projected), sha(projected)) == (after["projection_bytes"], after["projection_sha256"]),
                        "target review projection drift: " + path)
                result[stage] = (projected, after)
    return result


def check_manifest_pairs(order, pinned):
    require(len(order) == len(set(order)), "duplicate B review stage")
    require(all(stage in order and stage in pinned for stage in PAIR_ORDER), "missing B review stage")
    indices = [order.index(stage) for stage in PAIR_ORDER]
    require(indices == sorted(indices), "the G5 replacement pairs undo in the wrong order")
    for stage, index in zip(PAIR_ORDER, indices):
        row = pinned[stage]
        require(row["owner_lane"] == "g5" and row["target"] == "B", "wrong B owner lane: " + stage)
        require(row["execution"] == "HOLD" and row["approved_sql"] is None,
                "stage is no longer held: " + stage)
        require(index > 0 and row["prospective_predecessor"] == order[index - 1],
                "inconsistent B predecessor: " + stage)
        if stage in (REVERSE_98B, REVERSE_93):
            require(row.get("required_independent_predecessor") == order[index - 1],
                    "independent predecessor drift: " + stage)


def transition(sql):
    result, body = fixed_definition(sql, CALLEE, "(p_schedule_binding_id uuid)", "DEFINER")
    require(result == "RETURNS jsonb", "G5 replacement return type drift")
    oid = re.escape(f"pg_catalog.to_regprocedure('{CALLEE}(uuid)')")
    old = re.findall(r"WHERE p\.oid=" + oid + r" AND p\.prosecdef IS TRUE\s+"
                     r"AND p\.provolatile='v' AND p\.proconfig=ARRAY\['search_path=\"\"'\]::text\[\]\s+"
                     r"AND pg_catalog\.encode\(pg_catalog\.sha256\(pg_catalog\.convert_to\("
                     r"p\.prosrc,'UTF8'\)\),'hex'\)='([0-9a-f]{64})'", sql)
    new = re.findall(r"pg_catalog\.encode\(pg_catalog\.sha256\(pg_catalog\.convert_to\("
                     r"new_proc\.prosrc,'UTF8'\)\),'hex'\)\s+IS DISTINCT FROM '([0-9a-f]{64})'", sql)
    require(len(old) == len(new) == 1 and old[0] != new[0], "missing or ambiguous prosrc transition")
    require(re.search(r"WHERE p\.oid=" + oid + r" AND p\.proowner=\(CURRENT_USER::pg_catalog\.regrole\)::oid", sql)
            is not None, "missing current-owner catalog guard")
    fields = ("proowner", "proacl", "proargtypes", "proargnames", "prorettype", "provolatile", "prosecdef", "proconfig")
    owner_guard = ("SELECT * INTO STRICT new_proc FROM pg_catalog.pg_proc WHERE oid=old_proc.oid; IF ("
                   + ",".join("new_proc." + field for field in fields) + ") IS DISTINCT FROM ("
                   + ",".join("old_proc." + field for field in fields) + ")")
    require(owner_guard in " ".join(sql.replace(",\n", ",").split()).replace(", ", ","),
            "missing owner/ACL and attributes preservation guard")
    return (old[0], new[0]), body


def check_pair_sql(projections):
    changes, bodies = {}, {}
    for phase in PAIR_ORDER:
        changes[phase], bodies[phase] = transition(projections[phase].decode("utf-8"))
    for forward, reverse in ((FORWARD_07, REVERSE_93), (FORWARD_12, REVERSE_98B)):
        require(changes[forward] == changes[reverse][::-1], "inverse body pins differ: " + forward)
    require(changes[FORWARD_07][1] == changes[FORWARD_12][0], "07/12 do not share the same installed body pin")
    require(bodies[FORWARD_07] == bodies[REVERSE_98B], "98b does not restore the projected 07 body")
    return {key: {"required_prosrc_sha256": changes[key][0], "resulting_prosrc_sha256": changes[key][1],
                  "projected_body_sha256": sha(bodies[key].encode("utf-8"))} for key in PAIR_ORDER}


def inspect(overlay, inbox):
    plan, rows, _ = plan_inputs(overlay)
    pinned = {key: rows[key] for key in PAIR_ORDER}
    check_manifest_pairs(plan["profiles"]["B"]["review_order"], pinned)
    recovered = restore_projections(inbox, pinned)
    observations = check_pair_sql({key: data for key, (data, _) in recovered.items()})
    for key in PAIR_ORDER:
        _, packet_pin = recovered[key]
        observations[key].update({
            "owner_lane": pinned[key]["owner_lane"],
            "prospective_predecessor": pinned[key]["prospective_predecessor"],
            "review_source": pinned[key]["review_source"],
            "original_blob_expected": packet_pin["blob"],
            "original_bytes_expected": packet_pin["bytes"],
            "original_status": "NOT_RUN_PROJECTION_ONLY",
            "projection_file_sha256": packet_pin["projection_sha256"],
            "projection_file_bytes": packet_pin["projection_bytes"],
        })
    return {
        "manifest_sha256": PLAN_SHA, "manifest_source_head": plan["source_head"],
        "materialized_review_commit": PACKET_HEAD,
        "verified_projected_pairs": [[FORWARD_07, REVERSE_93], [FORWARD_12, REVERSE_98B]],
        "verified_projected_dependencies": ["07 forward -> 12 forward", "98b rollback -> 93 rollback"],
        "restored_07_projection_body_equals_98b_output": True,
        "first_missing_original_in_checked_scope": FORWARD_07,
        "observations": observations, "decision": "HOLD_NON_APPLY", "approval_request_ready": False,
        "authorizes_execution": False, "physical_pg17": "NOT_RUN",
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--overlay", type=Path, required=True)
    parser.add_argument("--archive-dir", type=Path, required=True)
    args = parser.parse_args()
    try:
        print(json.dumps(inspect(args.overlay, args.archive_dir), indent=2, sort_keys=True))
    except (OSError, ValueError, KeyError, subprocess.CalledProcessError) as exc:
        parser.exit(1, f"HOLD_NON_APPLY: {exc}\n")
    return 2  # A projection comparison never permits physical execution.


if __name__ == "__main__":
    raise SystemExit(main())
