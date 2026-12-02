"""Deploy the native account-reels editor to an existing Docker/PM2 SNS Studio frontend."""
import argparse
import contextlib
import csv
import difflib
import hashlib
from http.client import HTTPConnection, HTTPException
import io
import json
import os
from pathlib import Path, PurePosixPath
import re
import secrets
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.error
import urllib.request

BASE = '4664f5b1f899b36f74aadecdd679368aa4d01a88'
PREVIOUS = 'd9d293bf7e4a237560e99626ef358f1f259fac8d'
RELEASE = '78dae985a9362e38d28e4df484452d34a276e4c3'
REPO = 'amvi-commits/postiz-app'
FRONT = '/app/apps/frontend'
ROOT = '/app/.sns-reference-reels'
NATIVE = 'src/components/sns-studio/'
GLUE = (NATIVE + 'sns-studio.tsx', NATIVE + 'video-tools-workspace.tsx')
BRIDGE = NATIVE + 'account-reel-workspace.tsx'
HELPER = 'scripts/sns-studio/reel-frontend-release.cjs'
PUBLIC = 'public/reel-presets/'
DOCKER = ['docker', '--context', 'desktop-linux']
# The digest covers the sorted relative paths and bytes of all 20 approved frontend files.
TREE_HASH = 'cb92db622bd7f947897118f976b225f85f8290069740b4ab265c9a0061fbdf59'
HELPER_HASH = '28c8f738c297634ffee66a0472ec028aee2756cb7b0cded96a973cfb16358891'
PREVIOUS_HELPER_HASH = 'b09c6f14235ed196b80461c417ad2ffdb961e94e34bee7456c5b33d747483c49'
FONT_HASHES = {
    'src/fonts/jakarta.ts': '2040dd26b0ea8612f10d35ad22b76683045a4adcf473bdacf8763364272c4770',
    'src/fonts/PlusJakartaSans.ttf': '89b3fb38aa0d275d7a731d0d817a4f1622b316b4d7fbdedcf02ee9099ff68bc8',
    'src/fonts/PlusJakartaSans-Italic.ttf': '9529eb888668b6a3c6dd75b6341a2fc5263fb6c9e788822e6117c29dd9e8b115',
    'src/fonts/OFL.txt': '995c7199cab65954f545996326755daee7b63cc6b42b06c13da1f9502ab08a99',
}
FONT_LAYOUTS = (
    'src/app/(app)/layout.tsx',
    'src/app/(extension)/layout.tsx',
    'src/app/(provider)/layout.tsx',
    'src/components/new-layout/layout.component.tsx',
)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def note(message):
    print(message, flush=True)


def docker(*args, data=None, show=False, stdin=None, stdout=None):
    output = stdout if stdout is not None or show else subprocess.PIPE
    process = subprocess.run([*DOCKER, *args], input=data, stdin=stdin, stdout=output,
                             stderr=None if show else subprocess.PIPE)
    if process.returncode:
        detail = '' if show else process.stderr.decode('utf-8', 'replace').strip()[-1300:]
        raise RuntimeError('Docker ' + args[0] + ' failed. ' + detail)
    return process.stdout


def put(container, root, entries):
    archive = io.BytesIO()
    with tarfile.open(fileobj=archive, mode='w') as tar:
        for name, contents in entries.items():
            item = tarfile.TarInfo(name)
            item.mode, item.size = 0o644, len(contents)
            tar.addfile(item, io.BytesIO(contents))
    docker('exec','-i',container,'tar','-xf','-','-C',root, data=archive.getvalue())


def fetch(url):
    for attempt in range(3):
        try:
            with urllib.request.urlopen(urllib.request.Request(url,headers={'User-Agent':'SNS-Studio-frontend-update'}),timeout=75) as r:
                return r.read()
        except OSError:
            if attempt == 2: raise
            time.sleep(1 + attempt)


def upstream(commit, rel):
    return fetch(f'https://raw.githubusercontent.com/{REPO}/{commit}/apps/frontend/{rel}')


