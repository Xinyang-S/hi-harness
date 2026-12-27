import { useEffect, useRef, useState } from 'react';
import type { SessionReferenceItem, WorkMemoryView } from '@hi-harness/contracts';
import { Button } from '@heroui/react/button';
import { client } from '../../host/chat-client.js';
import { desktopIdentity } from '../../host/account-client.js';
import { t } from '../../i18n/locale.js';
import { UiSelect } from '../../ui/ui-select.js';
import { UiSearchField } from '../../ui/ui-search-field.js';
import { referenceDisplayTitle } from '../chat/messages/message-references.js';

export function WorkMemoryPicker({
  view,
  busy,
  owner,
  onReview,
}: {
  view: WorkMemoryView;
  busy: boolean;
  owner: ReturnType<typeof desktopIdentity>;
  onReview(sourceId: string, threadId: string): void;
}) {
  const [source, setSource] = useState('');
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState<readonly SessionReferenceItem[]>();
  const [cursor, setCursor] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState(false);
  const generation = useRef(0);
  useEffect(
    () => () => {
      generation.current++;
    },
    [],
  );
  const reset = () => {
    setRows(undefined);
    setCursor(undefined);
    setFailure(false);
  };
  async function load(next?: string) {
    if (!source || owner !== desktopIdentity()) return;
    const request = ++generation.current;
    const current = () => generation.current === request && desktopIdentity() === owner;
    setLoading(true);
    reset();
    try {
      const result = await client.referenceSessions({
        sourceId: source,
        query: query.trim(),
        ...(next ? { cursor: next } : {}),
      });
      if (!current()) return;
      setRows(result.items);
      if (result.nextCursor !== next) setCursor(result.nextCursor);
    } catch {
      if (current()) setFailure(true);
    } finally {
      if (current()) setLoading(false);
    }
  }
  const disabled = busy || loading;
  return (
    <section>
      <UiSelect
        label={t('desktop.workMemory.profile')}
        value={source}
        options={view.sources.map((id) => ({ value: id, label: id }))}
        disabled={disabled}
        onChange={(value) => {
          reset();
          setSource(value);
        }}
      />
      <div className="work-sync-actions">
        <UiSearchField
          value={query}
          maxLength={200}
          ariaLabel={t('desktop.workMemory.search')}
          placeholder={t('desktop.workMemory.search')}
          isDisabled={disabled}
          onChange={(value) => {
            reset();
            setQuery(value);
          }}
        />
        <Button
          type="button"
          size="sm"
          isDisabled={!source || disabled}
          onPress={() => void load()}
        >
          {t('desktop.workMemory.browse')}
        </Button>
      </div>
      {failure && <p role="alert">{t('desktop.workMemory.error')}</p>}
      {loading && <p role="status">{t('desktop.workMemory.loading')}</p>}
      {rows && !rows.length && <p>{t('desktop.workMemory.none')}</p>}
      {rows?.map((row) => {
        const enabled = view.rules.some(
          (rule) => rule.sourceId === source && rule.threadId === row.id,
        );
        return (
          <div key={row.id} className="work-sync-row">
            <span>
              {referenceDisplayTitle(row.title)}
              <small>{[row.project?.name, row.id].filter(Boolean).join(' · ')}</small>
            </span>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              isDisabled={disabled || enabled}
              onPress={() => onReview(source, row.id)}
            >
              {t(enabled ? 'desktop.workMemory.tracked' : 'desktop.workMemory.review')}
            </Button>
          </div>
        );
      })}
      {cursor && (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          isDisabled={disabled}
          onPress={() => void load(cursor)}
        >
          {t('desktop.workMemory.next')}
        </Button>
      )}
    </section>
  );
}
