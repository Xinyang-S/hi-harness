import { useState } from 'react';
import type { SkillImportReview, SkillPackage } from '@hi-harness/client-sdk';
import { t } from '../../i18n/locale.js';
import './skill-import-details.css';

export type SkillImport = { skipped: number; pkg: SkillPackage; review: SkillImportReview };

export function hasSkillChanges({ changes }: SkillImportReview) {
  return changes.added.length + changes.changed.length + changes.removed.length > 0;
}

export function SkillImportDetails({
  pending: { pkg, review, skipped },
  sourceLabel,
}: {
  pending: SkillImport;
  sourceLabel(id: string): string;
}) {
  const [path, setPath] = useState('SKILL.md');
  const current = review.currentSource;
  const compare = path === 'SKILL.md' && review.previous !== undefined;
  const changed = hasSkillChanges(review);
  return (
    <>
      <div className="skill-import-summary">
        <p>
          {t(
            !changed
              ? 'settings.skills.review.identical'
              : review.replaces
                ? 'settings.skills.review.replacing'
                : 'settings.skills.review.adding',
          )}
        </p>
        {current && current !== 'workspace' && (
          <p>
            {current === 'builtin'
              ? t('settings.skills.review.builtin')
              : t('settings.skills.review.synced', { source: sourceLabel(current) })}
          </p>
        )}
        {skipped > 0 && <p>{t('settings.skills.review.skipped', { count: skipped })}</p>}
        {current !== 'builtin' && (
          <p>
            {t(
              review.disabled
                ? 'settings.skills.review.disabled'
                : 'settings.skills.review.enabled',
            )}
          </p>
        )}
      </div>
      <div className="skill-import-files">
        {(['removed', 'changed', 'added', 'unchanged'] as const).map((key) => {
          const paths = review.changes[key];
          if (!paths.length) return null;
          return (
            <details key={key} open={key === 'removed'}>
              <summary>{t(`settings.skills.review.${key}`, { count: paths.length })}</summary>
              <ul>
                {paths.map((file) => (
                  <li key={file}>
                    {key === 'removed' ? (
                      <code>{file}</code>
                    ) : (
                      <button
                        type="button"
                        aria-pressed={file === path}
                        onClick={() => setPath(file)}
                      >
                        {file}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </details>
          );
        })}
      </div>
      <div className="skill-import-contents">
        {compare && (
          <section>
            <h3>{t('settings.skills.review.previous')}</h3>
            <pre tabIndex={0}>{review.previous}</pre>
          </section>
        )}
        <section>
          <h3>{t('settings.skills.review.incoming', { path })}</h3>
          <pre tabIndex={0}>{pkg.files.find((file) => file.path === path)?.text}</pre>
        </section>
      </div>
    </>
  );
}
