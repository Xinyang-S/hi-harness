import { useMemo, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useLocale } from '../../i18n/locale';
import { useTheme } from '../../theme/theme';
import { AppBottomSheet, Button, FieldInput, ListRow, MobileIcon } from '../../ui';
import { StepDetails } from './StepDetails';
import { filterSteps, queryLimit, stepPageSize, type StepFilter } from './run-inspector';
import type { DerivedRunStep } from './chat-projection';

/**
 * Single canonical RunStepsTimeline & BottomSheet shared by LiveChatScreen and UiWorkbenchScreen (UI-01).
 */
export function RunStepsTimeline({
  steps,
  loading = false,
}: {
  steps: readonly DerivedRunStep[];
  loading?: boolean;
}) {
  const { theme } = useTheme();
  const { t } = useLocale();
  const [expanded, setExpanded] = useState<string>();
  const [filter, setFilter] = useState<StepFilter>('all');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const { counts, rows } = useMemo(() => filterSteps(steps, query, filter), [steps, query, filter]);
  const start =
    Math.min(page, Math.max(0, Math.ceil(rows.length / stepPageSize) - 1)) * stepPageSize;
  const visible = rows.slice(start, start + stepPageSize);
  const { colors } = theme;
  const reset = (next = 0) => {
    setPage(next);
    setExpanded(undefined);
  };

  if (loading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="small" color={theme.colors.inkMuted} />
      </View>
    );
  }

  if (steps.length === 0) {
    return (
      <Text style={[theme.typography.subtext, styles.empty, { color: theme.colors.inkMuted }]}>
        {t('common.empty')}
      </Text>
    );
  }

  return (
    <View style={{ gap: theme.spacing.sm }}>
      <Text style={[theme.typography.meta, { color: colors.inkMuted }]}>
        {t('inspector.scope')}
      </Text>
      <FieldInput
        style={[
          styles.search,
          {
            color: colors.ink,
            backgroundColor: colors.inputBackground,
            borderColor: colors.border,
          },
        ]}
        placeholder={t('inspector.search')}
        accessibilityLabel={t('inspector.search')}
        placeholderTextColor={colors.inkMuted}
        maxLength={queryLimit}
        value={query}
        onChangeText={(value) => {
          reset();
          setQuery(value);
        }}
        clearButtonMode="while-editing"
        autoCorrect={false}
        autoCapitalize="none"
        returnKeyType="search"
      />
      <View style={styles.bar}>
        {(['all', 'failed', 'running'] as const).map((key) => {
          const selected = filter === key;
          const title = t(`inspector.${key}`) + ' · ' + counts[key];
          return (
            <Pressable
              key={key}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              accessibilityLabel={title}
              onPress={() => {
                reset();
                setFilter(key);
              }}
              style={[
                styles.filter,
                { backgroundColor: selected ? colors.primaryButton : colors.surfaceSubtle },
              ]}
            >
              <Text
                style={[styles.label, { color: selected ? colors.primaryButtonText : colors.ink }]}
              >
                {title}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {rows.length === 0 && (
        <Text style={[theme.typography.subtext, styles.empty, { color: colors.inkMuted }]}>
          {t('inspector.noMatch')}
        </Text>
      )}
      {visible.map((row) => {
        const { step, index } = row;
        const key = index + '-' + step.id;
        const hasDetails = Boolean(step.detail || step.output);
        const open = expanded === key;
        return (
          <View key={key}>
            <Pressable
              disabled={!hasDetails}
              accessibilityRole={hasDetails ? 'button' : undefined}
              accessibilityState={hasDetails ? { expanded: open } : undefined}
              accessibilityLabel={step.title + ' · ' + t(`inspector.${step.status}`)}
              onPress={() => setExpanded((previous) => (previous === key ? undefined : key))}
              style={{ gap: theme.spacing.xs }}
            >
              <View style={[styles.row, { gap: theme.spacing.sm }]}>
                <MobileIcon
                  name={
                    step.status === 'failed'
                      ? 'shield-alert'
                      : step.status === 'running'
                        ? 'spinner'
                        : 'check'
                  }
                  size={15}
                  color={
                    step.status === 'failed'
                      ? theme.colors.danger
                      : step.status === 'running'
                        ? theme.colors.calloutBar
                        : theme.colors.ink
                  }
                />
                <Text
                  style={[
                    theme.typography.subtext,
                    styles.title,
                    { color: theme.colors.inkStrong, fontWeight: '500' },
                  ]}
                >
                  {step.title}
                </Text>
                {step.time ? (
                  <Text style={[theme.typography.meta, { color: theme.colors.inkMuted }]}>
                    {step.time}
                  </Text>
                ) : null}
                {hasDetails ? (
                  <MobileIcon
                    name={open ? 'chevron-down' : 'chevron-right'}
                    size={13}
                    color={theme.colors.inkMuted}
                  />
                ) : null}
              </View>
            </Pressable>
            {open && hasDetails && <StepDetails row={row} query={query} />}
          </View>
        );
      })}
      {rows.length > stepPageSize && (
        <View style={styles.paging}>
          <Button
            size="pill-sm"
            variant="outline"
            label={t('inspector.prev')}
            disabled={!start}
            onPress={() => reset(start / stepPageSize - 1)}
          />
          <Text style={[theme.typography.meta, { color: colors.inkMuted }]}>
            {start + 1}–{start + visible.length} / {rows.length}
          </Text>
          <Button
            size="pill-sm"
            variant="outline"
            label={t('inspector.next')}
            disabled={start + visible.length >= rows.length}
            onPress={() => reset(start / stepPageSize + 1)}
          />
        </View>
      )}
    </View>
  );
}

export function RunStepsBottomSheet({
  visible,
  heading,
  steps,
  loading = false,
  children,
  onBack,
  onRetry,
  onClose,
}: {
  visible: boolean;
  heading: string;
  steps: readonly DerivedRunStep[];
  loading?: boolean;
  children?: ReactNode;
  onBack?: (() => void) | undefined;
  onRetry?: () => void;
  onClose(): void;
}) {
  const { theme } = useTheme();
  const { t } = useLocale();
  return (
    <AppBottomSheet
      visible={visible}
      title={children ? t('chat.sheet.runHistory') : t('chat.sheet.runDetails')}
      onBack={onBack}
      onClose={onClose}
    >
      {children ?? (
        <View style={styles.scrollContent}>
          <Text
            numberOfLines={2}
            style={[
              theme.typography.subtext,
              { color: theme.colors.inkStrong, fontWeight: '600', marginBottom: theme.spacing.sm },
            ]}
          >
            {heading}
          </Text>
          {!loading && !steps.length && onRetry ? (
            <ListRow
              title={t('common.loadError')}
              trailingText={t('common.retry')}
              onPress={onRetry}
            />
          ) : (
            <RunStepsTimeline steps={steps} loading={loading} />
          )}
        </View>
      )}
    </AppBottomSheet>
  );
}

const styles = StyleSheet.create({
  scrollContent: { paddingBottom: 16 },
  centered: { paddingVertical: 24, alignItems: 'center' },
  empty: { paddingVertical: 20, textAlign: 'center' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 7,
    minHeight: 42,
  },
  title: { flex: 1 },
  search: {
    minHeight: 44,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
    fontSize: 16,
  },
  bar: { flexDirection: 'row', gap: 6 },
  filter: {
    flex: 1,
    minHeight: 40,
    borderRadius: 12,
    paddingHorizontal: 3,
    paddingVertical: 7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: { fontWeight: '500', lineHeight: 18, fontSize: 13, textAlign: 'center' },
  paging: {
    flexDirection: 'row',
    gap: 8,
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
});
