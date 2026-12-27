import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { tableSeries, compareTableRows, type TableSeries } from '@hi-harness/client-sdk';
import { useTheme } from '../theme/theme';
import { useLocale } from '../i18n/locale';

function Control({
  label,
  onPress,
  selected,
  disabled = false,
  expanded,
}: {
  label: string;
  onPress(): void;
  selected?: boolean;
  disabled?: boolean;
  expanded?: boolean;
}) {
  const {
    theme: { colors },
  } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{
        disabled,
        ...(selected !== undefined && { selected }),
        ...(expanded !== undefined && { expanded }),
      }}
      disabled={disabled}
      onPress={onPress}
      style={[
        styles.control,
        {
          opacity: disabled ? 0.5 : 1,
          borderColor: selected ? colors.inkStrong : colors.border,
          backgroundColor: selected ? colors.inkStrong : colors.canvas,
        },
      ]}
    >
      <Text style={{ color: selected ? colors.canvas : colors.inkStrong }}>{label}</Text>
    </Pressable>
  );
}

export function TableComparison({ headers, rows }: { headers: string[]; rows: string[][] }) {
  const { t } = useLocale();
  const series = useMemo(() => tableSeries(headers, rows), [headers, rows]);
  const [title, setTitle] = useState('');
  const [open, setOpen] = useState(false);
  const current = series.find((item) => item.title === title) ?? series[0];
  if (!current) return null;
  return (
    <View style={styles.panel}>
      <Control
        expanded={open}
        label={t(open ? 'chat.compare.hide' : 'chat.compare.show')}
        onPress={() => setOpen(!open)}
      />
      {open && (
        <>
          <View style={styles.tools}>
            {series.map((item) => (
              <Control
                key={item.title}
                label={item.title}
                selected={item === current}
                onPress={() => setTitle(item.title)}
              />
            ))}
          </View>
          <Chart key={current.title} series={current} />
        </>
      )}
    </View>
  );
}

function Chart({ series }: { series: TableSeries }) {
  const { t } = useLocale();
  const {
    theme: { colors },
  } = useTheme();
  const [baseline, setBaseline] = useState<string>();
  const [ranked, setRanked] = useState(false);
  const [page, setPage] = useState(0);
  const view = compareTableRows(series, { baseline, ranked, page });
  return (
    <>
      <View style={styles.tools}>
        <Control
          selected={ranked}
          label={t('chat.compare.ranked')}
          onPress={() => {
            setPage(0);
            setRanked(!ranked);
          }}
        />
        {view.baseline && (
          <Control label={t('chat.compare.clear')} onPress={() => setBaseline(undefined)} />
        )}
      </View>
      <Text accessibilityLiveRegion="polite" style={{ color: colors.inkSecondary }}>
        {view.baseline
          ? t('chat.compare.from') +
            ' ' +
            view.baseline.label +
            ' (' +
            view.baseline.raw +
            ')' +
            (view.points ? t('chat.compare.points') : '')
          : t('chat.compare.hint')}
      </Text>
      {view.rows.map((row) => {
        const selected = view.baseline?.label === row.label;
        return (
          <Pressable
            key={row.label}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            onPress={() => setBaseline(selected ? undefined : row.label)}
            style={[
              styles.row,
              {
                backgroundColor: selected ? colors.surfaceSubtle : 'transparent',
                borderColor: selected ? colors.borderStrong : 'transparent',
              },
            ]}
          >
            <View style={styles.reading}>
              <Text style={[styles.label, { color: colors.inkStrong }]}>{row.label}</Text>
              <Text style={[styles.value, { color: colors.inkStrong }]}>
                {row.raw}
                {row.delta !== undefined && (
                  <Text style={styles.delta}>
                    {' (' + row.delta + (view.points ? t('chat.compare.pp') : '') + ')'}
                  </Text>
                )}
              </Text>
            </View>
            <View accessible={false} style={[styles.track, { backgroundColor: colors.border }]}>
              <View
                style={[
                  styles.bar,
                  {
                    backgroundColor: colors.calloutBar,
                    left: `${row.left}%`,
                    width: `${row.width}%`,
                  },
                ]}
              />
              <View
                style={[styles.axis, { backgroundColor: colors.inkStrong, left: `${view.zero}%` }]}
              />
            </View>
          </Pressable>
        );
      })}
      {view.pages > 1 && (
        <View style={styles.tools}>
          <Control
            disabled={!view.page}
            label={t('chat.compare.previous')}
            onPress={() => setPage(view.page - 1)}
          />
          <Text accessibilityLiveRegion="polite" style={{ color: colors.inkStrong }}>
            {view.page + 1} / {view.pages}
          </Text>
          <Control
            disabled={view.page + 1 === view.pages}
            label={t('chat.compare.next')}
            onPress={() => setPage(view.page + 1)}
          />
        </View>
      )}
    </>
  );
}
const styles = StyleSheet.create({
  panel: { gap: 8, alignItems: 'flex-start', paddingVertical: 8 },
  control: {
    minHeight: 44,
    maxWidth: '100%',
    paddingHorizontal: 12,
    paddingVertical: 6,
    justifyContent: 'center',
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
  },
  tools: { maxWidth: '100%', flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  row: {
    width: '100%',
    minHeight: 48,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
    padding: 8,
    gap: 7,
  },
  reading: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 5,
    flexWrap: 'wrap',
  },
  label: { fontSize: 14, maxWidth: '100%' },
  value: { fontSize: 14, maxWidth: '100%', fontVariant: ['tabular-nums'] },
  delta: { fontWeight: '600' },
  track: { height: 7, position: 'relative' },
  bar: { position: 'absolute', height: '100%' },
  axis: { position: 'absolute', top: -2, bottom: -2, width: 1 },
});
