import { Button } from '@heroui/react/button';
import type { createChatClient } from '@hi-harness/client-sdk';
import type { SidechatSummary } from '@hi-harness/contracts';
import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { desktopIdentity } from '../../host/account-client.js';
import { desktopLanguage, t } from '../../i18n/locale.js';
import { Drawer } from '../../ui/components.js';
import { UiSearchField } from '../../ui/ui-search-field.js';
import { sidechatDisplayTitle } from './chat-timeline.js';
import { compareEdits, readEdits, runLimit, type Edit, type History } from './edit-overlap.js';
import './compare-chat-edits.css';

type Client = ReturnType<typeof createChatClient>;
interface Props {
  client: Client;
  base: string;
  sessions: readonly SidechatSummary[];
  close(): void;
  visit(id: string): void;
}

function stamp(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? date.toLocaleString(desktopLanguage(), { dateStyle: 'short', timeStyle: 'short' })
    : '—';
}

function Source({
  session,
  history,
  visit,
}: {
  session: SidechatSummary;
  history: History;
  visit(): void;
}) {
  return (
    <section className="edit-review-source">
      <strong>{sidechatDisplayTitle(session.title)}</strong>
      <span>
        {session.profileId} · {session.conversationId.slice(0, 8)}
      </span>
      <span>
        {t('desktop.editReview.coverage', { runs: history.runs, count: history.edits.length })}
      </span>
      {!!history.excluded && (
        <span>{t('desktop.editReview.excluded', { count: history.excluded })}</span>
      )}
      {!!history.unavailable && (
        <span>{t('desktop.editReview.missing', { count: history.unavailable })}</span>
      )}
      {history.limited && <span>{t('desktop.editReview.limited')}</span>}
      {!history.runs && !history.unavailable && <span>{t('desktop.editReview.noRuns')}</span>}
      <Button size="sm" variant="secondary" onPress={visit}>
        {t('desktop.editReview.open')}
      </Button>
    </section>
  );
}

function Paths({ items }: { items: Edit[] }) {
  return (
    <div>
      {items.length
        ? items.map((item) => (
            <div key={item.path}>
              <bdi>{item.path}</bdi>
              <small>
                {t('desktop.editReview.calls', { count: item.count, date: stamp(item.at) })}
              </small>
            </div>
          ))
        : '—'}
    </div>
  );
}

