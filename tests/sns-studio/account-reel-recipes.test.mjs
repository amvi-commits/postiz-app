import test from 'node:test';
import assert from 'node:assert/strict';
import { recipes, initialDraft, restoreDraft, applyInstructions, makeCues } from '../../apps/frontend/public/reel-presets/recipes.mjs';

test('each reference opens its own layout and example post', () => {
  assert.equal(recipes.length,4);
  for (const property of ['id','layout','reel']) {
    assert.equal(new Set(recipes.map(recipe => recipe[property])).size,4);
  }
});
test('editing and restoring a question cannot introduce a card into a dialogue', () => {
  const question=recipes.find(r=>r.layout==='question');
  const dialogue=recipes.find(r=>r.layout==='dialogue');
  const original=initialDraft(question);
  const result=applyInstructions(question,original,'６秒、質問を「次は東京、大阪？」に変更');
  assert.equal(result.draft.text.question,'次は東京、大阪？');
  assert.equal(result.draft.seconds,6);
  assert.deepEqual(result.unknown,[]);
  assert.notEqual(original.text.question,result.draft.text.question);
  assert.deepEqual(Object.keys(restoreDraft(dialogue,result.draft).text),['lines']);
  const other=applyInstructions(dialogue,initialDraft(dialogue),'質問を「反映しない」に変更');
  assert.equal(other.unknown.length,1);
  assert.deepEqual(other.draft,initialDraft(dialogue));
});
test('timed dialogue keeps its timestamps when a line is replaced', () => {
  const recipe=recipes.find(r=>r.layout==='dialogue');
  const draft=initialDraft(recipe);draft.text.lines='[0] こんにちは\n[3] またね';
  const edit=applyInstructions(recipe,draft,'字幕２を「また明日」に変更、1秒から、8秒、音声なし、字幕大きめ');
  assert.deepEqual(edit.unknown,[]);
  assert.deepEqual(makeCues(edit.draft.text.lines,8),[{at:0,text:'こんにちは'},{at:3,text:'また明日'}]);
  assert.equal(edit.draft.audio,false);assert.equal(edit.draft.start,1);assert.equal(edit.draft.scale,1.22);
  assert.throws(()=>makeCues('[0] A\n[3] B',3));
  assert.throws(()=>makeCues('[0] A\nB',6));
  assert.throws(()=>makeCues('[3] A\n[2] B',6));
  assert.deepEqual(makeCues('A\nB',6),[{at:0,text:'A'},{at:3,text:'B'}]);
});
