import { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../../theme/theme';
import { useLocale } from '../../i18n/locale';
import { ListRow, MobileIcon } from '../../ui';
import { formatDetailedTime } from './chat-projection';
import { runUsageOverview, type HistoryRow, type reportedUsage } from './run-usage';

function useCount() {
  const { language } = useLocale();
  return useMemo(() => new Intl.NumberFormat(language).format, [language]);
}

export function RunHistoryRows({
  rows,
  ranked,
  onRank,
  onOpen,
}: {
  rows: readonly HistoryRow[];
  ranked: boolean;
  onRank(value: boolean): void;
  onOpen(runId: string, conversationId: string): void;
}) {
  const { t } = useLocale();
  const {
    theme: { colors },
  } = useTheme();
  const n = useCount();
  const { entries, local, reported, total, peak, live } = useMemo(
    () => runUsageOverview(rows, ranked),
    [rows, ranked],
  );
  if (!rows.length) return null;
  const meta = [styles.meta, { color: colors.inkMuted }];
  const label = t('usage.largest');
  return (
    <>
      <View style={[styles.panel, { backgroundColor: colors.surfaceSubtle }]}>
        <Text style={meta}>{t('usage.loaded')}</Text>
        <Text style={[styles.total, { color: colors.inkStrong }]}>
          {total === undefined
            ? t(reported ? 'usage.overflow' : 'usage.none')
            : t('usage.tokens', { value: n(total) })}
        </Text>
        {local > 0 && (
          <Text style={meta}>
            {t('usage.coverage', { reported: n(reported), loaded: n(local) })}
          </Text>
        )}
        {local < rows.length && <Text style={meta}>{t('usage.forwarded')}</Text>}
        {live && <Text style={meta}>{t('usage.live')}</Text>}
        {reported > 0 && (
          <Pressable
            accessibilityRole="switch"
            accessibilityLabel={label}
            aria-checked={ranked}
            onPress={() => onRank(!ranked)}
            style={[styles.sort, { borderTopColor: colors.border }]}
          >
            <MobileIcon
              name={ranked ? 'check-circle' : 'circle'}
              size={18}
              color={ranked ? colors.inkStrong : colors.inkMuted}
            />
            <Text style={[styles.label, { color: colors.inkStrong }]}>{label}</Text>
          </Pressable>
        )}
      </View>
      {entries.map(({ row, usage }) => {
        const key = JSON.stringify([row.conversationId, row.runId]);
        const at = new Date(row.at).toLocaleDateString() + ' · ' + formatDetailedTime(row.at);
        const onPress = () => onOpen(row.runId, row.conversationId);
        if (!ranked || !reported)
          return (
            <ListRow
              key={key}
              title={row.title}
              subtitle={at}
              trailingText={row.status}
              showChevron
              onPress={onPress}
            />
          );
        return (
          <Pressable
            key={key}
            accessibilityRole="button"
            onPress={onPress}
            style={({ pressed }) => [styles.run, pressed && { opacity: 0.6 }]}
          >
            <Text style={[styles.label, { color: colors.inkStrong }]} numberOfLines={2}>
              {row.title}
            </Text>
            <View style={styles.line}>
              <Text style={meta}>{row.status}</Text>
              <Text style={[styles.number, { color: colors.ink }]}>
                {usage
                  ? t('usage.tokens', { value: n(usage.total) })
                  : t(row.summary ? 'usage.none' : 'usage.source')}
              </Text>
            </View>
            {usage && peak > 0 && (
              <View accessible={false} style={[styles.track, { backgroundColor: colors.border }]}>
                <View
                  style={[
                    styles.fill,
                    { backgroundColor: colors.calloutBar, width: `${(100 * usage.total) / peak}%` },
                  ]}
                />
              </View>
            )}
            <Text style={meta}>{at}</Text>
          </Pressable>
        );
      })}
    </>
  );
}

export function RunUsageDetails({ usage }: { usage: ReturnType<typeof reportedUsage> }) {
  const { t } = useLocale();
  const {
    theme: { colors },
  } = useTheme();
  const n = useCount();
  const meta = [styles.meta, { color: colors.inkMuted }];
  if (!usage) return <Text style={[meta, styles.unavailable]}>{t('usage.none')}</Text>;
  const fields = [
    ['usage.input', usage.input],
    ['usage.cached', usage.cached],
    ['usage.written', usage.written],
    ['usage.output', usage.output],
    ['usage.reasoning', usage.reasoning],
  ] as const;
  const parts = usage.input + usage.output;
  return (
    <View style={[styles.panel, { backgroundColor: colors.surfaceSubtle }]}>
      <Text style={[styles.total, { color: colors.inkStrong }]}>
        {t('usage.tokens', { value: n(usage.total) })}
      </Text>
      {parts > 0 && (
        <View accessible={false} style={styles.split}>
          <View style={{ flex: usage.input / parts, backgroundColor: colors.calloutBar }} />
          <View style={{ flex: usage.output / parts, backgroundColor: colors.success }} />
        </View>
      )}
      {fields.map(([key, count]) => {
        const base = key === 'usage.input' || key === 'usage.output';
        return (
          <View key={key} style={styles.line}>
            <View style={styles.field}>
              {base && parts > 0 && (
                <View
                  style={[
                    styles.dot,
                    { backgroundColor: key === 'usage.input' ? colors.calloutBar : colors.success },
                  ]}
                />
              )}
              <Text
                style={base ? [styles.label, { color: colors.inkStrong }] : [meta, styles.indent]}
              >
                {t(key)}
              </Text>
            </View>
            <Text
              selectable
              style={[styles.number, { color: base ? colors.inkStrong : colors.inkSecondary }]}
            >
              {count === undefined ? '—' : n(count)}
            </Text>
          </View>
        );
      })}
      <Text style={meta}>{t('usage.subsets')}</Text>
      {usage.live && <Text style={meta}>{t('usage.live')}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { marginVertical: 10, padding: 14, borderRadius: 14, gap: 7 },
  total: { fontSize: 22, lineHeight: 28, fontWeight: '600', fontVariant: ['tabular-nums'] },
  meta: { fontSize: 13, lineHeight: 19 },
  label: { fontSize: 15, lineHeight: 21, fontWeight: '600', flexShrink: 1 },
  number: { fontSize: 14, lineHeight: 21, fontVariant: ['tabular-nums'], fontWeight: '500' },
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 5,
  },
  sort: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    marginTop: 3,
    paddingTop: 9,
    minHeight: 44,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  run: { paddingHorizontal: 8, paddingVertical: 12, gap: 4 },
  track: { height: 5, borderRadius: 4, overflow: 'hidden' },
  fill: { height: '100%' },
  split: {
    height: 7,
    borderRadius: 4,
    overflow: 'hidden',
    flexDirection: 'row',
    marginVertical: 5,
  },
  dot: { height: 8, width: 8, borderRadius: 4 },
  field: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  indent: { marginLeft: 15 },
  unavailable: { marginBottom: 12 },
});
