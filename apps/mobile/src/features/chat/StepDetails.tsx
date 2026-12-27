import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useLocale } from '../../i18n/locale';
import { useTheme } from '../../theme/theme';
import { Button } from '../../ui';
import { matchRange, nextMatch, textRange, type StepRow, type TextMatch } from './run-inspector';

export function StepDetails({ row, query }: { row: StepRow; query: string }) {
  const { t } = useLocale();
  const {
    theme: { colors },
  } = useTheme();
  const [choice, setChoice] = useState<'input' | 'output'>();
  const { step, input, output } = row;
  const preferOutput = output || (!input && step.status === 'failed');
  const field = !step.detail
    ? 'output'
    : !step.output
      ? 'input'
      : (choice ?? (preferOutput ? 'output' : 'input'));
  const text = field === 'input' ? step.detail : step.output;
  return (
    <View
      style={[
        styles.body,
        { borderLeftColor: colors.borderStrong, backgroundColor: colors.surfaceSubtle },
      ]}
    >
      <View style={styles.controls}>
        {(['input', 'output'] as const).map((key) => {
          if (!(key === 'input' ? step.detail : step.output)) return null;
          const selected = key === field;
          const label = t(key === 'input' ? 'inspector.input' : 'inspector.output');
          const match = row[key];
          return (
            <Pressable
              accessibilityRole="button"
              key={key}
              accessibilityState={{ selected }}
              onPress={() => setChoice(key)}
              style={[
                styles.field,
                { backgroundColor: selected ? colors.primaryButton : colors.surface },
              ]}
            >
              <Text
                style={[
                  styles.fieldText,
                  { color: selected ? colors.primaryButtonText : colors.ink },
                ]}
              >
                {match ? label + ' · ' + t('inspector.hit') : label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {text && <TextReader key={field} value={text} query={query} first={row[field]} />}
    </View>
  );
}

function TextReader({
  value,
  query,
  first,
}: {
  value: string;
  query: string;
  first: TextMatch | null;
}) {
  const { t } = useLocale();
  const { theme, monoFamily } = useTheme();
  const { colors } = theme;
  const [reading, setReading] = useState<{
    value: string;
    hit: TextMatch | null;
    range: ReturnType<typeof textRange>;
  }>();
  const { hit, range } =
    reading?.value === value ? reading : { hit: first, range: matchRange(value, first) };
  const { start, end } = range;
  const shown = hit && hit.start >= start && hit.end <= end ? hit : null;
  const next = shown ? nextMatch(value, query, shown.end) : first;
  const other = next && next.start !== shown?.start;
  const move = (back: boolean) =>
    setReading({ value, hit, range: textRange(value, back ? start : end, back) });
  return (
    <>
      {other && (
        <Button
          variant="outline"
          size="pill-sm"
          label={t(shown ? 'inspector.nextHit' : 'inspector.toHit')}
          onPress={() => setReading({ value, hit: next, range: matchRange(value, next) })}
        />
      )}
      {(start > 0 || end < value.length) && (
        <View style={styles.controls}>
          <Button
            label={t('inspector.before')}
            variant="outline"
            size="pill-sm"
            disabled={!start}
            onPress={() => move(true)}
          />
          <Button
            label={t('inspector.after')}
            variant="outline"
            size="pill-sm"
            disabled={end === value.length}
            onPress={() => move(false)}
          />
          <Text style={[theme.typography.meta, { color: colors.inkMuted }]}>
            {start + 1}–{end} / {value.length}
          </Text>
        </View>
      )}
      <Text
        selectable
        style={[theme.typography.mono, { color: colors.inkSecondary, fontFamily: monoFamily }]}
      >
        {shown ? (
          <>
            {value.slice(start, shown.start)}
            <Text
              style={{ color: colors.primaryButtonText, backgroundColor: colors.primaryButton }}
            >
              {value.slice(shown.start, shown.end)}
            </Text>
            {value.slice(shown.end, end)}
          </>
        ) : (
          value.slice(start, end)
        )}
      </Text>
    </>
  );
}

const styles = StyleSheet.create({
  body: { borderLeftWidth: 2, borderRadius: 9, padding: 10, gap: 10 },
  controls: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  field: {
    minHeight: 38,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fieldText: { fontSize: 14, lineHeight: 19, fontWeight: '500' },
});
