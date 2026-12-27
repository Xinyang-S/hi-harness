import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Checkbox } from '@heroui/react/checkbox';
import { TextArea } from '@heroui/react/textarea';
import type { ChatSnapshot, SidechatWorkspace } from '@hi-harness/contracts';
import { desktopIdentity } from '../../host/account-client.js';
import { Drawer, IconButton } from '../../ui/components.js';
import { t } from '../../i18n/locale.js';
import { runtimeLabel } from '../models/model-picker-rail.js';
import type { NavigationIntentGuard } from './conversation-search.js';
import { readySidechatSources, type ReadinessClient } from './sidechat-create.js';
import {
  branchResult,
  newBranches,
  sendBranch,
  type PanelClient,
  type Branch,
  type BranchResult,
  type Participant,
} from './parallel-chat.js';
import './parallel-chat.css';

function name(p: Participant) {
  const label = runtimeLabel(p.kind);
  return label.toLowerCase() === p.profileId.toLowerCase() ? label : label + ' · ' + p.profileId;
}

function Reply({
  branch,
  client,
  onOpen,
  onRetry,
}: {
  branch: Branch;
  client: PanelClient;
  onOpen(id: string): void;
  onRetry(): void;
}) {
  const [result, setResult] = useState<BranchResult>();
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const id = branch.conversationId;
    if (!id || branch.phase !== 'accepted') return;
    let closed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const identity = desktopIdentity();
    let remaining = 30;
    async function load() {
      if (closed || identity !== desktopIdentity()) return;
      try {
        const view = await client.get(id!, 20);
        if (closed || identity !== desktopIdentity()) return;
        const next = branchResult(branch, view);
        setResult(next);
        if ((next.status === 'working' || next.status === 'waiting') && --remaining > 0)
          timer = setTimeout(() => void load(), 4000);
      } catch {
        if (!closed) setResult({ status: 'offline' });
      }
    }
    void load();
    return () => {
      closed = true;
      clearTimeout(timer);
    };
  }, [client, branch, refresh]);

  return (
    <article>
      <header>
        <strong>{name(branch)}</strong>
        {branch.phase === 'accepted' && (
          <IconButton
            icon="refresh"
            label={t('desktop.parallel.refresh', { profile: name(branch) })}
            onClick={() => setRefresh((v) => v + 1)}
          />
        )}
      </header>
      <p role="status">{t(`desktop.parallel.${result?.status ?? branch.phase}`)}</p>
      {result?.preview && (
        <p className="parallel-answer" dir="auto">
          {result.preview}
        </p>
      )}
      <div className="parallel-actions">
        {branch.conversationId && (
          <button type="button" className="pill" onClick={() => onOpen(branch.conversationId!)}>
            {t('desktop.parallel.open')}
          </button>
        )}
        {branch.phase === 'unconfirmed' && (
          <button type="button" className="pill" onClick={onRetry}>
            {t('desktop.parallel.retry')}
          </button>
        )}
      </div>
    </article>
  );
}

