const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { savePreviousBuild } = require('../../scripts/sns-studio/reel-frontend-release.cjs');

for (const valid of [true, false]) {
  test('lower-layer rollback copy ' + (valid ? 'retains the full build' : 'keeps live files on a mismatch'),
    { skip: process.platform !== 'linux' }, (t) => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reel-overlay-'));
      t.after(() => fs.rmSync(root, {recursive: true, force: true}));
      const current = path.join(root, '.next');
      const backup = path.join(root, 'old-next');
      fs.mkdirSync(current);
      fs.writeFileSync(path.join(current, 'BUILD_ID'), 'original');
      fs.writeFileSync(path.join(current, 'client.js'), 'old client');
      const rename = fs.renameSync;
      t.mock.method(fs, 'renameSync', (from, to) => {
        if (from === current && to === backup) throw Object.assign(new Error('cross-device rename'), {code: 'EXDEV'});
        return rename(from, to);
      });
      if (valid) {
        savePreviousBuild(current, backup, 'original');
        assert.equal(fs.readFileSync(path.join(backup, 'client.js'), 'utf8'), 'old client');
        assert.equal(fs.existsSync(current), false);
      } else {
        assert.throws(() => savePreviousBuild(current, backup, 'other'), /different build ID/);
        assert.equal(fs.readFileSync(path.join(current, 'client.js'), 'utf8'), 'old client');
        assert.equal(fs.existsSync(backup), false);
        assert.equal(fs.existsSync(backup + '-copying'), false);
      }
    });
}
