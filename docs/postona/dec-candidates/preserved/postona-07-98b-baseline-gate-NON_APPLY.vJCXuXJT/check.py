"""Offline evidence intake only; there is deliberately no executable mode."""
import json, re, sys
from pathlib import Path

def digest(value):
    return type(value) is str and re.fullmatch(r'[0-9a-f]{64}',value) is not None

def check(candidate, reference):
    errors=[]
    reasons={
        "owner_installation":"initial B setup is a separate decision",
        "forward07":"new fixed 07 definition, qualified caller and G5 owner",
        "stage12_daily":"complete context lock, not authorization-only adapter",
        "reverse98b":"exact baseline and expected predecessor/successor catalog",
    }
    if type(candidate) is not dict or candidate.get('kind')!='NON_APPLY_07_98B_SUCCESSOR':
        return {"state":"HOLD_NON_APPLY","authorizes_execution":False,"missing":["versioned successor intake"]}
    def proof(key, fields):
        data=candidate.get(key)
        if type(data) is not dict or any(not digest(data.get(f)) for f in fields):
            errors.append(reasons[key])
            return None
        return data
    owner=proof('owner_installation',('manifest_sha256','isolated_catalog_sha256'))
    f=proof('forward07',('sql_sha256','caller_sha256','owner_manifest_sha256','after_catalog_sha256'))
    d=proof('stage12_daily',('sql_sha256','context_lock_prosrc_sha256','writer_manifest_sha256'))
    b=proof('reverse98b',('sql_sha256','before_catalog_sha256','after_catalog_sha256','owner_manifest_sha256'))
    if d and (d['sql_sha256']==reference['review_sql']['sha256'] or
              d['context_lock_prosrc_sha256']==reference['adapter_prosrc_sha256']):
        errors.append('authorization-only 12 cannot satisfy daily stage 12')
    if b and f and (b['owner_manifest_sha256']!=f['owner_manifest_sha256'] or
                   b['after_catalog_sha256']!=f['after_catalog_sha256']):
        errors.append('98b restore owner / target does not match fixed 07')
    if owner and f and owner['manifest_sha256']==f['owner_manifest_sha256']:
        errors.append('initial B setup proof cannot be substituted with object owner manifest')
    return {"state":"HOLD_NON_APPLY" if errors else "SHAPE_ONLY_REVIEW_REQUIRED",
            "authorizes_execution":False, "missing":errors}

if __name__=='__main__':
    ref=json.loads(Path(__file__).with_name('pinned.json').read_text())
    wrapper=json.loads(Path(sys.argv[1]).read_text())
    print(json.dumps(check(wrapper,ref),indent=2))
