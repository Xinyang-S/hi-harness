import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import type { ChatMessage } from '@hi-harness/contracts';
import { useLocale } from '../../i18n/locale';
import { useTheme } from '../../theme/theme';
import { FieldInput, IconButton } from '../../ui';
import { findMessages, matchExcerpt, matchIndex } from './find-messages';

export function ChatFindBar({
  messages,
  onReveal,
  onLoadEarlier,
  loadingEarlier,
  onClose,
}: {
  messages: readonly ChatMessage[];
  onReveal(id: string | null): void;
  onLoadEarlier: (() => void) | undefined;
  loadingEarlier: boolean;
  onClose(): void;
}) {
  const { theme } = useTheme();
  const { t } = useLocale();
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const matches = useMemo(() => findMessages(messages, query), [messages, query]);
  const index = matchIndex(matches, selectedId);
  const current = matches[index];
  const id = current?.message.id ?? null;
  const excerpt = current && matchExcerpt(current);
  useEffect(() => {
    if (selectedId !== id) setSelectedId(id);
  }, [id, selectedId]);
  useEffect(() => {
    onReveal(id);
  }, [id, onReveal]);
  useEffect(() => () => onReveal(null), [onReveal]);

  const step = (direction: number) => {
    const next = matches[(index + direction + matches.length) % matches.length];
    if (next) setSelectedId(next.message.id);
  };
  const status = !query.trim()
    ? t('chat.find.loaded')
    : current
      ? t('chat.find.count', { position: String(index + 1), total: String(matches.length) })
      : t('chat.find.none');

  return (
    <View style={[styles.bar, { borderBottomColor: theme.colors.border }]}>
      <View style={styles.row}>
        <FieldInput
          autoFocus
          accessibilityLabel={t('chat.find')}
          value={query}
          autoCorrect={false}
          autoCapitalize="none"
          spellCheck={false}
          maxLength={160}
          placeholder={t('chat.find')}
          placeholderTextColor={theme.colors.inkMuted}
          returnKeyType="search"
          clearButtonMode="while-editing"
          onChangeText={(value) => {
            setQuery(value);
            setSelectedId(null);
          }}
          onSubmitEditing={() => onReveal(id)}
          style={[
            theme.typography.body,
            styles.input,
            {
              backgroundColor: theme.colors.inputBackground,
              borderRadius: theme.radius.md,
              color: theme.colors.inkStrong,
            },
          ]}
        />
        <IconButton
          icon="arrow-up"
          accessibilityLabel={t('chat.find.older')}
          disabled={matches.length < 2}
          onPress={() => step(-1)}
        />
        <IconButton
          icon="arrow-down"
          accessibilityLabel={t('chat.find.newer')}
          disabled={matches.length < 2}
          onPress={() => step(1)}
        />
        <IconButton icon="close" accessibilityLabel={t('common.close')} onPress={onClose} />
      </View>
      <View style={styles.row}>
        <Text
          accessibilityLiveRegion="polite"
          style={[styles.status, theme.typography.meta, { color: theme.colors.inkSecondary }]}
        >
          {status}
        </Text>
        {onLoadEarlier ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('chat.loadEarlier')}
            onPress={onLoadEarlier}
            disabled={loadingEarlier}
            hitSlop={6}
          >
            {loadingEarlier ? (
              <ActivityIndicator size="small" color={theme.colors.inkMuted} />
            ) : (
              <Text
                style={[theme.typography.meta, styles.action, { color: theme.colors.inkStrong }]}
              >
                {t('chat.find.earlier')}
              </Text>
            )}
          </Pressable>
        ) : null}
      </View>
      {excerpt ? (
        <Pressable
          accessibilityRole="button"
          accessibilityHint={t('chat.find.jump')}
          onPress={() => onReveal(id)}
        >
          <Text
            numberOfLines={2}
            style={[theme.typography.subtext, { color: theme.colors.inkSecondary }]}
          >
            {excerpt.before}
            <Text
              style={[
                styles.action,
                {
                  color: theme.colors.inkStrong,
                  backgroundColor: theme.colors.drawerActive,
                  textDecorationLine: 'underline',
                },
              ]}
            >
              {excerpt.hit}
            </Text>
            {excerpt.after}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { paddingHorizontal: 12, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 32 },
  input: { flex: 1, minWidth: 0, minHeight: 40, paddingHorizontal: 12, paddingVertical: 6 },
  status: { flex: 1 },
  action: { fontWeight: '600' },
});
