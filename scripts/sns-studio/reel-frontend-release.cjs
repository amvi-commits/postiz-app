/* Operations on the existing Next frontend. Run through apply-reference-reels.py. */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn, spawnSync, execFileSync } = require('node:child_process');

const front = '/app/apps/frontend';
const releases = '/app/.sns-reference-reels';
const hash = data => crypto.createHash('sha256').update(data).digest('hex');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const fileHash = file => fs.existsSync(file) ? hash(fs.readFileSync(file)) : null;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const nextDir = path.join(front, '.next');
const buildId = dir => fs.readFileSync(path.join(dir, 'BUILD_ID'), 'utf8').trim();

function jsonFile(file, value) {
  fs.writeFileSync(file + '.tmp', JSON.stringify(value));
  fs.renameSync(file + '.tmp', file);
}

function frontendProcess() {
  const list = JSON.parse(execFileSync('pm2', ['jlist'], {encoding: 'utf8', maxBuffer: 16 * 1024 * 1024}));
  const found = list.filter(row => row.name === 'frontend' && row.pm2_env?.status === 'online');
  if (found.length !== 1) throw Error('Expected one online PM2 frontend');
  const worker = found[0];
  const cwd = fs.readlinkSync('/proc/' + worker.pid + '/cwd');
  if (cwd !== front && worker.pm2_env.pm_cwd !== front && !worker.pm2_env.args?.includes(front)) {
    throw Error('The PM2 frontend uses a different Next directory: ' + cwd);
  }
  return worker;
}

function fingerprint(files) {
  return Object.fromEntries(files.map(rel => {
    if (!/^(src\/components\/sns-studio\/[\w-]+\.tsx|public\/reel-presets\/[\w./-]+)$/.test(rel) || rel.includes('..')) throw Error('Unexpected frontend path: ' + rel);
    const file = path.join(front, rel);
    let checked = file;
    while (checked !== front) {
      if (fs.lstatSync(checked, {throwIfNoEntry:false})?.isSymbolicLink()) throw Error('Cannot update symlink: ' + checked);
      checked = path.dirname(checked);
    }
    return [rel, fileHash(file)];
  }));
}

function inspect(files) {
  const worker = frontendProcess();
  const env = Object.fromEntries(fs.readFileSync('/proc/' + worker.pid + '/environ', 'utf8').split('\0')
    .filter(item => /^(NEXT_PUBLIC_\w+|STORAGE_PROVIDER|FRONTEND_URL|MAIN_URL|NOT_SECURED|DISABLE_REGISTRATION|STRIPE_PUBLISHABLE_KEY)=/.test(item))
    .map(item => [item.slice(0, item.indexOf('=')), item.slice(item.indexOf('=') + 1)]));
  return { build: buildId(nextDir), hashes: fingerprint(files), env };
}

function walk(dir) {
  return fs.readdirSync(dir, {withFileTypes:true}).flatMap(e => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : (e.isFile() && e.name.endsWith('.js') ? [p] : []);
  });
}

function chunkProof(dir) {
  const found = {};
  const previous = new Set();
  for (const file of walk(path.join(dir, 'static/chunks'))) {
    const bytes = fs.readFileSync(file);
    for (const tag of ['AliasMode', 'Threads', 'CSV']) if (bytes.includes(tag)) previous.add(tag);
    if (bytes.includes('/sns-studio/threads')) {
      for (const route of bytes.toString('utf8').match(/\/sns-studio\/threads[\w/-]*/g) || []) previous.add(route);
    }
    for (const marker of ['account-reels', '/reel-presets/editor.mjs']) {
      if (!found[marker] && bytes.includes(marker)) {
        found[marker] = {path: '/_next/' + path.relative(dir, file).split(path.sep).join('/'), sha256: hash(bytes)};
      }
    }
  }
  return { chunks: Object.values(found), markers: [...previous] };
}

async function serveProof(origin, proof, seconds) {
  let lastError;
  for (let end = Date.now() + seconds * 1000; Date.now() < end;) {
    try {
      for (const c of proof.chunks) {
        const res = await fetch(origin + c.path, {redirect:'manual', signal:AbortSignal.timeout(3500)});
        if (res.status !== 200 || hash(Buffer.from(await res.arrayBuffer())) !== c.sha256) throw Error('unverified asset ' + c.path);
      }
      return;
    } catch (err) { lastError = err; await sleep(800); }
  }
  throw Error('Next frontend did not serve the expected client files. ' + lastError);
}

