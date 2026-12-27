export type Size = { width: number; height: number };
export type Area = Size & { x: number; y: number };
export type Edit = { kind: 'mask' | 'crop'; area: Area };

export const imageFileLimit = 20 * 1024 * 1024;
export function checkSize({ width, height }: Size) {
  if (!width || !height || width > 8192 || height > 8192 || width * height > 16_777_216)
    throw new Error('image_size');
}

// Bound the declared pixel count before asking the WebView to decode an image.
// Accept PNG and baseline, extended sequential or progressive JPEG.
export function imageSize(data: DataView): Size {
  if (
    data.getUint32(0) === 0x89504e47 &&
    data.getUint32(4) === 0x0d0a1a0a &&
    data.getUint32(12) === 0x49484452
  )
    return { width: data.getUint32(16), height: data.getUint32(20) };
  if (data.getUint16(0) === 0xffd8) {
    let i = 2;
    while (i + 4 <= data.byteLength && data.getUint8(i) === 0xff) {
      while (data.getUint8(i) === 0xff) i++;
      const marker = data.getUint8(i++);
      if (marker === 0xda || marker === 0xd9) break;
      const length = data.getUint16(i);
      if (length < 2 || i + length > data.byteLength) break;
      if ([0xc0, 0xc1, 0xc2].includes(marker) && length >= 8)
        return { width: data.getUint16(i + 5), height: data.getUint16(i + 3) };
      i += length;
    }
  }
  throw new Error('image_format');
}

// Round outwards so a partially selected pixel is covered, even at fit-to-window zoom.
export function selection(
  size: Size,
  from: { x: number; y: number },
  to: { x: number; y: number },
): Area | undefined {
  const x = Math.max(0, Math.floor(Math.min(from.x, to.x)));
  const y = Math.max(0, Math.floor(Math.min(from.y, to.y)));
  const width = Math.min(size.width, Math.ceil(Math.max(from.x, to.x))) - x;
  const height = Math.min(size.height, Math.ceil(Math.max(from.y, to.y))) - y;
  if (width > 0 && height > 0 && from.x !== to.x && from.y !== to.y) return { x, y, width, height };
}

// Edits use original pixel coordinates. Each new crop can only narrow the visible area.
export function visibleArea(size: Size, edits: Edit[]): Area {
  for (let i = edits.length - 1; i >= 0; i--) if (edits[i]!.kind === 'crop') return edits[i]!.area;
  return { x: 0, y: 0, width: size.width, height: size.height };
}
export function applyArea(view: Area, area: Area, kind: Edit['kind']): Edit {
  if (
    ![area.x, area.y, area.width, area.height].every(Number.isSafeInteger) ||
    area.x < 0 ||
    area.y < 0 ||
    area.width < 1 ||
    area.height < 1 ||
    area.x + area.width > view.width ||
    area.y + area.height > view.height
  )
    throw new Error('invalid_area');
  return { kind, area: { ...area, x: area.x + view.x, y: area.y + view.y } };
}

export function paintImage(canvas: HTMLCanvasElement, source: ImageBitmap, edits: Edit[]) {
  const view = visibleArea(source, edits);
  canvas.width = view.width;
  canvas.height = view.height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('image_unavailable');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, view.width, view.height);
  ctx.drawImage(source, view.x, view.y, view.width, view.height, 0, 0, view.width, view.height);
  ctx.fillStyle = '#000';
  for (const { kind, area } of edits)
    if (kind === 'mask') ctx.fillRect(area.x - view.x, area.y - view.y, area.width, area.height);
}

export async function exportImage(canvas: HTMLCanvasElement) {
  const bytes = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!bytes || !bytes.size || bytes.size > imageFileLimit || bytes.type !== 'image/png')
    throw new Error('image_export');
  return new File([bytes], 'edited-image.png', { type: 'image/png' });
}