def load_release(revision):
    payload = {}
    fonts = {}
    helper = None
    with tarfile.open(fileobj=io.BytesIO(fetch(f'https://codeload.github.com/{REPO}/tar.gz/{revision}')),mode='r:gz') as tar:
        for member in tar:
            if not member.isfile(): continue
            parts = PurePosixPath(member.name).parts[1:]
            rel = '/'.join(parts)
            if rel == HELPER:
                helper = tar.extractfile(member).read()
            elif rel.startswith('apps/frontend/'):
                name = rel.removeprefix('apps/frontend/')
                if name.startswith(PUBLIC) or name in (*GLUE, BRIDGE):
                    payload[name] = tar.extractfile(member).read()
                elif name in FONT_HASHES:
                    fonts[name] = tar.extractfile(member).read()
    catalog = ''.join(name + ':' + digest(payload[name]) + '\n' for name in sorted(payload))
    if digest(catalog.encode()) != TREE_HASH or helper is None or digest(helper) != HELPER_HASH:
        raise RuntimeError('The downloaded frontend release or updater helper did not match its fingerprint')
    if {name: digest(contents) for name, contents in fonts.items()} != FONT_HASHES:
        raise RuntimeError('The bundled frontend fonts did not match their fingerprints')
    return payload, helper, fonts


def builder_font_files(layouts, fonts):
    """Use the repository's local font for the two historical Jakarta declarations."""
    output = {}
    font_import = "import { Plus_Jakarta_Sans } from 'next/font/google';"
    local_import = "import { jakartaSans } from '@gitroom/frontend/fonts/reference-reel-build/jakarta';"
    for name, source in layouts.items():
        linebreak = '\r\n' if '\r\n' in source else '\n'
        if source.count(font_import) != 1 or source.count('Plus_Jakarta_Sans') != 2:
            continue
        for weights in ("'600', '500'", "'600', '500', '700'"):
            declaration = linebreak.join((
                'const jakartaSans = Plus_Jakarta_Sans({',
                f'  weight: [{weights}],',
                "  style: ['normal', 'italic'],",
                "  subsets: ['latin'],",
                '});',
            ))
            if source.count(declaration) == 1:
                output[name] = source.replace(font_import, local_import).replace(declaration, '').encode()
                break
    if output:
        # The local font module emits the actual font bytes into .next/static/media. These
        # source files belong only to the disposable builder, including its license copy.
        for name, contents in fonts.items():
            output['src/fonts/reference-reel-build/' + PurePosixPath(name).name] = contents
    return output


def edits(base, version):
    return [(i,j,version[k:l]) for kind,i,j,k,l in difflib.SequenceMatcher(None,base,version,autojunk=False).get_opcodes() if kind != 'equal']


def merge_glue(name, base, local, new):
    if local == base or local == new: return new
    convert = lambda data: data.decode('utf-8').replace('\r\n','\n')
    b, live, target = map(convert, (base, local, new))
    # These two imports may have other hooks on a local branch. Preserve their order.
    if name.endswith('/video-tools-workspace.tsx'):
        pattern = re.compile(r"^import React, \{([^}\n]+)\} from ['\"]react['\"];", re.M)
        a, c, t = (pattern.search(s) for s in (b,live,target))
        if a and c and t:
            required = [x.strip() for x in t[1].split(',') if x.strip() not in {s.strip() for s in a[1].split(',')}]
            current = [x.strip() for x in c[1].split(',')]
            if current == [x.strip() for x in a[1].split(',')]:
                current = [x.strip() for x in t[1].split(',')]
            else:
                current.extend(x for x in required if x not in current)
            live = live[:c.start(1)] + ' ' + ', '.join(current) + ' ' + live[c.end(1):]
            target = target[:t.start()] + a[0] + target[t.end():]
    lines = b.splitlines(keepends=True)
    changes = edits(lines, live.splitlines(keepends=True))
    for start, end, added in edits(lines, target.splitlines(keepends=True)):
        if (start,end,added) in changes: continue
        for lo,hi,value in changes:
            # A local insertion at a shared boundary can precede the new feature.
            if max(start,lo) < min(end,hi) or lo < start < hi or start < lo < end:
                raise RuntimeError(f'Overlapping local edit in {name} near original line {start+1}. The live UI is unchanged.')
        changes.append((start,end,added))
    result, pos = [], 0
    for lo,hi,value in sorted(changes,key=lambda c:(c[0],c[1])):
        result.extend(lines[pos:lo])
        result.extend(value)
        pos = hi
    result.extend(lines[pos:])
    rendered = ''.join(result)
    if b'\r\n' in local: rendered = rendered.replace('\n','\r\n')
    return rendered.encode()