async function checkCandidate(port) {
  const proof = chunkProof(nextDir);
  if (proof.chunks.length !== 2) throw Error('Both the native navigation and editor import must be present in the new build');
  const binary = require.resolve('next/dist/bin/next', {paths:[front]});
  const child = spawn(process.execPath, [binary,'start','-H','127.0.0.1','-p',String(port)],
    {cwd:front, stdio:['ignore','ignore','inherit']});
  try { await serveProof('http://127.0.0.1:' + port, proof, 75); }
  finally { child.kill(); }
  return {...proof, build:buildId(nextDir)};
}

function matchFiles(manifest, field) {
  const actual = fingerprint(Object.keys(manifest.files));
  for (const [file, history] of Object.entries(manifest.files)) {
    if (actual[file] !== history[field]) throw Error('Local file changed: ' + file);
  }
}

function installFile(from, to) {
  fs.mkdirSync(path.dirname(to), {recursive:true});
  const tmp = to + '.reel-install-' + process.pid;
  try { fs.copyFileSync(from, tmp, fs.constants.COPYFILE_EXCL); fs.renameSync(tmp, to); }
  finally { fs.rmSync(tmp, {force:true}); }
}

function restoreFiles(dir, m) {
  for (const [file, value] of Object.entries(m.files)) {
    if (value.old === value.new) continue;
    if (value.old === null) fs.rmSync(path.join(front, file), {force:true});
    else installFile(path.join(dir, 'old-files', file), path.join(front, file));
  }
}

function restart() {
  execFileSync('pm2', ['restart', 'frontend'], {stdio:['ignore','pipe','pipe'],timeout:45000});
}

function storage(buildDir = nextDir) {
  const fsInfo = fs.statfsSync(buildDir);
  const allocated = execFileSync('du', ['-s', '-B1', buildDir], {encoding:'utf8'});
  return {
    free: fsInfo.bavail * fsInfo.bsize,
    block: fsInfo.bsize,
    inodes: fsInfo.files ? fsInfo.ffree : null,
    oldBytes: Number(allocated.split(/\s+/)[0]),
  };
}

function savePreviousBuild(current, backup, oldBuild) {
  try { fs.renameSync(current, backup); return; }
  catch (err) { if (err.code !== 'EXDEV') throw err; }

  // A lower-layer directory in OverlayFS can reject rename. Complete its
  // rollback copy before removing anything from the currently served build.
  const {oldBytes, free} = storage(current);
  if (oldBytes > free) throw Error('The rollback copy needs ' + Math.ceil(oldBytes / 2**20) +
    ' MiB; Docker has ' + Math.floor(free / 2**20) + ' MiB free.');
  const copy = backup + '-copying';
  try {
    execFileSync('cp', ['-a', '--', current, copy]);
    if (buildId(copy) !== oldBuild) throw Error('The rollback copy has a different build ID');
    fs.renameSync(copy, backup);
  } finally { fs.rmSync(copy, {recursive:true, force:true}); }
  fs.rmSync(current, {recursive:true});
}

async function loginReady() {
  for (let end = Date.now() + 65000; Date.now() < end;) {
    try {
      const res = await fetch('http://127.0.0.1:4200/auth/login', {redirect:'manual',signal:AbortSignal.timeout(3500)});
      await res.body?.cancel();
      if (res.ok || (res.status >= 300 && res.status < 400)) return;
    } catch {}
    await sleep(800);
  }
  throw Error('The restored login page did not become ready');
}

async function restore(dir, m) {
  const backup = path.join(dir, 'old-next');
  if (!fs.existsSync(backup) || buildId(backup) !== m.oldBuild) throw Error('Previous build is unavailable');
  const removed = path.join(dir, 'removed-next-' + Date.now());
  if (fs.existsSync(nextDir)) {
    try { fs.renameSync(nextDir, removed); }
    catch (err) {
      if (err.code !== 'EXDEV' || m.state !== 'switching') throw err;
      fs.rmSync(nextDir, {recursive:true});
    }
  }
  fs.renameSync(backup, nextDir);
  restoreFiles(dir, m);
  restart();
  await loginReady();
  m.state = 'rolled-back';
  jsonFile(path.join(dir, 'receipt.json'), m);
  if (fs.existsSync(removed)) fs.rmSync(removed, {recursive:true});
}