export function CompareChatEdits({ base, client, sessions, visit, close }: Props) {
  const [query, setQuery] = useState('');
  const [peer, setPeer] = useState('');
  const [byName, setByName] = useState(false);
  const [scope, setScope] = useState<'all' | 'both' | 'left' | 'right'>('all');
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [data, setData] = useState<[History, History]>();
  const [identity] = useState(desktopIdentity);
  const generation = useRef(0);
  const heading = useRef<HTMLParagraphElement>(null);
  const available = sessions.filter((s) => !s.archived && s.runtimeKind === 'codex');
  const first = available.find((s) => s.conversationId === base);
  const other = available.find((s) => s.conversationId === peer);
  const peers = available.filter((s) => s.conversationId !== base);
  const needle = query.trim().toLowerCase();
  const groups = data ? compareEdits(data[0], data[1], byName) : [];
  const common = groups.filter((g) => g.left.length && g.right.length).length;
  const filtered = groups.filter((g) => {
    if (scope === 'both' && (!g.left.length || !g.right.length)) return false;
    if (scope === 'left' && g.right.length) return false;
    if (scope === 'right' && g.left.length) return false;
    return [...g.left, ...g.right].some((edit) => edit.path.toLowerCase().includes(needle));
  });
  useLayoutEffect(
    () => () => {
      generation.current++;
    },
    [],
  );
  useLayoutEffect(() => {
    if (!first || ((data || loading) && !other) || identity !== desktopIdentity()) close();
  });
  useLayoutEffect(() => {
    if (data || failed) heading.current?.focus();
  }, [data, failed]);
  function dismiss() {
    generation.current++;
    close();
  }
  function go(id: string) {
    if (identity !== desktopIdentity()) return;
    dismiss();
    visit(id);
  }
  async function load() {
    if (!first || !other || loading || identity !== desktopIdentity()) return;
    const next = ++generation.current;
    const current = () => generation.current === next && identity === desktopIdentity();
    setFailed(false);
    setLoading(true);
    setData(undefined);
    try {
      const pair = await Promise.all([
        readEdits(client, base, current),
        readEdits(client, peer, current),
      ]);
      if (current()) {
        setQuery('');
        setScope('all');
        setData(pair);
      }
    } catch {
      if (current()) {
        generation.current++;
        setLoading(false);
        setFailed(true);
      }
    } finally {
      if (current()) setLoading(false);
    }
  }
  if (!first || identity !== desktopIdentity()) return null;
  const choices = peers.filter((s) =>
    [sidechatDisplayTitle(s.title), s.profileId, s.conversationId].some((label) =>
      label.toLowerCase().includes(needle),
    ),
  );
  return createPortal(
    <Drawer
      title={t('desktop.editReview.title')}
      placement="center"
      className="edit-review"
      onClose={dismiss}
    >
      <div className="edit-review-body">
        <p>{t('desktop.editReview.help', { max: runLimit })}</p>
        {loading ? (
          <p role="status">{t('desktop.editReview.loading')}</p>
        ) : data && other ? (
          <>
            <div className="edit-review-pair">
              <Source session={first} history={data[0]} visit={() => go(base)} />
              <Source session={other} history={data[1]} visit={() => go(peer)} />
            </div>
            <div className="edit-review-controls">
              <label>
                {t('desktop.editReview.match')}
                <select
                  value={byName ? 'name' : 'path'}
                  onChange={(e) => setByName(e.target.value === 'name')}
                >
                  <option value="path">{t('desktop.editReview.exact')}</option>
                  <option value="name">{t('desktop.editReview.name')}</option>
                </select>
              </label>
              <label>
                {t('desktop.editReview.show')}
                <select value={scope} onChange={(e) => setScope(e.target.value as typeof scope)}>
                  {(['all', 'both', 'left', 'right'] as const).map((key) => (
                    <option key={key} value={key}>
                      {t(`desktop.editReview.${key}`)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <UiSearchField
              ariaLabel={t('desktop.editReview.pathSearch')}
              placeholder={t('desktop.editReview.pathSearch')}
              value={query}
              onChange={setQuery}
            />
            <p>{t(byName ? 'desktop.editReview.namesHint' : 'desktop.editReview.pathsHint')}</p>
            <p tabIndex={-1} ref={heading} role="status">
              {t('desktop.editReview.summary', {
                common,
                total: groups.length,
                visible: filtered.length,
              })}
            </p>
            {filtered.length ? (
              <ul className="edit-review-files">
                {filtered.map((group) => (
                  <li key={group.key}>
                    <strong>
                      {t(
                        group.left.length && group.right.length
                          ? 'desktop.editReview.both'
                          : group.left.length
                            ? 'desktop.editReview.left'
                            : 'desktop.editReview.right',
                      )}
                    </strong>
                    <div className="edit-review-pair">
                      <Paths items={group.left} />
                      <Paths items={group.right} />
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p>
                {t(groups.length ? 'desktop.editReview.noMatch' : 'desktop.editReview.noEdits')}
              </p>
            )}
          </>
        ) : (
          <>
            <strong>{sidechatDisplayTitle(first.title)}</strong>
            <p>{t('desktop.editReview.choose')}</p>
            {failed && (
              <p role="alert" ref={heading} tabIndex={-1}>
                {t('desktop.editReview.unavailable')}
              </p>
            )}
            <UiSearchField
              ariaLabel={t('desktop.editReview.search')}
              placeholder={t('desktop.editReview.search')}
              value={query}
              onChange={(value) => {
                setQuery(value);
                setPeer('');
              }}
            />
            {!peers.length ? (
              <p>{t('desktop.editReview.noPeer')}</p>
            ) : !choices.length ? (
              <p>{t('desktop.editReview.noMatch')}</p>
            ) : (
              <ul className="edit-review-choices">
                {choices.map((session) => (
                  <li key={session.conversationId}>
                    <label>
                      <input
                        type="radio"
                        name="comparison"
                        checked={peer === session.conversationId}
                        onChange={() => setPeer(session.conversationId)}
                      />
                      <span>
                        {sidechatDisplayTitle(session.title)}
                        <small>
                          {session.profileId} · {session.conversationId.slice(0, 8)} ·{' '}
                          {stamp(session.createdAt)}
                        </small>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
      <div className="edit-review-actions">
        {data && (
          <Button
            size="sm"
            variant="secondary"
            onPress={() => {
              setQuery('');
              setData(undefined);
              setByName(false);
            }}
          >
            {t('desktop.editReview.change')}
          </Button>
        )}
        <Button size="sm" isDisabled={loading || !other} onPress={() => void load()}>
          {t(data ? 'desktop.editReview.refresh' : 'desktop.editReview.compare')}
        </Button>
        <Button size="sm" variant="secondary" onPress={dismiss}>
          {t('desktop.chat.close')}
        </Button>
      </div>
    </Drawer>,
    document.body,
  );
}
