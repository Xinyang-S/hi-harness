import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyArea,
  checkSize,
  exportImage,
  imageSize,
  paintImage,
  selection,
  visibleArea,
} from './image-edits.js';

const size = { width: 800, height: 600 };

test('selection covers partial pixels in either direction and stays inside the picture', () => {
  const a = { x: 12.2, y: 80.9 },
    b = { x: 802, y: -1 };
  const box = { x: 12, y: 0, width: 788, height: 81 };
  assert.deepEqual(selection(size, a, b), box);
  assert.deepEqual(selection(size, b, a), box);
  assert.equal(selection(size, a, a), undefined);
  assert.equal(selection(size, a, { ...a, x: 14 }), undefined);
  const view = visibleArea(size, []);
  for (const invalid of [
    { ...box, width: 789 },
    { ...box, x: -1 },
    { ...box, y: 0.5 },
    { ...box, width: 0 },
  ])
    assert.throws(() => applyArea(view, invalid, 'mask'));
});

test('successive crops retain masks in original coordinates and undo restores the previous view', () => {
  const view = visibleArea(size, []);
  const mask = applyArea(view, { x: 100, y: 90, width: 120, height: 80 }, 'mask');
  const first = applyArea(view, { x: 80, y: 40, width: 320, height: 240 }, 'crop');
  const second = applyArea(first.area, { x: 60, y: 30, width: 200, height: 140 }, 'crop');
  const after = applyArea(second.area, { x: 100, y: 35, width: 25, height: 25 }, 'mask');
  const edits = [mask, first, second, after];
  const calls: unknown[] = [];
  const ctx = {
    fillStyle: '',
    fillRect(...args: number[]) {
      calls.push([this.fillStyle, ...args]);
    },
    drawImage(...args: unknown[]) {
      calls.push(args.slice(1));
    },
  };
  const canvas = { getContext: () => ctx } as unknown as HTMLCanvasElement;
  paintImage(canvas, size as ImageBitmap, edits);
  assert.equal(canvas.width, 200);
  assert.equal(canvas.height, 140);
  assert.deepEqual(calls, [
    ['#fff', 0, 0, 200, 140],
    [140, 70, 200, 140, 0, 0, 200, 140],
    ['#000', -40, 20, 120, 80],
    ['#000', 100, 35, 25, 25],
  ]);
  assert.deepEqual(visibleArea(size, edits.slice(0, -2)), first.area);
  assert.deepEqual(visibleArea(size, [mask]), view);
});

test('read bounded PNG and JPEG dimensions before decoding', () => {
  const png = new DataView(new ArrayBuffer(24));
  for (const [i, value] of [0x89504e47, 0x0d0a1a0a, 13, 0x49484452, 800, 600].entries())
    png.setUint32(i * 4, value);
  assert.deepEqual(imageSize(png), size);
  const jpeg = new DataView(
    Uint8Array.from([255, 216, 255, 225, 0, 4, 1, 1, 255, 194, 0, 8, 8, 2, 88, 3, 32, 1]).buffer,
  );
  assert.deepEqual(imageSize(jpeg), size);
  assert.throws(() => imageSize(new DataView(new ArrayBuffer(42))));
  assert.throws(() => imageSize(new DataView(jpeg.buffer, 0, 12)));
  assert.throws(() => checkSize({ width: 8193, height: 1 }));
  assert.throws(() => checkSize({ width: 4097, height: 4096 }));
  checkSize({ width: 4096, height: 4096 });
});

test('failed or mismatched encodes never fall back to the source file', async () => {
  for (const blob of [
    null,
    new Blob([], { type: 'image/png' }),
    new Blob(['wrong'], { type: 'image/jpeg' }),
  ]) {
    const canvas = { toBlob: (callback: BlobCallback) => callback(blob) } as HTMLCanvasElement;
    await assert.rejects(exportImage(canvas), /image_export/);
  }
});
