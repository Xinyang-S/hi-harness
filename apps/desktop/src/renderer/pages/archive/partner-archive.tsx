import { FeedbackToast } from '../../ui/result-toast.js';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Input } from '@heroui/react/input';
import { TextArea } from '@heroui/react/textarea';
import type { AgentView } from '@hi-harness/contracts';
import { userMemoryTemplate } from '@hi-harness/prompts/user-memory';
import { archiveDocumentContent } from './archive-document-content.js';
import { ProfileMerge } from './profile-merge.js';
import { client } from '../../host/chat-client.js';
import { Icon, IconButton } from '../../ui/components.js';
import { desktopAgentName, t } from '../../i18n/locale.js';
import { MemoryLibraryDialog } from '../memory/memory-page.js';
import { MessageMarkdown } from '../chat/messages/message-markdown.js';
import { useCompanionAppearance } from '../pets/pet-avatar.js';
import { PetPreview } from '../pets/pet-preview.js';
import { petText } from '../pets/pet-text.js';
import { SettingsFormDialog } from '../settings/settings-form-dialog.js';
import { SettingsFormLabel } from '../settings/settings-form-row.js';
import './partner-archive.css';

type MemoryFile = 'agent' | 'user';
type Detail = 'appearance';

export function PartnerArchive({
  agent,
  onRename,
  onDiscuss,
  onClose,
  onManageAppearance,
  initiallyManage,
}: {
  agent: AgentView;
  onRename(name: string): Promise<void>;
  onDiscuss(text: string): void;
  onClose(): void;
  onManageAppearance(): void;
  initiallyManage: boolean;
}) {
  const agentName = desktopAgentName(agent);
  const [detail, setDetail] = useState<Detail>();
  const [libraryOpen, setLibraryOpen] = useState(initiallyManage);
  const memoryButton = useRef<HTMLButtonElement>(null);
  const appearanceButton = useRef<HTMLButtonElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (detail) backButton.current?.focus();
  }, [detail]);

  function back() {
    setDetail(undefined);
    requestAnimationFrame(() => appearanceButton.current?.focus());
  }

  const title = t('desktop.chat.partnerAppearance');

  return (
    <div className="partner-archive">
      <div className="archive-groups" hidden={detail !== undefined}>
        <div className="archive-card">
          <button
            type="button"
            className="archive-row"
            aria-label={t('desktop.memory.title')}
            aria-haspopup="dialog"
            ref={memoryButton}
            onClick={() => setLibraryOpen(true)}
          >
            <span className="archive-row-copy">
              <SettingsFormLabel>{t('desktop.memory.title')}</SettingsFormLabel>
              <small>{t('desktop.chat.archiveMemoryHint')}</small>
            </span>
            <Icon name="chevron" />
          </button>
        </div>
        <div className="archive-card">
          <ArchiveName agentName={agentName} onRename={onRename} />
          <button
            ref={appearanceButton}
            type="button"
            className="archive-row"
            onClick={() => setDetail('appearance')}
          >
            <SettingsFormLabel>{t('desktop.chat.partnerAppearance')}</SettingsFormLabel>
            <Icon name="chevron" />
          </button>
        </div>
        <div className="archive-card" key={JSON.stringify([agent.accountId, agent.agentId])}>
          <ArchiveDocument
            file="agent"
            title={t('settings.memory.agentTitle', { agent: agentName })}
            onDiscuss={onDiscuss}
          />
          <ArchiveDocument
            file="user"
            title={t('settings.memory.userTitle', { agent: agentName })}
            onDiscuss={onDiscuss}
            refresh={libraryOpen}
          />
        </div>
      </div>
      {detail && (
        <section className="archive-detail" aria-label={title}>
          <header className="archive-detail-nav">
            <button
              type="button"
              className="icon-button"
              ref={backButton}
              aria-label={t('settings.detail.back')}
              onClick={back}
            >
              <Icon name="back" />
            </button>
            <h2>{title}</h2>
            <IconButton label={t('desktop.chat.close')} icon="close" onClick={onClose} />
          </header>
          <ArchiveAppearance onManage={onManageAppearance} />
        </section>
      )}
      {libraryOpen && (
        <MemoryLibraryDialog
          agentName={agentName}
          trigger={memoryButton.current}
          onClose={() => {
            setLibraryOpen(false);
            requestAnimationFrame(() => memoryButton.current?.focus({ preventScroll: true }));
          }}
        />
      )}
    </div>
  );
}