def build_files(app, wanted, old):
    result = dict(wanted)
    for name, intended in wanted.items():
        if old[name] is None:
            if name in GLUE: raise RuntimeError('Missing management source: ' + name)
            continue
        if old[name] == digest(intended): continue
        if name in GLUE:
            current = docker('exec', app, 'cat', FRONT + '/' + name)
            if digest(current) != old[name]: raise RuntimeError('Source changed during preparation: ' + name)
            result[name] = merge_glue(name, upstream(BASE,name), current, intended)
        else:
            try: previous = upstream(PREVIOUS, name)
            except urllib.error.HTTPError as err:
                if err.code != 404: raise
                previous = None
            if previous is None or old[name] != digest(previous):
                raise RuntimeError('Unrecognized local version of ' + name + '. No live files were changed.')
    return result


# Source inputs are read from the active container. The builder inherits installed dependencies
# from the same image. Mounted runtime data and environment files are outside the archive.
SOURCE = """set -eu
cd /app
set -- apps/frontend tsconfig*.json package.json
for item in libraries/*/src apps/backend/src; do if test -d "$item"; then set -- "$@" "$item"; fi; done
tar --sort=name --exclude=node_modules --exclude='.next*' --exclude=dist --exclude=.turbo --exclude=.git --exclude='.env*' --exclude='*.tsbuildinfo' -cf - "$@"
"""
CLEAN = """set -eu
cd /app
test -f "apps/frontend/.next/$1"
test -f "$TMPDIR/$1"
rm -- "apps/frontend/.next/$1" "$TMPDIR/$1"
find apps/frontend -mindepth 1 -maxdepth 1 ! -name node_modules ! -name .next -exec rm -rf -- {} +
rm -rf libraries/*/src apps/backend/src
rm -f .env .env.local .env.production .env.production.local
"""
def stream(source, destination=None):
    total = hashlib.sha256()
    with subprocess.Popen([*DOCKER,*source], stdout=subprocess.PIPE) as reader:
        try:
            with contextlib.ExitStack() as stack:
                writer = stack.enter_context(subprocess.Popen([*DOCKER,*destination], stdin=subprocess.PIPE)) if destination else None
                while chunk := reader.stdout.read(1024*1024):
                    total.update(chunk)
                    if writer: writer.stdin.write(chunk)
                if writer:
                    writer.stdin.close()
                    if writer.wait(): raise RuntimeError('The staging transfer was not accepted')
            if reader.wait(): raise RuntimeError('The staging archive was incomplete')
        finally:
            reader.stdout.close()
    return total.hexdigest()


def helper(container, script, action, arg=None, stdin=None):
    args = ['exec']
    if stdin is not None: args.append('-i')
    args += [container,'node',script,action]
    if arg: args.append(arg)
    return json.loads(docker(*args, data=None if stdin is None else json.dumps(stdin).encode()))


def get_gateway_response(port, route):
    conn = HTTPConnection('127.0.0.1', port, timeout=12)
    try:
        conn.request('GET',route,headers={'Host':f'localhost:{port}','Accept-Encoding':'identity'})
        r = conn.getresponse()
        return r.status, r.read()
    finally: conn.close()


