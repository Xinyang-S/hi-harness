import { useId, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { t } from '../../i18n/locale.js';
import { FeedbackToast } from '../../ui/result-toast.js';
import { IconButton } from '../../ui/components.js';
import {
  applyArea,
  checkSize,
  exportImage,
  imageFileLimit,
  imageSize,
  paintImage,
  selection,
  visibleArea,
  type Edit,
  type Area,
} from './image-edits.js';
import './image-editor.css';

type Props = { disabled: boolean; onClose: () => void; onAttach: (file: File) => void };
export function ImageEditor({ disabled, onClose, onAttach }: Props) {
  const title = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [image, setImage] = useState<ImageBitmap>();
  const [edits, setEdits] = useState<Edit[]>([]);
  const [area, setArea] = useState<Area>();
  const [busy, setBusy] = useState<'reading' | 'work'>();
  const [error, setError] = useState<'failed' | 'invalid'>();
  const start = useRef<{ x: number; y: number; pointer: number } | undefined>(undefined);
  const version = useRef(0);
  const latest = useRef({ disabled, onAttach });
  useLayoutEffect(() => {
    latest.current = { disabled, onAttach };
  });
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => {
      version.current++;
      node.close();
    };
  }, []);
  useLayoutEffect(() => () => image?.close(), [image]);
  useLayoutEffect(() => {
    if (!image || !canvas.current) return;
    try {
      paintImage(canvas.current, image, edits);
    } catch {
      setImage(undefined);
      setError('failed');
    }
  }, [image, edits]);
  const view = image ? visibleArea(image, edits) : undefined;
  async function read(file: File) {
    if (busy) return;
    const ticket = ++version.current;
    setBusy('reading');
    setError(undefined);
    setArea(undefined);
    setImage(undefined);
    setEdits([]);
    start.current = undefined;
    try {
      if (
        !file.size ||
        file.size > imageFileLimit ||
        !['image/png', 'image/jpeg'].includes(file.type)
      )
        throw new Error('invalid_image');
      checkSize(imageSize(new DataView(await file.arrayBuffer())));
      if (ticket !== version.current) return;
      const bitmap = await createImageBitmap(file);
      if (ticket !== version.current) {
        bitmap.close();
        return;
      }
      try {
        checkSize(bitmap);
      } catch (cause) {
        bitmap.close();
        throw cause;
      }
      setImage(bitmap);
    } catch {
      if (ticket === version.current) setError('invalid');
    } finally {
      if (ticket === version.current) setBusy(undefined);
    }
  }
  async function attach() {
    if (!canvas.current || busy || area || !edits.length || disabled) return;
    const ticket = ++version.current;
    setBusy('work');
    setError(undefined);
    try {
      const file = await exportImage(canvas.current);
      if (ticket === version.current && !latest.current.disabled) latest.current.onAttach(file);
    } catch {
      if (ticket === version.current) setError('failed');
    } finally {
      if (ticket === version.current) setBusy(undefined);
    }
  }
  function point(event: PointerEvent<HTMLCanvasElement>) {
    const node = event.currentTarget;
    const rect = node.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) * node.width) / rect.width,
      y: ((event.clientY - rect.top) * node.height) / rect.height,
      pointer: event.pointerId,
    };
  }
  function drag(event: PointerEvent<HTMLCanvasElement>) {
    if (!view || busy || !start.current || event.pointerId !== start.current.pointer) return;
    setArea(selection(view, start.current, point(event)));
  }
  function apply(kind: Edit['kind']) {
    if (!area || !view || busy) return;
    setEdits([...edits, applyArea(view, area, kind)]);
    setArea(undefined);
    setError(undefined);
    canvas.current?.focus();
  }
  return (
    <dialog
      className="image-editor"
      ref={dialog}
      aria-labelledby={title}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onPaste={(e) => {
        e.preventDefault();
        e.stopPropagation();
        const files = e.clipboardData.files;
        if (files.length === 1 && files[0]) void read(files[0]);
        else setError('invalid');
      }}
    >
      <header>
        <h2 id={title}>{t('desktop.imageEditor.title')}</h2>
        <IconButton icon="close" label={t('desktop.chat.close')} onClick={onClose} />
      </header>
      <input
        type="file"
        hidden
        ref={picker}
        accept="image/jpeg,image/png"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void read(file);
        }}
      />
      <div className="image-tools">
        <button type="button" disabled={!!busy} onClick={() => picker.current?.click()}>
          {t('desktop.imageEditor.choose')}
        </button>
        <small>{view ? view.width + ' × ' + view.height : t('desktop.imageEditor.intro')}</small>
      </div>
      {view && (
        <>
          <div className="image-workspace">
            <div className="image-page">
              <canvas
                ref={canvas}
                tabIndex={0}
                aria-label={t('desktop.imageEditor.image')}
                onPointerDown={(event) => {
                  if (busy || event.button !== 0 || !event.isPrimary) return;
                  event.currentTarget.setPointerCapture(event.pointerId);
                  event.currentTarget.focus({ preventScroll: true });
                  start.current = point(event);
                  setArea(undefined);
                }}
                onPointerMove={drag}
                onPointerUp={(event) => {
                  if (event.pointerId === start.current?.pointer) {
                    drag(event);
                    start.current = undefined;
                  }
                }}
                onLostPointerCapture={() => {
                  start.current = undefined;
                }}
                onKeyDown={(event) => {
                  if (!area || busy || !event.key.startsWith('Arrow')) return;
                  event.preventDefault();
                  event.stopPropagation();
                  const dx = Number(event.key === 'ArrowRight') - Number(event.key === 'ArrowLeft');
                  const dy = Number(event.key === 'ArrowDown') - Number(event.key === 'ArrowUp');
                  const { x, y, width, height } = area;
                  setArea(
                    event.shiftKey
                      ? {
                          x,
                          y,
                          width: Math.max(1, Math.min(view.width - x, width + dx)),
                          height: Math.max(1, Math.min(view.height - y, height + dy)),
                        }
                      : {
                          x: Math.max(0, Math.min(view.width - width, x + dx)),
                          y: Math.max(0, Math.min(view.height - height, y + dy)),
                          width,
                          height,
                        },
                  );
                }}
              />
              {area && (
                <span
                  className="image-area"
                  style={{
                    left: (100 * area.x) / view.width + '%',
                    top: (100 * area.y) / view.height + '%',
                    width: (100 * area.width) / view.width + '%',
                    height: (100 * area.height) / view.height + '%',
                  }}
                />
              )}
            </div>
          </div>
          <small>{t('desktop.imageEditor.instructions')}</small>
          <small className="image-coordinates" aria-live="polite">
            {t('desktop.imageEditor.position')} ·{' '}
            {area ? `${area.x}, ${area.y} · ${area.width} × ${area.height}` : '—'}
          </small>
          <div className="image-tools image-edit-actions">
            {!area ? (
              <button
                type="button"
                disabled={!!busy}
                onClick={() => {
                  setArea({
                    x: Math.floor(view.width / 4),
                    y: Math.floor(view.height / 4),
                    width: Math.ceil(view.width / 2),
                    height: Math.ceil(view.height / 2),
                  });
                  canvas.current?.focus();
                }}
              >
                {t('desktop.imageEditor.select')}
              </button>
            ) : (
              <button type="button" disabled={!!busy} onClick={() => setArea(undefined)}>
                {t('desktop.imageEditor.clear')}
              </button>
            )}
            <button type="button" disabled={!area || !!busy} onClick={() => apply('mask')}>
              {t('desktop.imageEditor.mask')}
            </button>
            <button
              type="button"
              disabled={
                !area || !!busy || (area.width === view.width && area.height === view.height)
              }
              onClick={() => apply('crop')}
            >
              {t('desktop.imageEditor.crop')}
            </button>
            <button
              type="button"
              disabled={!edits.length || !!busy}
              onClick={() => {
                setArea(undefined);
                setEdits(edits.slice(0, -1));
                setError(undefined);
              }}
            >
              {t('desktop.imageEditor.undo')}
            </button>
          </div>
        </>
      )}
      {error && <FeedbackToast tone="danger">{t(`desktop.imageEditor.${error}`)}</FeedbackToast>}
      {busy && <small role="status">{t(`desktop.imageEditor.${busy}`)}</small>}
      {view && (
        <footer>
          <small>{t('desktop.imageEditor.notice')}</small>
          <button
            type="button"
            disabled={disabled || !!busy || !edits.length || !!area}
            onClick={() => void attach()}
          >
            {t('desktop.imageEditor.add')}
          </button>
        </footer>
      )}
    </dialog>
  );
}