async function activate(dir, m) {
  frontendProcess();
  if (m.state !== 'prepared' || buildId(nextDir) !== m.oldBuild || buildId(path.join(dir,'candidate')) !== m.proof.build) throw Error('The active or staged build changed');
  for (const chunk of m.proof.chunks) {
    if (!chunk.path.startsWith('/_next/static/') || chunk.path.includes('..') ||
        fileHash(path.join(dir, 'candidate', chunk.path.slice('/_next/'.length))) !== chunk.sha256) {
      throw Error('The staged client file differs from the verified build');
    }
  }
  matchFiles(m, 'old');
  const oldMarkers = chunkProof(nextDir).markers;
  const missing = oldMarkers.filter(tag => !m.proof.markers.includes(tag));
  if (missing.length) throw Error('Candidate is missing existing management UI references: ' + missing.join(', '));
  for (const [file, v] of Object.entries(m.files)) {
    if (fileHash(path.join(dir,'new-files',file)) !== v.new) throw Error('Staged digest mismatch: ' + file);
    if (v.old !== null && v.old !== v.new) installFile(path.join(front,file), path.join(dir,'old-files',file));
  }
  // Existing browser tabs may still request content-addressed assets from the previous build.
  const staticDirs = [path.join(nextDir,'static')+'/.', path.join(dir,'candidate/static')];
  try { execFileSync('cp',['-aln',...staticDirs], {stdio:'pipe'}); }
  catch { execFileSync('cp',['-an',...staticDirs]); }
  m.state = 'switching';
  jsonFile(path.join(dir,'receipt.json'), m);
  try {
    savePreviousBuild(nextDir, path.join(dir,'old-next'), m.oldBuild);
    fs.renameSync(path.join(dir,'candidate'), nextDir);
    for (const [file,v] of Object.entries(m.files)) if (v.old !== v.new) installFile(path.join(dir,'new-files',file), path.join(front,file));
    matchFiles(m, 'new');
    restart();
    await serveProof('http://127.0.0.1:4200', m.proof, 85);
    await loginReady();
    m.state = 'active';
    jsonFile(path.join(dir,'receipt.json'), m);
    jsonFile(path.join(releases,'latest.json'), {id:path.basename(dir)});
  } catch (err) {
    if (!fs.existsSync(path.join(dir,'old-next'))) {
      m.state = 'prepared';
      jsonFile(path.join(dir,'receipt.json'), m);
      throw err;
    }
    await restore(dir, m);
    throw Error('Previous frontend restored. ' + err.message);
  }
}

function cutoverLock() {
  const lockPath = path.join(releases,'cutover.lock');
  const fd = fs.openSync(lockPath,'a',0o600);
  const probe = spawnSync('flock',['-n','3'], {stdio:['ignore','ignore','ignore',fd]});
  if (probe.status === 0) return () => fs.closeSync(fd);
  fs.closeSync(fd);
  if (probe.error?.code !== 'ENOENT') throw Error('Another frontend update is switching');
  const fallback = lockPath + '.d';
  fs.mkdirSync(fallback);
  return () => fs.rmdirSync(fallback);
}

async function main(action, arg) {
  if (action === 'candidate') return checkCandidate(4399);
  if (action === 'inspect') return inspect(JSON.parse(fs.readFileSync(0,'utf8')));
  if (action === 'storage') return storage();
  const current = path.join(releases,'latest.json');
  if (action === 'latest') return fs.existsSync(current) ? read(current) : {};
  if (!/^[a-f0-9]{24}$/.test(arg)) throw Error('Invalid release ID');
  const dir = path.join(releases, arg);
  const receipt = path.join(dir, 'receipt.json');
  if (action === 'status') return read(receipt);
  const releaseLock = cutoverLock();
  try {
    const m = read(receipt);
    if (action === 'activate') await activate(dir,m);
    else if (action === 'rollback') {
      if (m.state === 'rolled-back') return {state:m.state};
      if (m.state === 'active') {
        if (buildId(nextDir) !== m.proof.build) throw Error('A different frontend build is active');
        matchFiles(m,'new');
      } else if (m.state === 'switching') {
        const currentId = fs.existsSync(path.join(nextDir,'BUILD_ID')) ? buildId(nextDir) : null;
        if (currentId === m.oldBuild && !fs.existsSync(path.join(dir,'old-next'))) {
          matchFiles(m,'old');
          m.state = 'rolled-back'; jsonFile(receipt,m);
          return {state:m.state};
        }
        if (currentId && currentId !== m.proof.build && currentId !== m.oldBuild) throw Error('A different frontend build is active');
      } else throw Error('No activation to restore');
      await restore(dir,m);
    } else throw Error('Unknown operation');
    return {state:m.state};
  } finally { releaseLock(); }
}
if (require.main === module) main(process.argv[2],process.argv[3]).then(value=>console.log(JSON.stringify(value))).catch(err=>{console.error(err.message);process.exitCode=1;});
module.exports = {fingerprint, chunkProof, serveProof, activate, restore, savePreviousBuild};