def gateway(port, proof=None, attempts=1):
    for i in range(attempts):
        try:
            status, _ = get_gateway_response(port,'/auth/login')
            if not 200 <= status < 400: raise RuntimeError('Login returned ' + str(status))
            for item in (proof or {}).get('chunks',[]):
                status, content = get_gateway_response(port,item['path'])
                if status != 200 or digest(content) != item['sha256']: raise RuntimeError('Gateway served a different client build')
            return
        except (OSError, RuntimeError, HTTPException):
            if i+1 == attempts: raise
            time.sleep(2)


def bind_directory(source, destination, marker):
    source.mkdir()
    (source / marker).touch()
    # --mount uses CSV and Windows paths may contain spaces and commas.
    argument = io.StringIO()
    csv.writer(argument, lineterminator='').writerow(['type=bind', 'source=' + str(source.resolve()), 'target=' + destination])
    return ['--mount', argument.getvalue()]


def hash_file(path):
    with path.open('rb') as file:
        return hashlib.file_digest(file, 'sha256').hexdigest()


def build_candidate(image, env, src, source_hash, files, fonts, code, archive):
    builder = 'sns-reel-build-' + secrets.token_hex(12)
    with tempfile.TemporaryDirectory(prefix='sns-reels-') as temporary:
        work = Path(temporary)
        free = shutil.disk_usage(work).free / 2**30
        note(f'2/4 Building in {work} ({free:.1f} GiB free on this drive).')
        marker = '.' + builder
        mounts = bind_directory(work/'next', FRONT+'/.next', marker)
        mounts += bind_directory(work/'temp', '/tmp/sns-reel-work', marker)
        env_args = ['-e','TMPDIR=/tmp/sns-reel-work','-e','NEXT_TELEMETRY_DISABLED=1']
        for name, value in env.items():
            env_args += ['-e', name+'='+value]
        docker('create','--name',builder,'--network','bridge','--entrypoint','sh',*mounts,*env_args,image,'-c','exec sleep infinity')
        try:
            docker('start',builder)
            docker('exec',builder,'sh','-c',CLEAN,'prepare',marker)
            copied = stream(src,['exec','-i',builder,'tar','-xf','-','-C','/app'])
            if copied != source_hash:
                raise RuntimeError('Studio sources changed before the build. Run the updater again.')
            read_layouts = (
                "const fs=require('node:fs'); const files=process.argv.slice(1).filter(f=>fs.existsSync(f));"
                "console.log(JSON.stringify(Object.fromEntries(files.map(f=>[f,fs.readFileSync(f,'utf8')]))));"
            )
            layouts = json.loads(docker('exec','-w',FRONT,builder,'node','-e',read_layouts,*FONT_LAYOUTS))
            font_files = builder_font_files(layouts, fonts)
            if font_files:
                note('    Using bundled Plus Jakarta Sans for the legacy layouts.')
            put(builder, FRONT, {**files, **font_files})
            put(builder,'/tmp',{'reel-check.cjs':code})
            docker('exec','-w',FRONT,builder,'pnpm','run','build',show=True)
            if font_files:
                put(builder, FRONT+'/.next', {'static/media/PlusJakartaSans-OFL.txt':fonts['src/fonts/OFL.txt']})
            proof = helper(builder,'/tmp/reel-check.cjs','candidate')
            # Keep Unix metadata and stream binary output directly to the host file.
            with archive.open('xb') as out:
                docker('exec',builder,'tar','--exclude=./cache','--exclude=./trace','--exclude=./diagnostics',
                       '-cf','-','-C',FRONT+'/.next','.',stdout=out)
            return proof
        finally:
            docker('rm','-f','-v',builder)