function ArchiveName({
  agentName,
  onRename,
}: {
  agentName: string;
  onRename(name: string): Promise<void>;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const [editing, setEditing] = useState(false);
  const editor = useRef<HTMLInputElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const errorId = useId();
  const composing = useRef(false);
  const focused = useRef(false);
  const pending = useRef<{ timer: ReturnType<typeof setTimeout>; save(): void } | undefined>(
    undefined,
  );
  const latest = useRef(0);

  function flush() {
    const next = pending.current;
    if (!next) return;
    clearTimeout(next.timer);
    pending.current = undefined;
    next.save();
  }
  useEffect(() => flush, []);
  useEffect(() => {
    if (editing) editor.current?.focus();
  }, [editing]);

  function schedule(value: string) {
    if (pending.current) clearTimeout(pending.current.timer);
    pending.current = undefined;
    const version = ++latest.current;
    setError(false);
    const name = value.trim();
    if (!name || composing.current) return;
    function save() {
      void onRename(name).then(
        () => {
          if (version === latest.current && !focused.current)
            setDraft((current) => (current?.trim() === name ? null : current));
        },
        () => {
          if (version === latest.current) setError(true);
        },
      );
    }
    pending.current = { timer: setTimeout(flush, 350), save };
  }

  function finish(value: string) {
    if (!focused.current) return;
    const name = value.trim();
    const wasComposing = composing.current;
    composing.current = false;
    focused.current = false;
    setEditing(false);
    if (!name || name === agentName) setDraft(null);
    else if (wasComposing || error) schedule(value);
    flush();
  }

  function cancel() {
    if (pending.current) clearTimeout(pending.current.timer);
    pending.current = undefined;
    latest.current += 1;
    composing.current = false;
    focused.current = false;
    setEditing(false);
    setDraft(null);
    setError(false);
  }

  return (
    <div>
      {editing ? (
        <div className="archive-row archive-name-row">
          <SettingsFormLabel>{t('desktop.chat.partnerName')}</SettingsFormLabel>
          <Input
            variant="secondary"
            ref={editor}
            type="text"
            maxLength={120}
            value={draft ?? agentName}
            aria-label={t('desktop.chat.editPartnerName')}
            aria-describedby={error ? errorId : undefined}
            onFocus={(event) => {
              focused.current = true;
              event.currentTarget.select();
            }}
            onChange={(event) => {
              const value = event.currentTarget.value;
              setDraft(value);
              schedule(value);
            }}
            onCompositionStart={() => {
              composing.current = true;
              if (pending.current) {
                clearTimeout(pending.current.timer);
                pending.current = undefined;
              }
            }}
            onCompositionEnd={(event) => {
              composing.current = false;
              schedule(event.currentTarget.value);
            }}
            onBlur={(event) => finish(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') event.stopPropagation();
              if (event.nativeEvent.isComposing || composing.current) return;
              if (event.key === 'Escape') cancel();
              else if (event.key === 'Enter') finish(event.currentTarget.value);
              else return;
              event.preventDefault();
              requestAnimationFrame(() => editButton.current?.focus({ preventScroll: true }));
            }}
          />
        </div>
      ) : (
        <button
          ref={editButton}
          type="button"
          className="archive-row archive-name-row"
          aria-label={`${t('desktop.chat.editPartnerName')} ${draft ?? agentName}`}
          aria-describedby={error ? errorId : undefined}
          onClick={() => setEditing(true)}
        >
          <SettingsFormLabel>{t('desktop.chat.partnerName')}</SettingsFormLabel>
          <span className="archive-field-value">
            <span>{draft ?? agentName}</span>
          </span>
        </button>
      )}
      {error && (
        <FeedbackToast tone="danger" id={errorId}>
          {t('settings.accounts.couldNotSaveTheName')}
        </FeedbackToast>
      )}
    </div>
  );
}

function ArchiveAppearance({ onManage }: { onManage(): void }) {
  const appearance = useCompanionAppearance();
  const [failedSource, setFailedSource] = useState('');
  return appearance ? (
    <div className="archive-card archive-appearance">
      <div className="archive-heading">
        <div>
          <h3>{petText(appearance.item).name}</h3>
          <span>{t('settings.pets.currentlyInUse')}</span>
        </div>
        <button type="button" className="archive-change-appearance" onClick={onManage}>
          {t('desktop.chat.changeAppearance')}
          <Icon name="chevron" />
        </button>
      </div>
      <PetPreview
        compact
        key={appearance.source}
        item={appearance.item}
        source={appearance.source}
        onError={() => setFailedSource(appearance.source)}
      />
      {failedSource === appearance.source && (
        <FeedbackToast tone="danger">{t('settings.pets.couldNotLoadThePreview')}</FeedbackToast>
      )}
    </div>
  ) : (
    <p role="status">{t('settings.pets.loadingInstalledPets')}</p>
  );
}

function ArchiveDocument({
  file,
  title,
  onDiscuss,
  refresh,
}: {
  file: MemoryFile;
  title: string;
  onDiscuss(text: string): void;
  refresh?: boolean;
}) {
  const [doc, setDoc] = useState<Awaited<ReturnType<typeof client.memory>>>();
  const [unavailable, setUnavailable] = useState(false);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (refresh) return;
    let active = true;
    void client.memory(file).then(
      (value) => {
        if (!active) return;
        setDoc(value);
        setUnavailable(false);
      },
      () => {
        if (active) setUnavailable(true);
      },
    );
    return () => {
      active = false;
    };
  }, [file, refresh]);

  const { summary } = useMemo(
    () => archiveDocumentContent(file, doc?.text ?? '', userMemoryTemplate),
    [file, doc?.text],
  );
  const status = t(
    unavailable
      ? 'settings.memory.unavailable'
      : doc
        ? 'settings.memory.empty'
        : 'settings.memory.loading',
  );

  return (
    <section className="archive-document">
      <button
        type="button"
        className="archive-row"
        aria-label={t('desktop.chat.editArchiveDocument', { title })}
        aria-haspopup="dialog"
        disabled={!doc}
        onClick={() => setEditing(true)}
      >
        <SettingsFormLabel className="archive-document-title">{title}</SettingsFormLabel>
        <span className="archive-field-value">
          <small>{summary || status}</small>
        </span>
      </button>
      {editing && doc && (
        <ArchiveDocumentEditor
          file={file}
          title={title}
          doc={doc}
          onDiscuss={() =>
            onDiscuss(
              t('desktop.chat.archiveDiscussionDraft', {
                file: file === 'agent' ? 'AGENT.md' : 'USER.md',
              }),
            )
          }
          onDocumentChange={(updated) => setDoc((previous) => ({ ...previous, ...updated }))}
          onClose={() => setEditing(false)}
        />
      )}
    </section>
  );
}

