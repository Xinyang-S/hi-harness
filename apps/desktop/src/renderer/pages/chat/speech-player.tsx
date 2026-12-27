import { Button } from '@heroui/react/button';
import { t } from '../../i18n/locale.js';
import { UiSelect } from '../../ui/ui-select.js';
import { speechRates, type SpeechPosition } from './speech-playback.js';
import './speech-player.css';

export type SpeechProgress = {
  part: number;
  total: number;
  rate: number;
  position?: SpeechPosition;
};
const speeds = speechRates.map((rate) => ({ value: String(rate), label: rate + '×' }));
function clock(seconds: number) {
  return Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
}

export function SpeechPlayer({
  progress,
  onToggle,
  onSeek,
  onRate,
  onStop,
}: {
  progress: SpeechProgress;
  onToggle(): void;
  onSeek(seconds: number): void;
  onRate(rate: number): void;
  onStop(): void;
}) {
  const { position, part, total, rate } = progress;
  const label = t('desktop.speech.part', { part, total });
  const time = position?.duration ? clock(position.seconds) + ' / ' + clock(position.duration) : '';
  return (
    <div className="speech-player" role="group" aria-label={t('desktop.speech.read')}>
      <div className="speech-player-controls">
        <span role="status">
          {total > 1 && label}
          {!position && (
            <span
              className="speech-loading-indicator"
              aria-label={t('desktop.speech.preparingAudio')}
              role="img"
            />
          )}
        </span>
        {position && (
          <Button type="button" size="sm" variant="secondary" className="pill" onPress={onToggle}>
            {t(position.paused ? 'desktop.speech.resume' : 'desktop.speech.pause')}
          </Button>
        )}
        <UiSelect
          appearance="compact"
          label={t('desktop.speech.speed')}
          value={String(rate)}
          options={speeds}
          onChange={(value) => onRate(Number(value))}
        />
        <Button type="button" size="sm" variant="secondary" className="pill" onPress={onStop}>
          {t('desktop.speech.stopReading')}
        </Button>
      </div>
      {position && time && (
        <div className="speech-player-track">
          <input
            type="range"
            min="0"
            max={position.duration}
            step="0.1"
            value={position.seconds}
            aria-label={t('desktop.speech.seek', { part, total })}
            aria-valuetext={time}
            onChange={(event) => onSeek(event.currentTarget.valueAsNumber)}
          />
          <span>{time}</span>
        </div>
      )}
    </div>
  );
}
