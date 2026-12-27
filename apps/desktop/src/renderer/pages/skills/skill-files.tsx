import { Button } from '@heroui/react/button';
import { useEffect, useRef, useState } from 'react';
import type { SkillSummary } from '@hi-harness/client-sdk';
import { client } from '../../host/chat-client.js';
import { t } from '../../i18n/locale.js';
import { LoadingLabel } from '../../ui/loading.js';
import { FeedbackToast } from '../../ui/result-toast.js';
import { UiSearchField } from '../../ui/ui-search-field.js';
import './skill-files.css';

type Document = Awaited<ReturnType<typeof client.skillFile>>;
type FileIndex = Awaited<ReturnType<typeof client.skillFiles>>;

export function SkillFiles({ skill }: { skill: SkillSummary }) {
  const browse = useRef<HTMLButtonElement>(null);
  const [attempt, setAttempt] = useState(0);
  const retry = () => setAttempt(attempt + 1);
  const [path, setPath] = useState('SKILL.md');
  const [browsing, setBrowsing] = useState(false);
  const [query, setQuery] = useState('');
  return (
    <div className="skill-files">
      <div className="skill-file-toolbar">
        <code dir="ltr">{path}</code>
        <Button ref={browse} size="sm" variant="secondary" onPress={() => setBrowsing(!browsing)}>
          {browsing ? t('settings.skills.files.back') : t('settings.skills.files.browse')}
        </Button>
      </div>
      {browsing ? (
        <FileList
          key={attempt}
          onRetry={retry}
          skill={skill}
          path={path}
          query={query}
          onQuery={setQuery}
          onPick={(next) => {
            browse.current?.focus();
            setPath(next);
            setBrowsing(false);
          }}
        />
      ) : (
        <FileText skill={skill} path={path} key={attempt} onRetry={retry} />
      )}
    </div>
  );
}

function FileList({
  skill,
  path,
  query,
  onRetry,
  onQuery,
  onPick,
}: {
  skill: SkillSummary;
  path: string;
  query: string;
  onRetry(): void;
  onQuery(value: string): void;
  onPick(value: string): void;
}) {
  const [index, setIndex] = useState<FileIndex>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let stale = false;
    void client.skillFiles(skill.name, skill.source).then(
      (value) => !stale && setIndex(value),
      () => !stale && setFailed(true),
    );
    return () => {
      stale = true;
    };
  }, [skill.name, skill.source]);
  if (failed) return <Failure message={t('settings.skills.files.failed')} onRetry={onRetry} />;
  if (!index) return <Loading />;
  const needle = query.trim().toLowerCase();
  const matches = index.paths.filter((file) => file.toLowerCase().includes(needle));
  return (
    <>
      <UiSearchField
        ariaLabel={t('settings.skills.files.search')}
        placeholder={t('settings.skills.files.search')}
        value={query}
        onChange={onQuery}
      />
      <small role="status">
        {t('settings.skills.files.count', { found: matches.length, total: index.paths.length })} ·{' '}
        {index.truncated ? t('settings.skills.files.limited') : t('settings.skills.files.scope')}
      </small>
      <div className="skill-file-list">
        {!matches.length && <p role="status">{t('settings.skills.files.empty')}</p>}
        {matches.map((file) => {
          const split = file.lastIndexOf('/') + 1;
          return (
            <Button
              key={file}
              variant={file === path ? 'secondary' : 'ghost'}
              aria-current={file === path ? 'page' : false}
              className="skill-file-item"
              aria-label={file}
              onPress={() => onPick(file)}
            >
              <span dir="ltr">{file.slice(split)}</span>
              {split > 0 && <small dir="ltr">{file.slice(0, split)}</small>}
            </Button>
          );
        })}
      </div>
    </>
  );
}

function FileText({
  skill,
  path,
  onRetry,
}: {
  skill: SkillSummary;
  path: string;
  onRetry(): void;
}) {
  const [doc, setDoc] = useState<Document>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let stale = false;
    const request =
      path === 'SKILL.md'
        ? client.skill(skill.name, skill.source)
        : client.skillFile(skill.name, skill.source, path);
    void request.then(
      (value) => !stale && setDoc(value),
      () => !stale && setFailed(true),
    );
    return () => {
      stale = true;
    };
  }, [path, skill.name, skill.source]);
  if (failed) return <Failure message={t('settings.skills.files.unavailable')} onRetry={onRetry} />;
  if (!doc) return <Loading />;
  if ('unavailable' in doc)
    return (
      <p role="status">
        {doc.unavailable === 'binary'
          ? t('settings.skills.files.binary')
          : t('settings.skills.files.large')}
      </p>
    );
  return (
    <div className="memory-doc" tabIndex={0} aria-label={path}>
      {doc.text ? (
        <pre className="skill-text">{doc.text}</pre>
      ) : (
        <p role="status">{t('settings.skills.files.blank')}</p>
      )}
    </div>
  );
}

function Failure({ message, onRetry }: { message: string; onRetry(): void }) {
  return (
    <div>
      <FeedbackToast tone="danger">{message}</FeedbackToast>
      <Button size="sm" variant="secondary" onPress={onRetry}>
        {t('settings.skills.files.retry')}
      </Button>
    </div>
  );
}

function Loading() {
  return (
    <p role="status">
      <LoadingLabel>{t('settings.skills.loading')}</LoadingLabel>
    </p>
  );
}