def prepared_candidate(revision, image, state, src, source_hash, files, fonts, code):
    root = Path(os.environ.get('LOCALAPPDATA') or tempfile.gettempdir()) / 'SNSStudio' / 'reel-builds'
    root.mkdir(parents=True,exist_ok=True)
    signature = digest(json.dumps([revision,image,state,source_hash],sort_keys=True).encode())
    for receipt in root.glob(signature+'-*.json'):
        archive = receipt.with_suffix('.tar')
        try:
            saved = json.loads(receipt.read_text(encoding='utf-8'))
            if saved['sha256'] == hash_file(archive) and saved['proof']['build'] != state['build']:
                note('2/4 Reusing the verified Windows build for the current Studio sources.')
                return archive, saved['proof']
        except (OSError, ValueError, KeyError):
            continue
    suffix = signature + '-' + secrets.token_hex(6)
    archive = root / (suffix+'.tar')
    try:
        proof = build_candidate(image,state['env'],src,source_hash,files,fonts,code,archive)
        if proof['build'] == state['build']:
            raise RuntimeError('The rebuilt frontend has the same build identity')
        saved = {'sha256':hash_file(archive),'proof':proof}
        partial = root / (suffix+'.tmp')
        partial.write_text(json.dumps(saved),encoding='utf-8')
        partial.replace(archive.with_suffix('.json'))
        return archive,proof
    except BaseException:
        archive.unlink(missing_ok=True)
        raise


