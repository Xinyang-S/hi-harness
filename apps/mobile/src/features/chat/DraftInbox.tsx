import { useLayoutEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Clipboard from 'expo-clipboard';
import { GatewayClientError } from '@hi-harness/client-sdk';
import { useLocale } from '../../i18n/locale';
import { useChatCoordinator } from '../../session/chat-coordinator';
import { useConnection, isAuthError } from '../../session/connection-manager';
import { getMobileDatabase } from '../../storage/profiles';
import { useTheme } from '../../theme/theme';
import { AppBar, Button, IconButton, MobileIcon, SearchField } from '../../ui';
import { useDetailBack } from '../../ui/NavigationPage';
import type { ActiveChatTarget } from './chat-projection';
import {
  draftMatches,
  draftTarget,
  listDrafts,
  readDraft,
  resolveDraftTarget,
  type DraftCursor,
  type DraftRow,
} from './draft-inbox';

type Notice =
  | 'drafts.storage'
  | 'drafts.gone'
  | 'drafts.changed'
  | 'drafts.openConflict'
  | 'drafts.unavailable'
  | 'drafts.retry'
  | 'chat.copied'
  | 'chat.copyFailed';

export function DraftInbox({
  scope,
  onBack,
  onResume,
}: {
  scope: string | null;
  onBack(): void;
  onResume(target: ActiveChatTarget): void;
}) {
  const { t, language } = useLocale();
  const {
    theme: { colors, typography },
  } = useTheme();
  const {
    session,
    foregroundCount,
    isOfflineBrowsing,
    isNetworkOnline,
    appState,
    handleAuthInvalidated,
  } = useConnection();
  const { client, goals, sidechats, draftTargetKey } = useChatCoordinator();
  const [query, setQuery] = useState('');
  const [cursors, setCursors] = useState<DraftCursor[]>([]);
  const [page, setPage] = useState<ReturnType<typeof listDrafts>>();
  const [selected, setSelected] = useState<DraftRow>();
  const [notice, setNotice] = useState<Notice>();
  const [pending, setPending] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const request = useRef(0);
  const online = !!session && !!client && isNetworkOnline && !isOfflineBrowsing;
  const quiet = [typography.subtext, { color: colors.inkMuted }];
  const strong = [typography.bodyStrong, { color: colors.inkStrong }];

  useLayoutEffect(() => {
    if (!scope) return;
    try {
      setPage(listDrafts(getMobileDatabase(), scope, query, cursors.at(-1)));
    } catch {
      setPage(undefined);
    }
  }, [scope, query, cursors, foregroundCount, refresh]);
  useLayoutEffect(() => {
    setPending(false);
    return () => {
      request.current++;
    };
  }, [scope, online]);

  function back() {
    request.current++;
    setPending(false);
    setNotice(undefined);
    if (selected) setSelected(undefined);
    else onBack();
  }
  useDetailBack(selected ? back : null);

  function title(key: string) {
    const target = draftTarget(key);
    if (target.kind === 'main') return t('nav.mainChat');
    if (target.kind === 'goal')
      return goals.find((item) => item.goalId === target.goalId)?.title || target.goalId;
    return sidechats?.sessions.find((item) => item.conversationId === key)?.title || key;
  }
  function metadata(row: DraftRow) {
    const target = draftTarget(row.key);
    const date = new Date(row.updatedAt);
    const time = Number.isNaN(date.getTime())
      ? row.updatedAt
      : date.toLocaleString(language === 'zh-CN' ? 'zh-CN' : 'en-US', {
          year: 'numeric',
          month: 'short',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        });
    if (target.kind === 'main') return time;
    return t(target.kind === 'goal' ? 'drafts.goal' : 'drafts.side') + ' · ' + time;
  }
  function inspect(key: string, previous?: DraftRow) {
    if (!scope) return false;
    try {
      const latest = readDraft(getMobileDatabase(), scope, key);
      if (!latest) {
        setSelected(undefined);
        setNotice('drafts.gone');
        setRefresh((n) => n + 1);
        return false;
      }
      if (previous && draftMatches(previous, latest)) return true;
      setSelected(latest);
      setNotice(previous ? 'drafts.changed' : undefined);
      if (previous) setRefresh((n) => n + 1);
    } catch {
      setNotice('drafts.storage');
    }
    return false;
  }
  async function resume() {
    if (!scope || !online || !session || !client || !selected || pending) return;
    if (!inspect(selected.key, selected)) return;
    const id = ++request.current;
    const active = () => request.current === id && appState.isEpochCurrent(session.epoch);
    setPending(true);
    setNotice(undefined);
    try {
      const target = await resolveDraftTarget(client, selected.key);
      if (!active() || !inspect(selected.key, selected)) return;
      if (!target) {
        setNotice('drafts.unavailable');
        return;
      }
      // An already open composer could contain a newer unsaved edit.
      if (draftTargetKey === selected.key && appState.getDraft(draftTargetKey) !== selected.text) {
        setNotice('drafts.openConflict');
        return;
      }
      // Navigation reloads the current composer by key. Never write a preview into it.
      onResume(target);
    } catch (error) {
      if (!active()) return;
      if (isAuthError(error)) void handleAuthInvalidated(session, error.message);
      else
        setNotice(
          error instanceof GatewayClientError && error.status === 404
            ? 'drafts.unavailable'
            : 'drafts.retry',
        );
    } finally {
      if (active()) setPending(false);
    }
  }
  async function copy() {
    if (!selected || pending || !inspect(selected.key, selected)) return;
    const id = ++request.current;
    try {
      const saved = await Clipboard.setStringAsync(selected.text);
      if (request.current === id) setNotice(saved ? 'chat.copied' : 'chat.copyFailed');
    } catch {
      if (request.current === id) setNotice('chat.copyFailed');
    }
  }

  return (
    <SafeAreaView
      style={[styles.screen, { backgroundColor: colors.canvas }]}
      edges={['top', 'bottom']}
    >
      <AppBar
        title={t(selected ? 'drafts.preview' : 'drafts.title')}
        left={
          <IconButton icon="chevron-left" onPress={back} accessibilityLabel={t('common.back')} />
        }
      />
      <View style={styles.intro}>
        {!selected ? (
          <SearchField
            placeholder={t('drafts.search')}
            value={query}
            onChangeText={(value) => {
              setQuery(value);
              setCursors([]);
              setNotice(undefined);
            }}
          />
        ) : null}
        <Text style={quiet}>{t(online ? 'drafts.local' : 'drafts.offline')}</Text>
        {notice ? (
          <Text
            accessibilityRole="alert"
            style={[
              typography.subtext,
              { color: notice === 'chat.copied' ? colors.ink : colors.danger },
            ]}
          >
            {t(notice)}
          </Text>
        ) : null}
      </View>
      {selected ? (
        <>
          <ScrollView
            key={selected.key}
            style={styles.screen}
            contentContainerStyle={styles.content}
          >
            <Text style={[...strong, styles.heading]}>{title(selected.key)}</Text>
            <Text style={quiet}>{metadata(selected)}</Text>
            {selected.key !== 'main' ? (
              <Text selectable style={quiet}>
                {selected.key}
              </Text>
            ) : null}
            <Text
              selectable
              style={[
                typography.body,
                styles.text,
                { color: colors.ink, borderTopColor: colors.border },
              ]}
            >
              {selected.text}
            </Text>
          </ScrollView>
          <View style={[styles.actions, { borderTopColor: colors.border }]}>
            <Button
              variant="outline"
              disabled={pending}
              leadingIcon="copy"
              label={t('drafts.copy')}
              onPress={() => void copy()}
            />
            <Button
              disabled={!online || pending}
              label={t(pending ? 'common.loading' : 'drafts.resume')}
              onPress={() => void resume()}
            />
          </View>
        </>
      ) : (
        <ScrollView
          key={cursors.length}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.content}
        >
          {!page ? (
            <>
              <Text style={quiet}>{t('drafts.storage')}</Text>
              <Button
                label={t('common.retry')}
                onPress={() => setRefresh((n) => n + 1)}
                variant="outline"
              />
            </>
          ) : (
            <>
              {!page.items.length ? (
                <Text style={quiet}>{t(query.trim() ? 'drafts.noMatch' : 'drafts.empty')}</Text>
              ) : null}
              {page.items.map((row) => (
                <Pressable
                  key={row.key}
                  accessibilityRole="button"
                  onPress={() => inspect(row.key)}
                  style={({ pressed }) => [
                    styles.entry,
                    { borderBottomColor: colors.border },
                    pressed && styles.pressed,
                  ]}
                >
                  <View style={styles.screen}>
                    <Text style={quiet}>{metadata(row)}</Text>
                    <Text numberOfLines={1} style={[...strong, styles.title]}>
                      {title(row.key)}
                    </Text>
                    <Text
                      numberOfLines={2}
                      style={[typography.body, { color: colors.inkSecondary }]}
                    >
                      {row.text}
                    </Text>
                  </View>
                  <MobileIcon name="chevron-right" size={16} color={colors.inkMuted} />
                </Pressable>
              ))}
              {cursors.length || page.next ? (
                <View style={styles.paging}>
                  <Button
                    label={t('drafts.newer')}
                    variant="outline"
                    disabled={!cursors.length}
                    onPress={() => setCursors(cursors.slice(0, -1))}
                  />
                  <Button
                    label={t('drafts.older')}
                    variant="outline"
                    disabled={!page.next}
                    onPress={() => page.next && setCursors([...cursors, page.next])}
                  />
                </View>
              ) : null}
            </>
          )}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}
const styles = StyleSheet.create({
  screen: { flex: 1 },
  intro: { paddingHorizontal: 20, paddingTop: 12, gap: 10 },
  content: { paddingHorizontal: 20, paddingTop: 14, paddingBottom: 32, gap: 6 },
  title: { marginTop: 5, marginBottom: 2 },
  text: { paddingTop: 16, marginTop: 12, borderTopWidth: StyleSheet.hairlineWidth },
  heading: { fontSize: 20, lineHeight: 26 },
  entry: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  pressed: { opacity: 0.6 },
  actions: {
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 10,
    flexWrap: 'wrap',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  paging: { paddingVertical: 12, flexDirection: 'row', gap: 8, justifyContent: 'space-between' },
});
