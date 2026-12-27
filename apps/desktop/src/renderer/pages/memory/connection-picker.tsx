import type { MemoryGraphNode } from '@hi-harness/contracts';
import { desktopLanguage, t } from '../../i18n/locale.js';
import { UiSelect } from '../../ui/ui-select.js';
import { UiSwitch } from '../../ui/ui-switch.js';
import type { Endpoints } from './memory-connection.js';

export function ConnectionPicker({
  nodes,
  value,
  onChange,
  typeName,
  count,
}: {
  nodes: readonly MemoryGraphNode[];
  value: Endpoints;
  onChange(value: Endpoints): void;
  typeName(node: MemoryGraphNode): string;
  count: number;
}) {
  const collator = new Intl.Collator(desktopLanguage(), { numeric: true });
  const duplicates = new Map<string, number>();
  const options = nodes
    .filter((node) => node.type !== 'FACT')
    .sort((a, b) => collator.compare(a.name, b.name))
    .map((node) => {
      const name = node.name + ' · ' + typeName(node);
      const occurrence = (duplicates.get(name) ?? 0) + 1;
      duplicates.set(name, occurrence);
      return { value: node.id, label: occurrence === 1 ? name : name + ' (' + occurrence + ')' };
    });
  const proposals = t('desktop.graph.includeProposals');
  return (
    <div className="memory-connection-picker">
      <div>
        <UiSelect
          label={t('desktop.graph.from')}
          value={value.from}
          options={options.map((item) => ({ ...item, disabled: item.value === value.to }))}
          onChange={(from) => onChange({ ...value, from })}
        />
        <UiSelect
          label={t('desktop.graph.to')}
          value={value.to}
          options={options.map((item) => ({ ...item, disabled: item.value === value.from }))}
          onChange={(to) => onChange({ ...value, to })}
        />
      </div>
      <UiSwitch
        type="button"
        role="switch"
        size="sm"
        aria-label={proposals}
        checked={value.includeProposals}
        onClick={() => onChange({ ...value, includeProposals: !value.includeProposals })}
      >
        {proposals}
      </UiSwitch>
      <strong role="status">
        {!value.from || !value.to
          ? t('desktop.graph.choosePair')
          : count
            ? t('desktop.graph.traceLength', { count })
            : t('desktop.graph.disconnected')}
      </strong>
    </div>
  );
}
