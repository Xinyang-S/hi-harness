import { useEffect, useMemo, useState } from 'react';
import type { PetCatalogItem, PetAction } from '@hi-harness/contracts';
import { t } from '../../i18n/locale.js';
import { UiSelect } from '../../ui/ui-select.js';
import { PetFrame } from './pet-sprite.js';
import { petTimeline, stepAt } from './pet-timeline.js';
import './pet-frame-inspector.css';

function sequenceLabel(value: number) {
  return value === 0
    ? t('settings.petSteps.primary')
    : t('settings.petSteps.variant', { number: value });
}

export function PetFrameInspector({
  item,
  source,
  action,
  onError,
}: {
  item: PetCatalogItem;
  source?: string | ((path: string) => string);
  action: PetAction;
  onError(): void;
}) {
  const [choice, setChoice] = useState<number>();
  const [position, setPosition] = useState(0);
  const [playing, setPlaying] = useState(false);
  const timeline = useMemo(
    () => petTimeline(item.definition!, action, choice),
    [item, action, choice],
  );
  const { total, steps, count, index, selection, atlas } = timeline;
  const step = steps[position]!;
  const last = steps.length - 1;
  const label = t('settings.petSteps.position', {
    position: position + 1,
    count: steps.length,
    duration: step.duration,
  });
  function seek(value: number) {
    setPlaying(false);
    setPosition(value);
  }
  useEffect(() => {
    if (!playing) return;
    const started = performance.now();
    let timer: ReturnType<typeof setTimeout>;
    const stop = () => setPlaying(false);
    function show() {
      const elapsed = performance.now() - started;
      const next = stepAt(timeline, elapsed);
      setPosition(next);
      if (elapsed >= timeline.total || document.hidden) {
        stop();
        return;
      }
      timer = setTimeout(show, Math.ceil(timeline.steps[next]!.end - elapsed));
    }
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    if (motion.matches) {
      stop();
      return;
    }
    motion.addEventListener('change', stop);
    document.addEventListener('visibilitychange', stop);
    show();
    return () => {
      clearTimeout(timer);
      motion.removeEventListener('change', stop);
      document.removeEventListener('visibilitychange', stop);
    };
  }, [playing, timeline]);

  return (
    <>
      <div className="pet-preview-stage">
        <PetFrame
          key={atlas}
          item={item}
          {...(source ? { source } : {})}
          frame={step.frame}
          atlas={atlas}
          onError={onError}
        />
      </div>
      <div className="pet-inspector">
        {timeline.usesWorking && <span>{t('settings.petSteps.working')}</span>}
        {count > 1 && (
          <>
            <UiSelect
              label={t('settings.petSteps.sequence')}
              value={String(index)}
              options={Array.from({ length: count }, (_, i) => ({
                value: String(i),
                label: sequenceLabel(i),
              }))}
              onChange={(value) => {
                seek(0);
                setChoice(Number(value));
              }}
            />
            <span>
              {selection === 'random'
                ? t('settings.petSteps.random')
                : t('settings.petSteps.fixed', { sequence: sequenceLabel(selection) })}
            </span>
          </>
        )}
        <div className="pet-step-summary">
          <strong>{label}</strong>
          <span>{t('settings.petSteps.timing', { start: step.start, end: step.end, total })}</span>
        </div>
        <div className="pet-step-controls">
          <button
            type="button"
            className="pill"
            disabled={position === 0}
            onClick={() => seek(position - 1)}
          >
            {t('settings.petSteps.previous')}
          </button>
          <input
            type="range"
            min="0"
            max={last}
            step="1"
            value={position}
            disabled={last === 0}
            aria-label={t('settings.petSteps.scrub')}
            aria-valuetext={label}
            onChange={(event) => seek(event.currentTarget.valueAsNumber)}
          />
          <button
            type="button"
            className="pill"
            disabled={position === last}
            onClick={() => seek(position + 1)}
          >
            {t('settings.petSteps.next')}
          </button>
        </div>
        <div className="pet-step-source">
          <code>
            {atlas} · {t('settings.petSteps.frame', { frame: step.frame })}
          </code>
          {last > 0 && (
            <button
              type="button"
              className="pill"
              onClick={() => {
                if (!playing) setPosition(0);
                setPlaying(!playing);
              }}
            >
              {t(playing ? 'settings.petSteps.stop' : 'settings.petSteps.play')}
            </button>
          )}
        </div>
      </div>
    </>
  );
}
