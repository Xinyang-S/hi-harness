import { useCallback, useEffect, useMemo, useState } from 'react';
import type { RuntimeModel } from '@hi-harness/contracts';
import type { ChatClientInstance } from '../../session/chat-coordinator';

export interface ModelCatalog {
  readonly status: 'loading' | 'ready' | 'failed';
  readonly items: readonly RuntimeModel[];
  retry(): void;
}

/** Never expose the previous assistant's or profile's choices while a new request is pending. */
export function useModelCatalog(
  client: Pick<ChatClientInstance, 'models'> | null,
  profileId: string | undefined,
  onError?: (error: unknown) => void,
): ModelCatalog {
  const [revision, setRevision] = useState(0);
  const retry = useCallback(() => setRevision((v) => v + 1), []);
  const request = useMemo(() => ({ client, profileId, revision }), [client, profileId, revision]);
  const [result, setResult] = useState<{
    request: typeof request;
    items: RuntimeModel[];
    failed?: boolean;
  }>();
  useEffect(() => {
    if (!request.client || !request.profileId) return;
    let active = true;
    void request.client.models(request.profileId).then(
      (items) => {
        if (active) setResult({ request, items });
      },
      (error) => {
        if (!active) return;
        setResult({ request, items: [], failed: true });
        onError?.(error);
      },
    );
    return () => {
      active = false;
    };
  }, [request, onError]);
  return useMemo(() => {
    if (result?.request === request)
      return { items: result.items, status: result.failed ? 'failed' : 'ready', retry };
    return { items: [], status: request.client && request.profileId ? 'loading' : 'failed', retry };
  }, [request, result, retry]);
}