export function ParallelChats({
  sources,
  client,
  visible,
  guard,
  onOpen,
}: {
  sources: SidechatWorkspace['sources'];
  client: PanelClient & ReadinessClient;
  visible: boolean;
  guard: NavigationIntentGuard;
  onOpen(chat: ChatSnapshot): void;
}) {
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<Participant[]>();
  const [selected, setSelected] = useState<string[]>([]);
  const [prompt, setPrompt] = useState('');
  const [group, setGroup] = useState<Branch[]>([]);
  const [error, setError] = useState<'lookup' | 'openError'>();
  const generation = useRef(0);
  const mounted = useRef(false);
  const sending = useRef(new Set<string>());
  const usable = sources.filter((p) => p.supportsAsk);
  const choices = options?.filter((p) => selected.includes(p.profileId)) ?? [];
  const identity = desktopIdentity();
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      generation.current++;
    };
  }, []);
  function close() {
    generation.current++;
    setOpen(false);
  }
  useEffect(() => {
    if (!visible) close();
  }, [visible]);

  async function discover() {
    const request = ++generation.current;
    setOptions(undefined);
    setSelected([]);
    setError(undefined);
    try {
      const ready = await readySidechatSources(client, usable);
      if (request === generation.current && desktopIdentity() === identity)
        setOptions(ready.sources);
    } catch {
      if (request === generation.current) setError('lookup');
    }
  }

  async function submit(branch: Branch) {
    const id = branch.clientConversationId;
    if (sending.current.has(id)) return;
    sending.current.add(id);
    const current = () => mounted.current && desktopIdentity() === identity;
    const replace = (value: Branch) =>
      setGroup((rows) => rows.map((row) => (row.clientConversationId === id ? value : row)));
    replace({ ...branch, phase: 'sending' });
    try {
      const result = await sendBranch(client, branch, prompt.trim(), current);
      if (!current()) return;
      replace(result);
      if (result.conversationId) window.dispatchEvent(new Event('hh-sidechats-changed'));
    } finally {
      sending.current.delete(id);
    }
  }

  function start() {
    if (
      group.length ||
      sending.current.size ||
      choices.length < 2 ||
      choices.length > 3 ||
      !prompt.trim()
    )
      return;
    const branches = newBranches(choices);
    setGroup(branches);
    for (const branch of branches) void submit(branch);
  }

  async function visit(id: string) {
    const token = guard.capture();
    const request = ++generation.current;
    const current = () =>
      request === generation.current && desktopIdentity() === identity && guard.isCurrent(token);
    try {
      const chat = await client.get(id);
      if (!current()) return;
      if (chat.purpose !== 'history' || chat.conversationId !== id) throw Error('missing');
      close();
      onOpen(chat);
    } catch {
      if (current()) setError('openError');
    }
  }

  if (usable.length < 2 && !group.length && !open) return null;
  return (
    <>
      <button
        className="parallel-launch"
        type="button"
        aria-haspopup="dialog"
        onClick={() => {
          setOpen(true);
          setError(undefined);
          if (!group.length) void discover();
        }}
      >
        {t(group.length ? 'desktop.parallel.results' : 'desktop.parallel.title')}
      </button>
      {open &&
        visible &&
        createPortal(
          <Drawer
            placement="center"
            className="parallel-dialog"
            title={t(group.length ? 'desktop.parallel.results' : 'desktop.parallel.title')}
            onClose={close}
          >
            {error && <p role="alert">{t(`desktop.parallel.${error}`)}</p>}
            {group.length ? (
              <>
                <p className="parallel-prompt" dir="auto">
                  {prompt.trim()}
                </p>
                <p className="parallel-note">{t('desktop.parallel.keep')}</p>
                <div className="parallel-grid">
                  {group.map((branch) => (
                    <Reply
                      key={branch.clientConversationId}
                      client={client}
                      branch={branch}
                      onOpen={visit}
                      onRetry={() => void submit(branch)}
                    />
                  ))}
                </div>
                <button
                  className="pill"
                  type="button"
                  disabled={group.some((branch) => branch.phase === 'sending')}
                  onClick={() => {
                    setGroup([]);
                    setPrompt('');
                    void discover();
                  }}
                >
                  {t('desktop.parallel.again')}
                </button>
              </>
            ) : (
              <>
                <p className="parallel-note">{t('desktop.parallel.help')}</p>
                {!options && !error && <p role="status">{t('desktop.parallel.loading')}</p>}
                {options && options.length < 2 && (
                  <p role="status">{t('desktop.parallel.insufficient')}</p>
                )}
                {(error === 'lookup' || (options && options.length < 2)) && (
                  <button className="pill" type="button" onClick={discover}>
                    {t('desktop.parallel.check')}
                  </button>
                )}
                <div className="parallel-options">
                  {options?.map((p) => {
                    const checked = selected.includes(p.profileId);
                    return (
                      <Checkbox
                        key={p.profileId}
                        aria-label={name(p)}
                        isSelected={checked}
                        isDisabled={!checked && selected.length >= 3}
                        onChange={(add) =>
                          setSelected((ids) =>
                            add ? [...ids, p.profileId] : ids.filter((id) => id !== p.profileId),
                          )
                        }
                      >
                        <Checkbox.Content>
                          <Checkbox.Control>
                            <Checkbox.Indicator />
                          </Checkbox.Control>
                          <span>{name(p)}</span>
                        </Checkbox.Content>
                      </Checkbox>
                    );
                  })}
                </div>
                <TextArea
                  maxLength={32000}
                  rows={5}
                  aria-label={t('desktop.parallel.prompt')}
                  placeholder={t('desktop.parallel.prompt')}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                />
                <p className="parallel-note">{t('desktop.parallel.scope')}</p>
                <button
                  type="button"
                  className="pill primary"
                  disabled={choices.length < 2 || !prompt.trim()}
                  onClick={start}
                >
                  {t('desktop.parallel.send', { count: choices.length })}
                </button>
              </>
            )}
          </Drawer>,
          document.body,
        )}
    </>
  );
}
