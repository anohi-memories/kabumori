"""Additional expected grant surface with SQL21 present."""
import json

def extend_acl(expected):
    c = json.loads(expected.read_text())
    c["functions"]["x_manual_quota_release_v2"] = {
        "args": "", "returns": "trigger",
        "owner": "postona_ai_g3_owner", "execute": [],
        "volatility": "v", "lock_timeout_required": True,
    }
    expected.write_text(json.dumps(c, indent=2) + "\n")
