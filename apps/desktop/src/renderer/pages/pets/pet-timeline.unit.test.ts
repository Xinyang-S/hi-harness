import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PetMotionChoices,
  petFrameAt,
  petActions,
  type PetDefinition,
  type PetMotion,
} from '@hi-harness/contracts';
import { petTimeline, stepAt } from './pet-timeline.js';

const idle: PetMotion = { frames: [0, 0, 2, 1], durationsMs: [100, 30, 400, 20] };
const working: PetMotion = {
  frames: [1, 3],
  durationsMs: [300, 100],
  atlas: 'work.png',
  selection: 2,
  variants: [
    { frames: [0], durationsMs: [100] },
    { atlas: 'alt.gif', frames: [1, 0], durationsMs: [70, 40] },
  ],
};
const definition: PetDefinition = {
  schemaVersion: 2,
  renderer: 'sprite-sheet',
  atlas: 'poses.png',
  columns: 4,
  rows: 1,
  frameWidth: 100,
  frameHeight: 100,
  posterFrame: 0,
  sheets: [
    { atlas: 'work.png', columns: 2, rows: 2 },
    { atlas: 'alt.gif', columns: 2, rows: 1 },
  ],
  clips: {
    idle,
    working,
    waiting: idle,
    failed: idle,
    review: idle,
    greet: idle,
    dragLeft: idle,
    dragRight: { ...working, selection: 'random' },
  },
};

test('the inspector preserves repeated cells and their exact transition times', () => {
  const line = petTimeline(definition, 'idle');
  assert.deepEqual(line.steps, [
    { frame: 0, start: 0, end: 100, duration: 100 },
    { frame: 0, start: 100, end: 130, duration: 30 },
    { frame: 2, start: 130, end: 530, duration: 400 },
    { frame: 1, start: 530, end: 550, duration: 20 },
  ]);
  assert.equal(line.total, 550);
  assert.equal(stepAt(line, -1), 0);
  assert.equal(stepAt(line, 99.9), 0);
  assert.equal(stepAt(line, 100), 1);
  assert.equal(stepAt(line, 130), 2);
  assert.equal(stepAt(line, 530), 3);
  assert.equal(stepAt(line, 550), 3);
  assert.equal(stepAt(line, 50000), 3);
});
test('fixed sequences agree with the pet player throughout one pass and never loop', () => {
  const choices = new PetMotionChoices();
  for (const action of petActions) {
    if (action === 'dragRight') continue;
    const line = petTimeline(definition, action);
    const clip = choices.choose(definition, action, 0);
    assert.equal(line.atlas, clip.atlas ?? definition.atlas);
    for (let ms = 0; ms < line.total; ms++) {
      assert.equal(line.steps[stepAt(line, ms)]!.frame, petFrameAt(clip, ms));
    }
    assert.equal(stepAt(line, line.total), line.steps.length - 1);
  }
});
test('a manual preview can choose every variant and uses the atlas defined by each sequence', () => {
  const fixed = petTimeline(definition, 'working');
  assert.equal(fixed.index, 2);
  assert.equal(fixed.atlas, 'alt.gif');
  assert.equal(petTimeline(definition, 'working', 0).atlas, 'work.png');
  const single = petTimeline(definition, 'working', 1);
  assert.equal(single.atlas, 'poses.png');
  assert.equal(single.selection, 2);
  assert.equal(single.count, 3);
  assert.equal(stepAt(single, single.total), 0);
  assert.deepEqual(petTimeline(definition, 'working', 9), fixed);
  assert.deepEqual(petTimeline(definition, 'working'), fixed);
});
test('random actions have a stable main preview without sampling or mutating the player', () => {
  const line = petTimeline(definition, 'dragRight');
  assert.equal(line.selection, 'random');
  assert.equal(line.index, 0);
  assert.equal(petTimeline(definition, 'dragRight', 2).atlas, 'alt.gif');
  assert.deepEqual(petTimeline(definition, 'dragRight'), line);
});
test('only a missing sleeping clip is labeled as the working fallback', () => {
  const line = petTimeline(definition, 'sleeping');
  assert.equal(line.usesWorking, true);
  assert.equal(line.index, 2);
  assert.equal(line.atlas, 'alt.gif');
  const sleeping = petTimeline(
    { ...definition, clips: { ...definition.clips, sleeping: idle } },
    'sleeping',
  );
  assert.equal(sleeping.usesWorking, false);
  assert.equal(sleeping.atlas, definition.atlas);
  assert.equal(petTimeline(definition, 'working').usesWorking, false);
});