function ArchiveDocumentEditor({
  file,
  title,
  doc,
  onDiscuss,
  onDocumentChange,
  onClose,
}: {
  file: MemoryFile;
  title: string;
  doc: Awaited<ReturnType<typeof client.memory>>;
  onDiscuss(): void;
  onDocumentChange(doc: Awaited<ReturnType<typeof client.memory>>): void;
  onClose(): void;
}) {
  const { editable, maxLength } = useMemo(
    () => archiveDocumentContent(file, doc.text, userMemoryTemplate),
    [file, doc.text],
  );
  const [draft, setDraft] = useState<{
    text: string;
    base: string;
    original: string;
    compareFrom?: string;
  }>({ text: editable, base: doc.text, original: editable });
  const [reviewing, setReviewing] = useState(false);
  const [beforeMerge, setBeforeMerge] = useState<typeof draft>();
  const [error, setError] = useState<
    'settings.memory.saveFailed' | 'settings.memory.saveConflict' | 'settings.memory.reloadFailed'
  >();
  const [busy, setBusy] = useState(false);
  const editor = useRef<HTMLTextAreaElement>(null);
  const errorId = useId();

  const notice = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error) notice.current?.scrollIntoView({ block: 'nearest' });
  }, [error]);

  const needsReload = error !== undefined && error !== 'settings.memory.saveFailed';
  const dirty = draft.text !== draft.original;
  const over = draft.text.length > maxLength;
  const canSave = !busy && !needsReload && dirty && !over;
  const comparing = dirty && draft.compareFrom !== undefined;

  const reloadLatest = async () => {
    setBusy(true);
    try {
      const latest = await client.memory(file);
      const updated = archiveDocumentContent(file, latest.text, userMemoryTemplate);
      // Preserve the first base across repeated stale writes until the user reconciles the draft.
      const ancestor = draft.compareFrom ?? draft.original;
      setDraft({
        text: dirty ? draft.text : updated.editable,
        base: latest.text,
        original: updated.editable,
        ...(dirty &&
          draft.text !== updated.editable &&
          ancestor !== updated.editable && { compareFrom: ancestor }),
      });
      setBeforeMerge(undefined);
      onDocumentChange(latest);
      setError(undefined);
      editor.current?.focus({ preventScroll: true });
    } catch {
      setError('settings.memory.reloadFailed');
    } finally {
      setBusy(false);
    }
  };

  if (reviewing && draft.compareFrom !== undefined)
    return (
      <ProfileMerge
        title={title}
        original={draft.compareFrom}
        draft={draft.text}
        latest={draft.original}
        limit={maxLength}
        onCancel={() => setReviewing(false)}
        onApply={(text) => {
          setBeforeMerge(draft);
          setDraft({ text, base: draft.base, original: draft.original });
          setReviewing(false);
          setError(undefined);
        }}
      />
    );

  return (
    <SettingsFormDialog
      className="archive-editor-dialog"
      description={file === 'user' ? t('desktop.chat.profileMemoryHint') : undefined}
      title={t('desktop.chat.editArchiveDocument', { title })}
      leadingAction={
        <button
          type="button"
          className="pill archive-discuss"
          disabled={busy || dirty}
          onClick={() => {
            onClose();
            onDiscuss();
          }}
        >
          <Icon name="chat" />
          {t('desktop.chat.discussArchiveSection')}
        </button>
      }
      busy={busy}
      submitDisabled={!canSave}
      submitLabel={t(comparing ? 'settings.memory.saveDraft' : 'settings.memory.save')}
      onClose={onClose}
      onSubmit={async () => {
        if (!canSave) return;
        setError(undefined);
        setBusy(true);
        try {
          const updated = await client.saveMemory(file, draft.text, draft.base);
          onDocumentChange(updated);
          onClose();
        } catch (cause) {
          setError(
            cause instanceof Error && cause.message === 'conflict'
              ? 'settings.memory.saveConflict'
              : 'settings.memory.saveFailed',
          );
        } finally {
          setBusy(false);
        }
      }}
    >
      {!needsReload && comparing && (
        <div className="profile-review">
          <p role="status">{t('settings.profileMerge.notice')}</p>
          <button className="pill" type="button" disabled={busy} onClick={() => setReviewing(true)}>
            {t('settings.profileMerge.compare')}
          </button>
        </div>
      )}
      {!needsReload && beforeMerge && (
        <div className="profile-review">
          <p role="status">
            {t(dirty ? 'settings.profileMerge.merged' : 'settings.profileMerge.current')}
          </p>
          <button
            className="pill"
            type="button"
            disabled={busy}
            onClick={() => {
              setDraft(beforeMerge);
              setBeforeMerge(undefined);
              setError(undefined);
              editor.current?.focus();
            }}
          >
            {t('settings.profileMerge.undo')}
          </button>
        </div>
      )}
      {over && (
        <p role="alert" className="profile-review-error">
          {t('settings.profileMerge.limit', { count: draft.text.length, limit: maxLength })}
        </p>
      )}
      <label className="settings-form-field">
        <TextArea
          variant="secondary"
          className="archive-edit-text"
          rows={12}
          placeholder={file === 'user' ? t('desktop.chat.profileMarkdownHint') : undefined}
          aria-label={title}
          aria-describedby={error ? errorId : undefined}
          ref={editor}
          maxLength={maxLength}
          readOnly={busy}
          value={draft.text}
          onChange={(event) => {
            setDraft({ ...draft, text: event.target.value });
            setBeforeMerge(undefined);
            if (error === 'settings.memory.saveFailed') setError(undefined);
          }}
        />
      </label>
      {doc.configuredSoul && (
        <details className="archive-reading ui-disclosure">
          <summary>{t('desktop.chat.configuredSoul')}</summary>
          <MessageMarkdown text={doc.configuredSoul} />
        </details>
      )}
      {error && (
        <div ref={notice} className="archive-save-error">
          <p role="alert" id={errorId}>
            {t(error)}
          </p>
          {needsReload && (
            <button type="button" className="pill" disabled={busy} onClick={reloadLatest}>
              {t('settings.memory.reloadLatest')}
            </button>
          )}
        </div>
      )}
    </SettingsFormDialog>
  );
}
