import type { ComputerUseApprovalDetails, RuntimeApprovalDecision } from '@hi-harness/contracts';
import { t } from '../../../i18n/locale.js';

export function AppAccessApproval({
  id,
  details,
  busy,
  decide,
  canTimeLimit,
}: {
  id: string;
  details: ComputerUseApprovalDetails;
  busy: boolean;
  decide(decision: RuntimeApprovalDecision): void;
  canTimeLimit: boolean;
}) {
  const timed = details.persistable && details.timedAccess && canTimeLimit;
  return (
    <div className="runtime-approval" data-chat-approval={id} tabIndex={-1}>
      <strong>{t('desktop.chat.allowCodexApp', { app: details.appName })}</strong>
      <p>{t('desktop.chat.oncePermissionHint')}</p>
      {timed && <p>{t('desktop.chat.timedPermissionHint')}</p>}
      {details.persistable && <p>{t('desktop.chat.alwaysPermissionHint')}</p>}
      <button type="button" className="pill" disabled={busy} onClick={() => decide('deny')}>
        {t('desktop.chat.deny')}
      </button>
      <button
        type="button"
        className="pill primary"
        disabled={busy}
        onClick={() => decide('allow')}
      >
        {t('desktop.chat.allowOnce')}
      </button>
      {timed && (
        <button
          type="button"
          className="pill"
          disabled={busy}
          onClick={() => decide('allow-15-minutes')}
        >
          {t('desktop.chat.allowTimed')}
        </button>
      )}
      {details.persistable && (
        <button
          type="button"
          className="pill"
          disabled={busy}
          onClick={() => decide('allow-always')}
        >
          {t('desktop.chat.allowThisApp')}
        </button>
      )}
    </div>
  );
}
