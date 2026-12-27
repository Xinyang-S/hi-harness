import { lazy, Suspense, useState } from 'react';
import { useCopy, type ConnectionState } from './ui/index';
import type { Runtime } from './runtime';
const ReplyStyleEditor = lazy(() => import('./ReplyStyleEditor'));

export function ReplyStyleSettings({
  api,
  agent,
  state,
  demo,
}: {
  api: Runtime;
  agent: string;
  state: ConnectionState;
  demo: boolean;
}) {
  const t = useCopy();
  const [styleOpen, setStyleOpen] = useState<boolean>();
  return (
    <>
      <div className="setting">
        {t('主聊回复风格', 'Main chat reply style')}
        <button aria-expanded={!!styleOpen} onClick={() => setStyleOpen(!styleOpen)}>
          {styleOpen ? t('收起', 'Collapse') : t('预览与编辑', 'Preview & edit')}
        </button>
      </div>
      {styleOpen !== undefined && (
        <div hidden={!styleOpen}>
          {state === 'unauthorized' ? (
            <p role="alert">{t('请重新连接。', 'Please reconnect.')}</p>
          ) : (
            <Suspense fallback={<p role="status">{t('正在加载…', 'Loading…')}</p>}>
              <ReplyStyleEditor
                api={api}
                agent={agent}
                demo={demo}
                online={demo || state === 'connected'}
              />
            </Suspense>
          )}
        </div>
      )}
    </>
  );
}
