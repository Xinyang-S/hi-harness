import { useContext, useEffect, useRef, useState } from 'react';
import { Checkbox } from '@heroui/react/checkbox';
import type { SkillSummary } from '@hi-harness/client-sdk';
import { desktopIdentity } from '../../../host/account-client.js';
import { client } from '../../../host/chat-client.js';
import { t } from '../../../i18n/locale.js';
import { Drawer } from '../../../ui/components.js';
import { OverlayClosingContext } from '../../../ui/overlay-presence.js';
import { FeedbackToast } from '../../../ui/result-toast.js';
import { UiSearchField } from '../../../ui/ui-search-field.js';
import { skillDescription } from '../../skills/skill-description.js';
import { availableSkills, filterSkills, selectionIsCurrent, skillRequest } from './skill-choice.js';
import './skill-picker.css';

const pageSize = 30;
function sourceLabel(source: string) {
  if (source === 'builtin') return t('settings.skills.builtIn');
  if (source === 'workspace') return t('settings.skills.mine');
  return source;
}

export function SkillPicker({
  onClose,
  onInsert,
  disabled,
}: {
  onClose: () => void;
  onInsert: (text: string) => void;
  disabled: boolean;
}) {
  const [identity] = useState(desktopIdentity);
  const [items, setItems] = useState<SkillSummary[]>();
  const [selection, setSelection] = useState<SkillSummary[]>([]);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(pageSize);
  const [request, setRequest] = useState<{ verify?: SkillSummary[] } | undefined>({});
  const checking = !!request?.verify;
  const [error, setError] = useState<'changed' | 'failed'>();
  const closing = useContext(OverlayClosingContext);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const insert = useRef(onInsert);
  insert.current = onInsert;
  useEffect(() => {
    const frame = requestAnimationFrame(() => search.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);
  useEffect(() => {
    if (!request || closing) return;
    if (disabled || desktopIdentity() !== identity) {
      setRequest(undefined);
      return;
    }
    let active = true;
    setError(undefined);
    client.skills().then(
      ({ items }) => {
        if (!active || desktopIdentity() !== identity) return;
        const available = availableSkills(items);
        setItems(available);
        setRequest(undefined);
        if (!request.verify) return;
        if (selectionIsCurrent(request.verify, available)) {
          insert.current(skillRequest(request.verify));
        } else {
          setSelection([]);
          setError('changed');
        }
      },
      () => {
        if (!active || desktopIdentity() !== identity) return;
        setRequest(undefined);
        setError('failed');
      },
    );
    return () => {
      active = false;
    };
  }, [request, closing, disabled, identity]);
  const filtered = filterSkills(items ?? [], query);
  const chosen = new Set(selection.map((item) => item.name));
  return (
    <Drawer title={t('desktop.skillPicker.title')} className="reference-library" onClose={onClose}>
      <UiSearchField
        className="reference-library-search"
        ref={search}
        ariaLabel={t('settings.skills.searchSkills')}
        placeholder={t('desktop.skillPicker.search')}
        value={query}
        isDisabled={checking}
        onChange={(next) => {
          setQuery(next);
          setLimit(pageSize);
          list.current?.scrollTo(0, 0);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
            event.preventDefault();
            event.stopPropagation();
            onClose();
          }
        }}
      />
      <div
        className="reference-library-list"
        ref={list}
        role="group"
        aria-label={t('desktop.skillPicker.enabled')}
        aria-busy={checking || (!items && !error)}
      >
        {!items && !error && <p role="status">{t('settings.skills.loading')}</p>}
        {items && !filtered.length && (
          <p role="status">
            {items.length ? t('desktop.skillPicker.noMatches') : t('desktop.skillPicker.empty')}
          </p>
        )}
        {filtered.slice(0, limit).map((item) => {
          const label = item.displayName || item.name;
          return (
            <Checkbox
              key={item.name}
              aria-label={[label, label !== item.name && item.name, sourceLabel(item.source)]
                .filter(Boolean)
                .join(' · ')}
              isSelected={chosen.has(item.name)}
              isDisabled={disabled || checking}
              onChange={(selected) => {
                setSelection((previous) =>
                  selected
                    ? [...previous, item]
                    : previous.filter((other) => other.name !== item.name),
                );
              }}
            >
              <Checkbox.Content className="reference-library-row">
                <Checkbox.Control>
                  <Checkbox.Indicator />
                </Checkbox.Control>
                <span className="skill-picker-description">
                  <strong>{label}</strong>
                  <small>
                    {sourceLabel(item.source)}
                    {label !== item.name && ' · ' + item.name}
                  </small>
                  <span>{skillDescription(item)}</span>
                </span>
              </Checkbox.Content>
            </Checkbox>
          );
        })}
        {limit < filtered.length && (
          <button
            type="button"
            className="reference-library-more"
            onClick={() => setLimit(limit + pageSize)}
          >
            {t('desktop.referenceLibrary.expand')}
          </button>
        )}
      </div>
      {error === 'failed' && (
        <FeedbackToast
          tone="danger"
          timeout={0}
          action={{
            children: t('settings.connections.retry'),
            onPress: () => {
              setSelection([]);
              setRequest({});
            },
          }}
        >
          {t('desktop.skillPicker.failed')}
        </FeedbackToast>
      )}
      {error === 'changed' && (
        <FeedbackToast tone="danger">{t('desktop.skillPicker.changed')}</FeedbackToast>
      )}
      {disabled && (
        <FeedbackToast tone="danger" timeout={0}>
          {t('desktop.skillPicker.draftChanged')}
        </FeedbackToast>
      )}
      <footer className="reference-library-footer">
        <span className="skill-picker-preview" aria-live="polite">
          {selection.length ? skillRequest(selection) : t('desktop.skillPicker.hint')}
        </span>
        <button
          className="pill"
          type="button"
          disabled={disabled || checking || !selection.length}
          onClick={() => {
            setRequest({ verify: selection });
          }}
        >
          {checking ? t('settings.skills.loading') : t('desktop.skillPicker.insert')}
        </button>
      </footer>
    </Drawer>
  );
}
