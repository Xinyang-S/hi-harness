import assert from 'node:assert/strict';
import test from 'node:test';
import { playSpeechClip, type SpeechPosition } from './speech-playback.js';

class AudioStub extends EventTarget {
  currentTime = 0;
  duration = NaN;
  paused = true;
  playbackRate = 1;
  starts = 0;
  playNext = Promise.resolve();

  play() {
    this.starts++;
    this.paused = false;
    return this.playNext;
  }
  pause() {
    this.paused = true;
  }
}

function setup(audio = new AudioStub()) {
  const positions: SpeechPosition[] = [];
  const clip = playSpeechClip(audio as unknown as HTMLAudioElement, 1.25, (value) =>
    positions.push(value),
  );
  return { audio, clip, positions };
}

test('seek stays in a known part and does not restart a paused reading', async () => {
  const { audio, clip, positions } = setup();
  assert.equal(audio.playbackRate, 1.25);
  assert.deepEqual(positions.at(-1), { seconds: 0, duration: 0, paused: false });
  clip.seek(5);
  assert.equal(audio.currentTime, 0);
  audio.duration = 15;
  audio.dispatchEvent(new Event('loadedmetadata'));
  clip.toggle();
  clip.seek(4.25);
  clip.seek(NaN);
  assert.deepEqual(positions.at(-1), { seconds: 4.25, duration: 15, paused: true });
  assert.equal(audio.starts, 1);
  clip.seek(-3);
  assert.equal(audio.currentTime, 0);
  clip.seek(60);
  assert.equal(audio.currentTime, 15);
  clip.setRate(2);
  clip.setRate(7);
  assert.equal(audio.playbackRate, 2);
  clip.toggle();
  assert.equal(audio.starts, 2);
  audio.dispatchEvent(new Event('ended'));
  await clip.done;
  assert.equal(audio.paused, true);
});

test('an interrupted play rejection cannot end a newer resume', async () => {
  const audio = new AudioStub();
  let reject!: () => void;
  audio.playNext = new Promise<void>((_, fail) => {
    reject = fail;
  });
  const { clip, positions } = setup(audio);
  clip.toggle();
  audio.playNext = Promise.resolve();
  clip.toggle();
  reject();
  await Promise.resolve();
  assert.equal(audio.paused, false);
  audio.duration = 30;
  audio.currentTime = 5;
  audio.dispatchEvent(new Event('timeupdate'));
  assert.deepEqual(positions.at(-1), { seconds: 5, duration: 30, paused: false });
  clip.stop();
  await clip.done;
});

test('stopping a paused reading settles it and ignores late controls and media events', async () => {
  const { audio, clip, positions } = setup();
  audio.duration = 13;
  clip.toggle();
  const count = positions.length;
  clip.stop();
  clip.stop();
  await clip.done;
  clip.toggle();
  clip.seek(6);
  clip.setRate(2);
  audio.dispatchEvent(new Event('timeupdate'));
  audio.dispatchEvent(new Event('error'));
  assert.equal(positions.length, count);
  assert.equal(audio.paused, true);
  assert.equal(audio.currentTime, 0);
  assert.equal(audio.playbackRate, 1.25);
  assert.equal(audio.starts, 1);
});

test('decoder and resume errors terminate playback', async () => {
  const { clip, audio } = setup();
  audio.dispatchEvent(new Event('error'));
  await assert.rejects(clip.done, /audio_playback_failed/);
  assert.equal(audio.paused, true);

  const next = setup();
  next.clip.toggle();
  next.audio.playNext = Promise.reject(new Error('denied'));
  next.clip.toggle();
  await assert.rejects(next.clip.done, /audio_playback_failed/);
  assert.equal(next.audio.paused, true);
});
