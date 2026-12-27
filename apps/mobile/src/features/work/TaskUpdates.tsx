import { useLayoutEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { GoalUpdateV2Detail, GoalUpdateV2FeedItem, Task } from '@hi-harness/contracts';
import { useLocale } from '../../i18n/locale';
import { useChatCoordinator } from '../../session/chat-coordinator';
import { isAuthError, useConnection } from '../../session/connection-manager';
import { useTheme } from '../../theme/theme';
import { AppBar, Button, IconButton, MobileIcon, SectionHeader } from '../../ui';
import { MarkdownView } from '../../ui/MarkdownView';
import { useDetailBack } from '../../ui/NavigationPage';
import { loadTaskUpdate, loadTaskUpdates, type TaskUpdatePage } from './task-updates';
import { useDisplayedItem } from './use-displayed-item';

type Request = { cursors: readonly string[] } | { item: GoalUpdateV2FeedItem };

export function TaskUpdates({ task, onClose }: { task: Task; onClose(): void }) {
  const { client } = useChatCoordinator();
  const { session, appState, isNetworkOnline, isOfflineBrowsing, handleAuthInvalidated } =
    useConnection();
  const { t, language } = useLocale();
  const {
    theme: { colors, typography },
  } = useTheme();
  const [page, setPage] = useState<TaskUpdatePage>();
  const [detail, setDetail] = useState<GoalUpdateV2Detail>();
  const [request, setRequest] = useState<Request | undefined>({ cursors: [] });
  const [failed, setFailed] = useState<Request>();
  const online = !!client && !!session && isNetworkOnline && !isOfflineBrowsing;
  const disabled = !online || !!request;

  function back() {
    if (detail) setDetail(undefined);
    else if (request && 'item' in request) setRequest(undefined);
    else onClose();
  }
  useDetailBack(back);
  useDisplayedItem('progress', detail?.updateId);

  useLayoutEffect(() => {
    if (!online || !request || !session || !client) return;
    let current = true;
    const active = () => current && appState.isEpochCurrent(session.epoch);
    setFailed(undefined);
    const result =
      'item' in request
        ? loadTaskUpdate(client, task, request.item)
        : loadTaskUpdates(client, task, request.cursors);
    void result.then(
      (value) => {
        if (!active()) return;
        if ('items' in value) setPage(value);
        else setDetail(value);
        setRequest(undefined);
      },
      (error) => {
        if (!active()) return;
        if (isAuthError(error)) void handleAuthInvalidated(session, error.message);
        else setFailed(request);
        setRequest(undefined);
      },
    );
    return () => {
      current = false;
    };
  }, [request, online, client, session, task, appState, handleAuthInvalidated]);

  const quiet = [typography.subtext, { color: colors.inkMuted }];
  const body = [typography.body, { color: colors.ink }];
  const strong = [typography.bodyStrong, { color: colors.inkStrong }];
  const stamp = (item: GoalUpdateV2FeedItem | GoalUpdateV2Detail) => {
    const date = new Date(item.publishedAt);
    const time = Number.isNaN(date.getTime())
      ? item.publishedAt
      : date.toLocaleString(language === 'zh-CN' ? 'zh-CN' : 'en-US', {
          year: 'numeric',
          month: 'short',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        });
    return (
      <Text style={[...quiet, item.kind === 'risk' && { color: colors.warning }]}>
        {item.emoji} {t(`taskUpdates.${item.kind}`)} · {time}
      </Text>
    );
  };
  return (
    <SafeAreaView
      style={[styles.screen, { backgroundColor: colors.canvas }]}
      edges={['top', 'bottom']}
    >
      <AppBar
        title={t(detail ? 'work.progressDetails' : 'taskUpdates.title')}
        left={
          <IconButton icon="chevron-left" accessibilityLabel={t('common.back')} onPress={back} />
        }
      />
      {!online || request || failed ? (
        <View style={styles.notice}>
          {!online ? (
            <Text style={quiet}>{t('taskUpdates.offline')}</Text>
          ) : request ? (
            <Text style={quiet}>{t('common.loading')}</Text>
          ) : failed ? (
            <View style={styles.controls}>
              <Text
                accessibilityRole="alert"
                style={[typography.subtext, styles.flex, { color: colors.danger }]}
              >
                {t('common.loadError')}
              </Text>
              <Button
                variant="outline"
                label={t('common.retry')}
                onPress={() => setRequest(failed)}
              />
            </View>
          ) : null}
        </View>
      ) : null}
      {page ? (
        <ScrollView
          key={page.cursors.length}
          style={detail ? styles.hidden : styles.screen}
          contentContainerStyle={styles.content}
        >
          <View style={styles.controls}>
            <Text style={[...strong, styles.flex]}>{task.title}</Text>
            <Button
              variant="ghost"
              disabled={disabled}
              label={t('taskUpdates.refresh')}
              onPress={() => setRequest({ cursors: [] })}
            />
          </View>
          {!page.items.length ? <Text style={quiet}>{t('taskUpdates.empty')}</Text> : null}
          {page.items.map((item) => (
            <Pressable
              key={item.updateId}
              accessibilityRole="button"
              disabled={disabled}
              onPress={() => setRequest({ item })}
              style={({ pressed }) => [
                styles.entry,
                { borderBottomColor: colors.border },
                pressed && styles.pressed,
              ]}
            >
              <View style={styles.flex}>
                {stamp(item)}
                <Text style={[...strong, styles.title]} numberOfLines={3}>
                  {item.title}
                </Text>
                {item.preview && item.preview !== item.title ? (
                  <Text numberOfLines={3} style={quiet}>
                    {item.preview}
                  </Text>
                ) : null}
              </View>
              <MobileIcon name="chevron-right" size={16} color={colors.inkMuted} />
            </Pressable>
          ))}
          {page.nextCursor || page.cursors.length > 0 ? (
            <View style={styles.controls}>
              <Button
                variant="outline"
                disabled={disabled || !page.cursors.length}
                label={t('taskUpdates.newer')}
                onPress={() => setRequest({ cursors: page.cursors.slice(0, -1) })}
              />
              <Text style={quiet}>
                {t('taskUpdates.page', { page: String(page.cursors.length + 1) })}
              </Text>
              <Button
                variant="outline"
                disabled={disabled || !page.nextCursor}
                label={t('taskUpdates.older')}
                onPress={() =>
                  page.nextCursor && setRequest({ cursors: [...page.cursors, page.nextCursor] })
                }
              />
            </View>
          ) : null}
        </ScrollView>
      ) : null}
      {detail ? (
        <ScrollView contentContainerStyle={styles.content}>
          {stamp(detail)}
          <Text selectable style={[strong, styles.heading]}>
            {detail.title}
          </Text>
          <Text style={quiet}>
            {detail.goalTitle || detail.goalId} · {task.title}
          </Text>
          {detail.content ? <MarkdownView content={detail.content} /> : null}
          {detail.card ? (
            <View style={[styles.card, { backgroundColor: colors.surfaceSubtle }]}>
              <Text selectable style={strong}>
                {detail.card.title}
              </Text>
              {detail.card.metrics.map((metric, index) => (
                <View key={index}>
                  <Text selectable style={body}>
                    {metric.label} · {metric.value}
                  </Text>
                  {metric.target ? (
                    <Text selectable style={quiet}>
                      {t('taskUpdates.target', { target: metric.target })}
                    </Text>
                  ) : null}
                  {metric.note ? (
                    <Text selectable style={quiet}>
                      {metric.note}
                    </Text>
                  ) : null}
                </View>
              ))}
            </View>
          ) : null}
          {detail.evidenceRefs.length ? (
            <>
              <SectionHeader label={t('taskUpdates.evidence')} />
              {detail.evidenceRefs.map((ref, index) => (
                <Text selectable style={body} key={index}>
                  {ref}
                </Text>
              ))}
            </>
          ) : null}
          {detail.attachments.length ? (
            <>
              <SectionHeader label={t('taskUpdates.files')} />
              {detail.attachments.map((file) => (
                <Text key={file.ref} selectable style={body}>
                  {file.name}
                </Text>
              ))}
            </>
          ) : null}
        </ScrollView>
      ) : null}
    </SafeAreaView>
  );
}
const styles = StyleSheet.create({
  screen: { flex: 1 },
  hidden: { display: 'none' },
  flex: { flex: 1 },
  content: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 40, gap: 10 },
  notice: { paddingHorizontal: 20, paddingVertical: 8 },
  card: { padding: 14, borderRadius: 12, gap: 12 },
  controls: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  entry: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  pressed: { opacity: 0.6 },
  title: { marginVertical: 5 },
  heading: { fontSize: 21, lineHeight: 28 },
});
