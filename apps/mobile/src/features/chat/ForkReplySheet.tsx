import { useLayoutEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { ChatMessage } from '@hi-harness/contracts';
import type { ChatCoordinatorValue } from '../../session/chat-coordinator';
import { useLocale } from '../../i18n/locale';
import { useTheme } from '../../theme/theme';
import { AppBottomSheet, Button } from '../../ui';
import type { ForkResult } from './sidechat-fork';

export function ForkReplySheet({
  message,
  sourceTitle,
  available,
  hasPendingItems,
  fork,
  onClose,
  onOpen,
}: {
  message: ChatMessage;
  sourceTitle: string;
  available: boolean;
  hasPendingItems: boolean;
  fork: ChatCoordinatorValue['forkSidechat'];
  onClose(): void;
  onOpen(conversationId: string, title?: string): void;
}) {
  const { theme } = useTheme();
  const { t } = useLocale();
  const active = useRef(true);
  const submitting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ForkResult>();
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const submit = async () => {
    if (!active.current || submitting.current || !available || result?.kind === 'created') return;
    submitting.current = true;
    setBusy(true);
    try {
      const outcome = await fork(message.id, () => active.current);
      if (active.current) setResult(outcome);
    } finally {
      submitting.current = false;
      if (active.current) setBusy(false);
    }
  };
  const created = result?.kind === 'created' ? result : null;
  const error =
    result?.kind === 'created'
      ? undefined
      : (result?.kind ?? (!available ? 'unavailable' : undefined));
  return (
    <AppBottomSheet
      visible
      title={t(created ? 'chat.fork.created' : 'chat.fork.action')}
      onClosing={() => {
        active.current = false;
      }}
      onClose={onClose}
    >
      <View style={styles.body}>
        <View
          style={[
            styles.excerpt,
            { backgroundColor: theme.colors.surfaceSubtle, borderRadius: theme.radius.md },
          ]}
        >
          <Text
            style={[theme.typography.meta, { color: theme.colors.inkSecondary }]}
            numberOfLines={1}
          >
            {sourceTitle}
          </Text>
          <Text
            style={[theme.typography.body, { color: theme.colors.inkStrong }]}
            numberOfLines={4}
          >
            {message.text.slice(0, 500)}
          </Text>
        </View>
        {created ? (
          <>
            <Text
              accessibilityLiveRegion="polite"
              style={[theme.typography.body, { color: theme.colors.inkStrong }]}
            >
              {created.title || t('chat.fork.created')}
            </Text>
            {hasPendingItems ? (
              <Text style={[theme.typography.subtext, { color: theme.colors.inkSecondary }]}>
                {t('chat.fork.pending')}
              </Text>
            ) : null}
            <Button
              fullWidth
              label={t('chat.fork.open')}
              onPress={() => onOpen(created.conversationId, created.title)}
            />
            <Button fullWidth variant="ghost" label={t('chat.fork.stay')} onPress={onClose} />
          </>
        ) : (
          <>
            <Text style={[theme.typography.body, { color: theme.colors.inkStrong }]}>
              {t('chat.fork.explain')}
            </Text>
            {error && !busy ? (
              <Text
                accessibilityRole="alert"
                style={[theme.typography.subtext, { color: theme.colors.danger }]}
              >
                {t(`chat.fork.${error}`)}
              </Text>
            ) : null}
            <Button
              fullWidth
              disabled={busy || !available}
              label={t(
                busy ? 'chat.fork.creating' : result ? 'chat.fork.retry' : 'chat.fork.create',
              )}
              onPress={() => void submit()}
            />
          </>
        )}
      </View>
    </AppBottomSheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: 14 },
  excerpt: { padding: 14, gap: 6 },
});