def check_staging_space(archive, storage, files):
    block = storage['block']
    allocated = lambda n: ((n+block-1)//block)*block
    runtime, entries = 0, 0
    with tarfile.open(archive,mode='r:') as bundle:
        for item in bundle:
            path = PurePosixPath(item.name)
            if path.is_absolute() or '..' in path.parts:
                raise RuntimeError('The candidate contains an invalid path')
            runtime += allocated(item.size) if item.isfile() else block
            entries += 1
    # One staged copy plus the installed files and their backups. The old build normally
    # moves by rename; the copy fallback checks its actual footprint only when needed.
    files_bytes = sum(allocated(len(contents)) + block for contents in files.values())
    needed = runtime + 3 * files_bytes
    free = storage['free']
    note(f"3/4 New runtime {runtime/2**20:.1f} MiB; previous runtime {storage['oldBytes']/2**20:.1f} MiB; Docker has {free/2**20:.1f} MiB free.")
    if needed > free:
        raise RuntimeError(f'The runtime and editor files need {needed/2**20:.1f} MiB to stage; Docker has {free/2**20:.1f} MiB free. The previous build is active.')
    if storage['inodes'] is not None and entries + 3*len(files) > storage['inodes']:
        raise RuntimeError('Docker has too few free inodes to stage the verified frontend.')


def rollout(app, port, revision, undo):
    identity = json.loads(docker('inspect','--format','{{json .Id}}',app))
    info = lambda key: docker('inspect','--format',key,identity).decode().strip()
    if info('{{.State.Running}}') != 'true': raise RuntimeError('The selected app is not running')
    if any(m['Destination'] == '/' or m['Destination'] == FRONT or FRONT.startswith(m['Destination']+'/') or m['Destination'].startswith(FRONT+'/')
           for m in json.loads(info('{{json .Mounts}}'))):
        raise RuntimeError('The frontend is mounted from an external directory. Its owning source needs the patch.')
    tmp_script = '/tmp/sns-reel-front-' + HELPER_HASH[:16] + '.cjs'
    if undo:
        for expected in (HELPER_HASH, PREVIOUS_HELPER_HASH):
            tmp_script = '/tmp/sns-reel-front-' + expected[:16] + '.cjs'
            found = docker('exec',identity,'sh','-c','if test -f "$1"; then sha256sum "$1"; fi','verify',tmp_script).split()
            if found:
                if found[0].decode() != expected:
                    raise RuntimeError('The installed recovery helper did not match its fingerprint')
                break
        else:
            raise RuntimeError('There is no installed recovery helper')
        release_id = undo if undo != 'latest' else helper(identity,tmp_script,'latest').get('id')
        if not release_id: raise RuntimeError('No release ID is recorded')
        result = helper(identity,tmp_script,'rollback',release_id)
        gateway(port,attempts=8)
        note(json.dumps({'status':result['state'],'release':release_id}))
        return
    gateway(port,attempts=3)
    payload, code, fonts = load_release(revision)
    put(identity,'/tmp',{tmp_script.split('/')[-1]:code})
    latest = helper(identity,tmp_script,'latest')
    state = helper(identity,tmp_script,'inspect',stdin=list(payload))
    old = state['hashes']
    if latest.get('id'):
        m = helper(identity,tmp_script,'status',latest['id'])
        if m['state'] == 'active' and m['feature'] == RELEASE and m['proof']['build'] == state['build'] and all(old[f] == v['new'] for f,v in m['files'].items()):
            gateway(port,m['proof'],attempts=3)
            note(json.dumps({'status':'already_applied','release':latest['id'],'gateway_port':port}))
            return
    files = build_files(identity,payload,old)
    release_id = secrets.token_hex(12)
    staged = ROOT + '/' + release_id
    src = ['exec',identity,'sh','-c',SOURCE]
    source_digest = stream(src)
    archive,proof = prepared_candidate(revision,info('{{.Image}}'),state,src,source_digest,files,fonts,code)
    try:
        check_staging_space(archive,helper(identity,tmp_script,'storage'),files)
        docker('exec',identity,'mkdir','-p',staged+'/candidate',staged+'/new-files')
        put(identity,staged+'/new-files',files)
        with archive.open('rb') as contents:
            docker('exec','-i',identity,'tar','-xf','-','-C',staged+'/candidate',stdin=contents)
        m = {'state':'prepared','feature':RELEASE,'oldBuild':state['build'],'proof':proof,
             'files':{f:{'old':old[f],'new':digest(v)} for f,v in files.items()}}
        put(identity,staged,{'receipt.json':json.dumps(m).encode()})
        if source_digest != stream(src): raise RuntimeError('Management sources changed while building. Run the same command again.')
        if info('{{.State.Running}}') != 'true' or json.loads(docker('inspect','--format','{{json .Id}}',app)) != identity:
            raise RuntimeError('The running app was replaced during the build')
        note('4/4 Switching the PM2 frontend and checking the local gateway. Release '+release_id)
        helper(identity,tmp_script,'activate',release_id)
        try: gateway(port,proof,attempts=10)
        except Exception:
            helper(identity,tmp_script,'rollback',release_id)
            raise RuntimeError('The gateway did not serve the updated build. The previous frontend was restored.')
    except BaseException:
        note(f'Verified build saved at {archive}. The same command can reuse it while the inputs match.')
        raise
    finally:
        # Discard only this invocation's candidate if activation never began.
        clean = "const fs=require('fs'),d=process.argv[1],r=d+'/receipt.json'; if(!fs.existsSync(d+'/old-next')&&(!fs.existsSync(r)||JSON.parse(fs.readFileSync(r)).state==='prepared')) fs.rmSync(d,{recursive:true,force:true});"
        subprocess.run([*DOCKER,'exec',identity,'node','-e',clean,staged],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    try:
        archive.with_suffix('.json').unlink(missing_ok=True)
        archive.unlink(missing_ok=True)
    except OSError:
        note(f'The local build archive remains at {archive}.')
    note(json.dumps({'status':'applied','release':release_id,'gateway_port':port,'verified_client_files':len(proof['chunks'])}))


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--app',required=True)
    p.add_argument('--port',type=int,default=4017)
    p.add_argument('--revision',required=True,help='Pinned repository commit containing this updater')
    p.add_argument('--rollback',nargs='?',const='latest')
    args = p.parse_args()
    if not re.fullmatch('[0-9a-f]{40}',args.revision) or not re.fullmatch(r'[a-zA-Z0-9][\w.-]*',args.app) or not 1 <= args.port <= 65535: p.error('Invalid target')
    try:
        note('1/4 Checking the running Studio and the pinned release.')
        rollout(args.app,args.port,args.revision,args.rollback)
    except (OSError,ValueError,RuntimeError,subprocess.SubprocessError,HTTPException) as err:
        print('UPDATE RESULT: '+str(err),file=sys.stderr)
        sys.exit(1)
