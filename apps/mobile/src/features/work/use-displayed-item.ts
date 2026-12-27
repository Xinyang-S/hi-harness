import { useEffect } from 'react';
import { AppState } from 'react-native';
import { createDeviceClient } from '@hi-harness/client-sdk';
import { useConnection, isAuthError } from '../../session/connection-manager';
import { syncDelivered } from '../../session/push-inbox';

// A task history preview is not a read receipt for every update on that page.
export function useDisplayedItem(readKind: 'progress' | 'todo', readId: string | undefined) {
  const { session, foregroundCount, isNetworkOnline, isOfflineBrowsing, handleAuthInvalidated } =
    useConnection();
  useEffect(() => {
    if (
      !readId ||
      !session ||
      isOfflineBrowsing ||
      !isNetworkOnline ||
      AppState.currentState !== 'active'
    )
      return;
    void createDeviceClient(session.transport)
      .markItemsRead(readKind, [readId])
      .then(() => syncDelivered(session))
      .catch((error) => {
        if (isAuthError(error)) void handleAuthInvalidated(session, error.message);
        else console.warn('Could not mark the displayed item as read');
      });
  }, [
    readId,
    readKind,
    session,
    isOfflineBrowsing,
    isNetworkOnline,
    foregroundCount,
    handleAuthInvalidated,
  ]);
}
