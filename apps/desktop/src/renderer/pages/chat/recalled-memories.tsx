import { Button } from '@heroui/react/button';
import { useId, useRef, useState } from 'react';
import type { MemoryEntry } from '@hi-harness/client-sdk';
import type { RecalledMemorySummary } from '@hi-harness/contracts';
import { client } from '../../host/chat-client.js';
import { t } from '../../i18n/locale.js';
import { Icon, IconButton } from '../../ui/components.js';
import { LoadingLabel } from '../../ui/loading.js';
import { MemoryDetail, MemoryDialog } from '../memory/memory-page.js';
import {
  recalledMemoryAge,
  recalledMemorySourceLabel,
  recalledMemoryTriggerLabel,
} from './recalled-memories-format.js';
import { canInspectRecall, recallRevision, type RecalledDocument } from './recalled-document.js';
import './recalled-memories.css';

function RecalledVersion({ item, entry }: { item: RecalledDocument; entry?: MemoryEntry }) {
  const status = entry && recallRevision(item, entry);
  return (
    <div className="recalled-version">
      <p className="memory-detail-meta">
        {item.documentRevision !== undefined &&
        Number.isSafeInteger(item.documentRevision) &&
        item.documentRevision > 0
          ? t('recalledVersion.atReply', { revision: item.documentRevision })
          : t('recalledVersion.excerpt')}
      </p>
      {item.title && item.title !== entry?.title && <strong>{item.title}</strong>}
      <blockquote>{item.excerpt}</blockquote>
      {entry && (
        <>
          <p className="memory-detail-note" role="status">
            {status === 'same'
              ? t('recalledVersion.same')
              : status === 'revised'
                ? t('recalledVersion.revised')
                : t('recalledVersion.legacy')}
          </p>
          <strong className="recalled-current">
            {t('recalledVersion.current', { revision: entry.revision })}
          </strong>
        </>
      )}
    </div>
  );
}

export function RecalledMemories({
  memories,
  replyCreatedAt,
}: {
  memories: readonly RecalledMemorySummary[];
  replyCreatedAt: string;
}) {
  const [open, setOpen] = useState(false);
  const [selection, setSelection] = useState<{
    item: RecalledDocument;
    trigger: HTMLButtonElement;
  }>();
  const [detail, setDetail] = useState<MemoryEntry>();
  const [detailError, setDetailError] = useState('');
  const opening = useRef(0);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const listId = useId();

  if (!memories.length) return null;

  function closeDetail() {
    ++opening.current;
    setSelection(undefined);
    setDetail(undefined);
    setDetailError('');
  }

  function openMemory(item: RecalledMemorySummary, trigger: HTMLButtonElement) {
    if (!canInspectRecall(item)) return;
    setSelection({ item, trigger });
    void loadDetail(item);
  }

  async function loadDetail(item: RecalledDocument) {
    const request = ++opening.current;
    setDetail(undefined);
    setDetailError('');
    try {
      const full = await client.memoryEntry(item.memoryId);
      if (request !== opening.current) return;
      if (recallRevision(item, full) === 'unavailable') throw new Error();
      setDetail(full);
    } catch {
      if (request === opening.current) setDetailError(t('recalledVersion.unavailable'));
    }
  }

  return (
    <div className="recalled-memories">
      <button
        type="button"
        className="recalled-memories-toggle"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((current) => !current)}
      >
        <Icon name="memory" />
        <span>{recalledMemoryTriggerLabel(memories.length)}</span>
        <span className="recalled-memories-chevron" aria-hidden="true">
          <Icon name="chevron" />
        </span>
      </button>
      {open && (
        <ul
          id={listId}
          className="recalled-memories-list"
          aria-label={t('desktop.chat.recalledMemories.listLabel')}
        >
          {memories.map((item, index) => {
            const source = recalledMemorySourceLabel(item.source);
            const age = recalledMemoryAge(item.occurredAt, replyCreatedAt);
            const heading = item.title || item.excerpt;
            const body = (
              <>
                <span className="recalled-memory-heading">
                  {item.title && <span className="recalled-memory-title">{item.title}</span>}
                  <span className="recalled-memory-meta">
                    <span className="recalled-memory-source">{source}</span>
                    {age && (
                      <>
                        <span aria-hidden="true">·</span>
                        <time dateTime={item.occurredAt} data-ui-tooltip={item.occurredAt}>
                          {age}
                        </time>
                      </>
                    )}
                  </span>
                </span>
                <span className="recalled-memory-excerpt">{item.excerpt}</span>
              </>
            );
            return (
              <li
                key={item.memoryId ?? item.path ?? `${item.source}:${index}`}
                className="recalled-memory-item"
              >
                {canInspectRecall(item) ? (
                  <button
                    type="button"
                    className="recalled-memory-card recalled-memory-button"
                    aria-label={t('desktop.chat.recalledMemories.open', { title: heading })}
                    onClick={(event) => void openMemory(item, event.currentTarget)}
                  >
                    {body}
                    <span className="recalled-memory-detail-chevron" aria-hidden="true">
                      <Icon name="chevron" />
                    </span>
                  </button>
                ) : (
                  <div className="recalled-memory-card">{body}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {selection && (
        <MemoryDialog
          className="memory-dialog memory-entry-dialog"
          label={detail?.title ?? selection.item.title ?? selection.item.excerpt}
          trigger={selection.trigger}
          onClose={closeDetail}
        >
          {detail ? (
            <MemoryDetail
              entry={detail}
              recallContext={<RecalledVersion item={selection.item} entry={detail} />}
              onClose={closeDetail}
              onChanged={(updated, action) => {
                if (action === 'deleted') closeDetail();
                else if (recallRevision(selection.item, updated) === 'unavailable') {
                  setDetail(undefined);
                  setDetailError(t('recalledVersion.unavailable'));
                } else setDetail(updated);
              }}
            />
          ) : (
            <section>
              <header className="memory-detail-head">
                <h2 ref={detailHeading} tabIndex={-1}>
                  {selection.item.title ?? selection.item.excerpt}
                </h2>
                <IconButton icon="close" label={t('desktop.memory.close')} onClick={closeDetail} />
              </header>
              <div className="memory-dialog-body">
                <RecalledVersion item={selection.item} />
                {detailError ? (
                  <>
                    <p role="alert">{detailError}</p>
                    <Button
                      size="sm"
                      variant="secondary"
                      onPress={() => {
                        detailHeading.current?.focus({ preventScroll: true });
                        void loadDetail(selection.item);
                      }}
                    >
                      {t('desktop.chat.recalledMemories.retry')}
                    </Button>
                  </>
                ) : (
                  <LoadingLabel>{t('desktop.memory.loading')}</LoadingLabel>
                )}
              </div>
            </section>
          )}
        </MemoryDialog>
      )}
    </div>
  );
}
