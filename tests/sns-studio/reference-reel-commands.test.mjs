import test from 'node:test';
import assert from 'node:assert/strict';
import {applyCommand, createDraft, resources} from '../../apps/frontend/public/reel-presets/reference-draw.mjs';

test('changing a question keeps its independent header and original background', () => {
  const cfg={account:'sakina97614', texts:{header:'質問はありますか？',question:'質問の見本'}};
  const draft=createDraft(cfg);
  applyCommand('質問を「休日は何してる？」に変更',draft,cfg);
  assert.equal(draft.texts.header, cfg.texts.header);
  assert.deepEqual(resources(cfg,draft), ['preview.mp4','question-clean.mp4']);
  assert.deepEqual(resources(cfg,draft,true), ['preview.mp4']);
  assert.throws(()=>applyCommand('見出しを「別の型」に変更',draft,cfg));
});
test('the inset, scene and headline can each be replaced independently', () => {
  const cfg={account:'amnano01',texts:{headline:'見出し'}};
  const draft=createDraft(cfg);
  draft.media.inset={};
  assert.deepEqual(resources(cfg,draft), ['scene.mp4','user-inset','headline.png']);
  delete draft.media.inset;draft.media.scene={};
  assert.deepEqual(resources(cfg,draft), ['user-scene','window.mp4','headline.png']);
  applyCommand('見出しを「」に変更',draft,cfg);
  assert.deepEqual(resources(cfg,draft), ['user-scene','window.mp4']);
  assert.equal(cfg.texts.headline,'見出し');
});
