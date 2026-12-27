import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { RuntimeModel, RuntimeModelSelection } from '@hi-harness/contracts';
import { useLocale, type MobileMessageKey } from '../../i18n/locale';
import { useTheme } from '../../theme/theme';
import { AppBottomSheet, Button, ListRow, SearchField } from '../../ui';
import {
  catalogModel,
  modelIdentity,
  modelLevels,
  modelMatches,
  modelSelection,
} from './model-selection';
import type { ModelCatalog } from './useModelCatalog';

const levelKeys: Record<string, MobileMessageKey> = {
  off: 'model.level.off',
  none: 'model.level.none',
  minimal: 'model.level.minimal',
  low: 'model.level.low',
  medium: 'model.level.medium',
  high: 'model.level.high',
  xhigh: 'model.level.xhigh',
  max: 'model.level.max',
  ultra: 'model.level.ultra',
};

export function useModelLabel() {
  const { t } = useLocale();
  const level = (effort: string) =>
    Object.hasOwn(levelKeys, effort) ? t(levelKeys[effort]!) : effort;
  const title = (model: RuntimeModelSelection, name?: string) => {
    const effort = model.reasoningEffort;
    return [name || model.id, effort && effort !== 'default' ? level(effort) : null]
      .filter(Boolean)
      .join(' · ');
  };
  return { level, title };
}

const pageSize = 30;

export function ModelPickerSheet({
  catalog,
  current,
  blocked,
  onApply,
  onClose,
}: {
  catalog: ModelCatalog;
  current?: RuntimeModelSelection | undefined;
  blocked?: string | undefined;
  onApply(selection: RuntimeModelSelection): Promise<boolean> | boolean;
  onClose(): void;
}) {
  const { theme } = useTheme();
  const { t } = useLocale();
  const { level } = useModelLabel();
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(pageSize);
  const [draft, setDraft] = useState<RuntimeModelSelection>();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const visible = useRef(true);
  useLayoutEffect(() => {
    visible.current = true;
    return () => {
      visible.current = false;
    };
  }, []);
  const filtered = useMemo(
    () => catalog.items.filter((model) => modelMatches(model, query)),
    [catalog.items, query],
  );
  const active = catalogModel(catalog.items, current);
  const selected = catalogModel(catalog.items, draft);
  const choices = selected ? modelLevels(selected) : [];
  const selection = selected && modelSelection(selected, draft?.reasoningEffort);
  const source = (model: RuntimeModel) =>
    [
      ...new Set([
        model.sourceName ||
          model.catalogSource?.label ||
          t(model.source === 'custom' ? 'model.custom' : 'model.native'),
        model.provider,
        model.accountProviderId,
        model.configurationId,
      ]),
    ]
      .filter(Boolean)
      .join(' · ');
  const metadata = (model: RuntimeModel) =>
    [model.budgetLabel, model.consumptionLabel].filter(Boolean).join(' · ');
  const unavailable = (model: RuntimeModel) =>
    model.available === false ? model.unavailableReason || t('model.unavailable') : undefined;
  const apply = async () => {
    if (!visible.current || saving.current || !selection || blocked) return;
    saving.current = true;
    setBusy(true);
    setFailed(false);
    try {
      const applied = await onApply(selection);
      if (!visible.current) return;
      if (applied) onClose();
      else setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };
  const muted = [theme.typography.subtext, { color: theme.colors.inkSecondary }];
  const problem =
    blocked ||
    (selected && unavailable(selected)) ||
    (!selection && t('model.stale')) ||
    (failed && t('common.saveFailed'));
  return (
    <AppBottomSheet
      visible
      title={t('chat.sheet.selectModel')}
      onClose={onClose}
      onClosing={() => {
        visible.current = false;
      }}
      onBack={
        draft && !busy
          ? () => {
              setDraft(undefined);
              setFailed(false);
            }
          : undefined
      }
    >
      <View style={styles.content}>
        {catalog.status === 'loading' ? (
          <Text style={muted}>{t('common.loading')}</Text>
        ) : catalog.status === 'failed' || !catalog.items.length ? (
          <>
            <Text style={muted}>
              {t(catalog.status === 'failed' ? 'common.loadError' : 'model.empty')}
            </Text>
            <Button label={t('common.retry')} variant="outline" onPress={catalog.retry} />
          </>
        ) : selected && draft ? (
          <>
            <Text style={[theme.typography.title, { color: theme.colors.inkStrong }]}>
              {selected.name || selected.id}
            </Text>
            <Text style={muted} selectable>
              {source(selected)}
            </Text>
            {selected.id !== selected.name ? (
              <Text style={muted} selectable>
                {selected.id}
              </Text>
            ) : null}
            {selected.description ? <Text style={muted}>{selected.description}</Text> : null}
            {metadata(selected) ? <Text style={muted}>{metadata(selected)}</Text> : null}
            {(choices.length > 0 || !!draft.reasoningEffort) && selected.available !== false ? (
              <View>
                <Text style={[theme.typography.bodyStrong, { color: theme.colors.inkStrong }]}>
                  {t('model.reasoning')}
                </Text>
                <ListRow
                  title={t('model.default')}
                  trailingText={
                    selected.defaultReasoningEffort && selected.defaultReasoningEffort !== 'default'
                      ? level(selected.defaultReasoningEffort)
                      : undefined
                  }
                  selected={!draft.reasoningEffort || draft.reasoningEffort === 'default'}
                  onPress={busy ? undefined : () => setDraft(modelSelection(selected))}
                />
                {choices.map((effort) => (
                  <ListRow
                    key={effort}
                    title={level(effort)}
                    selected={draft.reasoningEffort === effort}
                    onPress={busy ? undefined : () => setDraft(modelSelection(selected, effort))}
                  />
                ))}
              </View>
            ) : null}
            {problem ? (
              <Text
                accessibilityRole="alert"
                style={[theme.typography.subtext, { color: theme.colors.danger }]}
              >
                {problem}
              </Text>
            ) : null}
            <Button
              fullWidth
              disabled={busy || !selection || !!blocked}
              label={t(busy ? 'common.loading' : 'model.apply')}
              onPress={() => void apply()}
            />
          </>
        ) : (
          <>
            <SearchField
              value={query}
              onChangeText={(value) => {
                setQuery(value);
                setLimit(pageSize);
              }}
              placeholder={t('model.search')}
            />
            {filtered.length ? (
              <View>
                {filtered.slice(0, limit).map((model) => (
                  <ListRow
                    key={modelIdentity(model)}
                    title={model.name || model.id}
                    subtitle={[source(model), unavailable(model) || metadata(model)]
                      .filter(Boolean)
                      .join(' · ')}
                    selected={active === model}
                    showChevron
                    showDivider
                    onPress={() => setDraft(active === model && current ? current : model)}
                  />
                ))}
              </View>
            ) : (
              <Text style={muted}>{t('model.none')}</Text>
            )}
            {filtered.length > limit ? (
              <Button
                label={t('chat.showMore')}
                variant="outline"
                onPress={() => setLimit(limit + pageSize)}
              />
            ) : null}
          </>
        )}
      </View>
    </AppBottomSheet>
  );
}

const styles = StyleSheet.create({ content: { gap: 12 } });
