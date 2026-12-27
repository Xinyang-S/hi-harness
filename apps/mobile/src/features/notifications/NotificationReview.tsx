import type { AttentionItem, AttentionSnapshot } from '@hi-harness/contracts';
import { useLayoutEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useLocale } from '../../i18n/locale';
import { useChatCoordinator } from '../../session/chat-coordinator';
import { useConnection } from '../../session/connection-manager';
import { useTheme } from '../../theme/theme';
import { AppBar, Button, Divider, IconButton, Screen, SearchField } from '../../ui';
import { useDetailBack } from '../../ui/NavigationPage';
import {
  filterNotifications,
  markReviewed,
  notificationTargets,
  type ResultGroup,
} from './notification-review';

const types = ['all', 'result', 'approval', 'failed', 'unknown'] as const;
const origins = ['all', 'main', 'side', 'goal'] as const;

export function NotificationReview({
  initialItems,
  initialUnread,
  displaySource,
  displayTitle,
  displayTime,
  onBack,
  onOpen,
}: {
  initialItems: readonly AttentionItem[];
  initialUnread: boolean;
  displaySource: (item: AttentionItem) => string;
  displayTitle: (item: AttentionItem) => string;
  displayTime: (item: AttentionItem) => string;
  onBack(): void;
  onOpen(item: AttentionItem): void;
}) {
  const {
    theme: { colors, typography },
  } = useTheme();
  const { t } = useLocale();
  const { session, appState } = useConnection();
  const { client, refreshWorkspaceLists } = useChatCoordinator();
  const [items, setItems] = useState(initialItems);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<(typeof types)[number]>('all');
  const [origin, setOrigin] = useState<(typeof origins)[number]>('all');
  const [unread, setUnread] = useState(initialUnread);
  const [selected, setSelected] = useState<ResultGroup[]>([]);
  const [review, setReview] = useState(false);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const mounted = useRef(true);
  const pending = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const active = () => mounted.current && !!session && appState.isEpochCurrent(session.epoch);
  const targets = notificationTargets(items);
  const ids = new Set(selected.map((group) => group.id));
  const visible = filterNotifications(
    unread ? items.filter((item) => !item.seen) : items,
    query,
    kind,
    origin,
    (item) => [displaySource(item), displayTitle(item)],
  );
  function back() {
    if (pending.current) return;
    if (review && !blocked) {
      setReview(false);
      return;
    }
    onBack();
  }
  useDetailBack(back);
  function toggle(group: ResultGroup) {
    if (pending.current || blocked) return;
    setSelected((previous) =>
      previous.some((entry) => entry.id === group.id)
        ? previous.filter((entry) => entry.id !== group.id)
        : [...previous, group],
    );
    setNotice('');
  }

  async function submit() {
    if (
      !client ||
      !session ||
      !active() ||
      pending.current ||
      blocked ||
      !review ||
      !selected.length
    )
      return;
    pending.current = true;
    setBusy(true);
    setNotice('');
    try {
      const result = await markReviewed(
        selected,
        async () => {
          const snapshot = (await session.transport.request(
            '/v1/notifications',
          )) as AttentionSnapshot;
          return snapshot.items;
        },
        (conversationId, ids) => client.markNotificationsRead(conversationId, ids),
        active,
      );
      if (!active() || !result) return;
      if (result.status === 'unavailable') {
        setNotice(t('organize.unavailable'));
        return;
      }
      if (result.status === 'unverified') {
        setNotice(t('organize.unverified'));
        setBlocked(true);
        return;
      }
      if (result.status === 'changed') {
        setItems(result.items);
        setNotice(t('organize.changed'));
        setSelected([]);
        setReview(false);
        return;
      }
      if (result.status === 'verified') {
        setItems(result.items);
        setSelected(result.retry);
        setReview(false);
        setNotice(
          t('organize.receipt', {
            confirmed: String(result.confirmed),
            unconfirmed: String(selected.length - result.confirmed),
          }),
        );
        void refreshWorkspaceLists();
      }
    } finally {
      pending.current = false;
      if (active()) setBusy(false);
    }
  }

  function card(item: AttentionItem) {
    return (
      <View key={item.key} style={styles.card}>
        <View style={styles.row}>
          <Text style={[typography.meta, { color: colors.inkMuted, flex: 1 }]}>
            {displaySource(item)}
          </Text>
          <Text style={[typography.meta, { color: colors.inkMuted }]}>{displayTime(item)}</Text>
        </View>
        <Text style={[typography.body, { color: colors.inkStrong, fontWeight: '600' }]}>
          {displayTitle(item)}
        </Text>
        <Text
          style={[typography.subtext, { color: colors.inkSecondary }]}
          numberOfLines={review ? undefined : 3}
        >
          {item.summary}
        </Text>
      </View>
    );
  }
  const count = String(selected.length);
  return (
    <Screen edges={['top', 'bottom']}>
      <AppBar
        title={t(review ? 'organize.reviewTitle' : 'organize.title')}
        left={
          <IconButton
            icon="chevron-left"
            accessibilityLabel={t('common.back')}
            disabled={busy}
            onPress={back}
          />
        }
      />
      <ScrollView
        key={review ? 'preview' : 'pick'}
        contentContainerStyle={styles.list}
        keyboardShouldPersistTaps="handled"
      >
        {review ? (
          <Text style={[typography.subtext, { color: colors.inkMuted }]}>
            {t('organize.scope', {
              count,
              chats: String(new Set(selected.map((group) => group.conversationId)).size),
              cards: String(selected.reduce((n, g) => n + g.cards.length, 0)),
            })}
          </Text>
        ) : (
          <>
            <SearchField value={query} onChangeText={setQuery} placeholder={t('organize.search')} />
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.options}
              keyboardShouldPersistTaps="handled"
            >
              {origins.map((value) => (
                <Button
                  key={value}
                  size="pill-sm"
                  variant={origin === value ? 'primary' : 'secondary'}
                  label={t(`organize.source.${value}`)}
                  onPress={() => setOrigin(value)}
                />
              ))}
            </ScrollView>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.options}
              keyboardShouldPersistTaps="handled"
            >
              {types
                .filter(
                  (value) =>
                    value === 'all' || value === kind || items.some((item) => item.kind === value),
                )
                .map((value) => (
                  <Button
                    key={value}
                    size="pill-sm"
                    variant={kind === value ? 'primary' : 'secondary'}
                    label={t(`organize.type.${value}`)}
                    onPress={() => setKind(value)}
                  />
                ))}
            </ScrollView>
            <View style={styles.row}>
              <Text style={[typography.meta, { color: colors.inkMuted, flex: 1 }]}>
                {t('organize.matches', {
                  count: String(visible.length),
                  total: String(items.length),
                })}
              </Text>
              <Button
                size="pill-sm"
                variant={unread ? 'primary' : 'secondary'}
                label={t('notifications.unread')}
                onPress={() => setUnread(!unread)}
              />
            </View>
            <Text style={[typography.subtext, { color: colors.inkMuted }]}>
              {t('organize.note')}
            </Text>
          </>
        )}
        {!!notice && (
          <Text
            accessibilityLiveRegion="polite"
            style={[typography.body, { color: review ? colors.danger : colors.ink }]}
          >
            {notice}
          </Text>
        )}
        {!review && !visible.length && (
          <View style={styles.result}>
            <Text style={[typography.body, { color: colors.ink }]}>{t('organize.empty')}</Text>
            <Button
              label={t('organize.reset')}
              size="pill-sm"
              variant="secondary"
              style={{ alignSelf: 'flex-start' }}
              onPress={() => {
                setKind('all');
                setOrigin('all');
                setQuery('');
                setUnread(false);
              }}
            />
          </View>
        )}
        {review
          ? selected.map((target, index) => (
              <View key={target.id} style={styles.result}>
                <Divider />
                <Text style={[typography.meta, { color: colors.inkMuted }]}>
                  {t('organize.message', { number: String(index + 1) })}
                </Text>
                {target.cards.map(card)}
              </View>
            ))
          : visible.map((item) => {
              const target = targets.byCard.get(item.key);
              const checked = target && ids.has(target.id);
              return (
                <View key={item.key} style={styles.result}>
                  <Divider />
                  {target ? (
                    <Pressable
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: !!checked }}
                      onPress={() => toggle(target)}
                      style={styles.choice}
                    >
                      <View
                        style={[
                          styles.box,
                          {
                            backgroundColor: checked ? colors.primaryButton : colors.surface,
                            borderColor: colors.borderStrong,
                          },
                        ]}
                      >
                        <Text style={{ color: colors.primaryButtonText }}>
                          {checked ? '✓' : ''}
                        </Text>
                      </View>
                      {card(item)}
                    </Pressable>
                  ) : (
                    card(item)
                  )}
                  {target && target.cards.length > 1 && (
                    <Text style={[typography.meta, { color: colors.inkMuted }]}>
                      {t('organize.linked', { count: String(target.cards.length) })}
                    </Text>
                  )}
                  {!selected.length && (
                    <Button
                      size="pill-sm"
                      variant="secondary"
                      label={t('notifications.details')}
                      style={{ alignSelf: 'flex-start' }}
                      onPress={() => onOpen(item)}
                    />
                  )}
                </View>
              );
            })}
      </ScrollView>
      <View style={[styles.footer, { borderTopColor: colors.border }]}>
        {review ? (
          <Button
            fullWidth
            label={t(blocked ? 'organize.reload' : busy ? 'organize.working' : 'organize.confirm', {
              count,
            })}
            disabled={busy}
            onPress={blocked ? onBack : () => void submit()}
          />
        ) : (
          <>
            <Button
              size="pill-sm"
              variant="ghost"
              disabled={!selected.length}
              label={t('organize.clear')}
              onPress={() => {
                setSelected([]);
                setNotice('');
              }}
            />
            <Button
              size="pill-sm"
              disabled={!selected.length}
              label={t('organize.review', { count })}
              onPress={() => {
                setReview(true);
                setNotice('');
              }}
            />
          </>
        )}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 32, gap: 12 },
  options: { gap: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  result: { gap: 10 },
  card: { flexGrow: 1, flexShrink: 1, gap: 5 },
  choice: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  box: {
    height: 22,
    width: 22,
    borderRadius: 6,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footer: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 18,
    paddingVertical: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
});
