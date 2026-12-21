"""Verify the five fixed source inputs from the named local archives."""
import hashlib
import json
from pathlib import Path
import tarfile

INBOX = Path("/Users/Shared/autoreview/inbox")
ANCHOR = "postona-x-issuance-recovery-e7f7c10-p2-NON_APPLY"
SOURCES = {
    "core_service_fence": (
        "21a5cad4b71de63265db8517da93c6efc60cdde8",
        "supabase/migrations/20261012130000_common_account_core_service_fence.sql",
        "455b9a6c13beaab8a25dc018d25d966d6e77a240",
        "88dd4507b9b2c2d07d9c9d03fd1853d470fcbedf2c06d778a0d94a5d2e8a40e0",
        "postona-a09-34b8a28-NON_APPLY.tar.gz",
        "context/130000_common_account_core_service_fence/20261012130000_common_account_core_service_fence.sql",
    ),
    "lifecycle_foundation": (
        "21a5cad4b71de63265db8517da93c6efc60cdde8",
        "supabase/migrations/20261001150000_common_account_lifecycle_foundation.sql",
        "203574b8db1a454b96b694272a6e2e7efe40145e",
        "e632214b5602c12ee73d9a7475af36791138099a1a7fdba7e8fb521afc01cde3",
        "postona-72932b37-cold-review-NON_APPLY.tar.gz",
        "inputs/payloads/e632214b5602c12ee73d9a7475af36791138099a1a7fdba7e8fb521afc01cde3",
    ),
    "personal_mvp": (
        "9846c0f062626db1dd4d9e8c10d5b1573e7f4982",
        "supabase/candidates/postona_personal_mvp_auth/MVP_INSTALL.sql",
        "eebaabf2629575901947c0664d6f0002526d3273",
        "e7294e84f3a62fbe17cd6d94fed989f13f03ce6b6f7fafa0fe86e9c318e277b2",
        "postona-72932b37-cold-review-NON_APPLY.tar.gz",
        "inputs/payloads/e7294e84f3a62fbe17cd6d94fed989f13f03ce6b6f7fafa0fe86e9c318e277b2",
    ),
    "g3_stage13": (
        "dccb7988b10d566f36527d55d202fa77b3ec6d21",
        "checks/x-atomic-issue/atomic-final/sql/13-g3-invoker.NON_APPLY.sql",
        "0a99e23245ed81c3bf608f75d558571ae949b5bc",
        "5a34d4c2c7a092f27020c3ce7c6f1af85177b0a2d8615ea4556d87fac6a2382b",
        ANCHOR + ".tar.gz",
        ANCHOR + "/raw-sources/dccb-13-g3-invoker.RAW.sql",
    ),
    "g5_stage12_auth_only": (
        "cd3756520c5c785b24c2f8fed2e89266b18de127",
        "sql/12-g5-orchestrate.NON_APPLY.sql",
        "d1bdb7da0cd91961dc2193a774765b994ac5c009",
        "f251dff0f3b63f2c9272cdb5eb2ddaecf157a7f06bbba62b41ed6bbfb5ead0a4",
        "postona-g5-forward12-cd37565-p2-rereview-NON_APPLY.tar.gz",
        "candidate/sql/12-g5-orchestrate.NON_APPLY.sql",
    ),
}
ARCHIVE_PINS = {
    "postona-a09-34b8a28-NON_APPLY.tar.gz": "6560f8859ea52f23e830f3a58830111bbf63a7d8a42ee24a1e7090ef892044aa",
    "postona-72932b37-cold-review-NON_APPLY.tar.gz": "9f18306d0dc2aa7005dc7e2dd6e25a58c84190c35bb7e00f9e4a5aea51ae6856",
    ANCHOR + ".tar.gz": "6df7964cf43ec4fc95b01fbfdf2aad8deefb960f4cdd39e30fe6121ab2e4f31f",
    "postona-g5-forward12-cd37565-p2-rereview-NON_APPLY.tar.gz": "3b3ba4f05ef7351da96504bc21da55483bb3b226495f1d637e9c62f85ebc518c",
}
SOURCE_IDS = {key: row[3] for key, row in SOURCES.items()}


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def audit():
    for key, (commit, path, blob, digest, filename, member) in SOURCES.items():
        archive_path = INBOX / filename
        if sha256(archive_path.read_bytes()) != ARCHIVE_PINS[filename]:
            raise ValueError(f"{filename}: archive digest differs")
        with tarfile.open(archive_path, "r:gz") as archive:
            entry = archive.getmember(member)
            if not entry.isfile():
                raise ValueError(f"{filename}:{member}: regular file required")
            with archive.extractfile(entry) as stream:
                data = stream.read()
        git_blob = hashlib.sha1(f"blob {len(data)}\0".encode() + data).hexdigest()
        if (git_blob, sha256(data)) != (blob, digest):
            raise ValueError(f"{key}: fixed SQL bytes differ")
        print(json.dumps(dict(source=key, commit=commit, path=path, blob=blob,
                              sha256=digest, bytes=len(data), member=member), sort_keys=True))


if __name__ == "__main__":
    audit()
