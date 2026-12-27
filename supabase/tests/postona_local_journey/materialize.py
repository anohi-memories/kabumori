"""Make a closed module directory from Deno's cached JSR source. No resolver or downloader."""
import hashlib
import json
import os
import posixpath
import re
from pathlib import Path
from world import require

META=b'\n// denoCacheMetadata='
PATTERN=re.compile(r"""(?P<pre>\bfrom\s*|\bimport\s*(?:\(\s*)?)(?P<q>["'])(?P<name>[^"']+)(?P=q)""")
JSR=re.compile(r'jsr:/?(@[a-z0-9_-]+/[a-z0-9_-]+)@(\^?)(\d+\.\d+\.\d+)(/[\w./-]+)?')


def version(s):
    return tuple(map(int,s.split('.')))


def materialize(root, cache):
    remote=cache/'remote/https/jsr.io'
    written=set()
    versions={}
    def cached(path):
        require(path.startswith('/@') and '..' not in path,'cache path')
        candidate=remote/hashlib.sha256(path.encode()).hexdigest()
        if not candidate.is_file() or candidate.is_symlink():
            raise ValueError("JSR_NOT_CACHED")
        return candidate.read_bytes().split(META)[0]
    def jsr(spec):
        match=JSR.fullmatch(spec)
        require(match, 'unpinned module')
        pkg,caret,want,sub=match.groups()
        if not caret:
            v=want
        else:
            obj=json.loads(cached('/'+pkg+'/meta.json'))
            local=sorted((n for n in obj['versions'] if re.fullmatch(r'\d+\.\d+\.\d+',n)
                          and version(n)[0]==version(want)[0] and version(n)>=version(want)
                          and not obj['versions'][n].get('yanked')),key=version,reverse=True)
            v=next((n for n in local if
                    (remote/hashlib.sha256(f'/{pkg}/{n}_meta.json'.encode()).hexdigest()).is_file()),None)
            require(v, "MISSING_LOCAL_VERSION")
        prefix='/'+pkg+'/'+v
        index=json.loads(cached(prefix+'_meta.json'))
        versions[pkg]=v
        exports=index['exports']
        item=exports if isinstance(exports,str) else exports['.'+(sub or '')]
        return copy_pkg(prefix, index['manifest'],posixpath.normpath('/'+item))
    def copy_pkg(prefix,manifest,file):
        name=prefix+file
        target=root/'deps'/name[1:]
        if name in written:
            return target
        require(file in manifest and file.endswith(('.ts','.js','.mjs')), 'not in cached manifest')
        data=cached(name)
        require('sha256-'+hashlib.sha256(data).hexdigest()==manifest[file]['checksum'],'dependency digest')
        written.add(name)
        def child(item):
            other=posixpath.normpath(posixpath.join(posixpath.dirname(file),item))
            return copy_pkg(prefix,manifest,other)
        save(target,data.decode(),child)
        return target
    def save(target,body,child):
        def local(m):
            spec=m['name']
            if not spec.startswith(('jsr:','npm:','https:','http:','.')): return m[0]
            if spec.startswith('.'):
                if child:
                    child(spec)
                return m[0]
            # The pinned driver needs only the WebCrypto digest API already
            # available in both Deno and the runtime. Avoid optional WASM loaders.
            if spec.startswith('jsr:') and '/@std/crypto@' in spec and spec.endswith('/crypto') and target.name=='auth.ts':
                dest=root/'native_crypto.ts'
                dest.write_text('export const crypto = globalThis.crypto;\n')
                return m['pre']+'"./'+os.path.relpath(dest,target.parent)+'"'
            if spec.startswith('node:'):
                return m[0]
            if spec.startswith("jsr:") and not JSR.fullmatch(spec): return m[0]
            if spec.startswith('jsr:'):
                dest=jsr(spec)
            elif spec.startswith('npm:@anthropic-ai/sdk@') and target.name=='anthropic_adapter.ts':
                # This stack only executes the synthetic OpenAI port. Kill the
                # unreachable, paid secondary adapter before constructing it.
                dest=root/'forbidden.ts'
                dest.write_text('export default class Disabled { constructor() { throw Error("PROVIDER_DISABLED"); } }\n')
            else:
                raise ValueError("NONLOCAL_IMPORT")
            return m['pre']+'"./'+os.path.relpath(dest,target.parent)+'"'
        target.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
        target.write_text(PATTERN.sub(local,body))
    # This is a second, test-only export. Keep the checked sources untouched.
    for src in tuple(root.rglob('*.ts')):
        if 'deps' not in src.relative_to(root).parts:
            save(src,src.read_text(),None)
    return versions
