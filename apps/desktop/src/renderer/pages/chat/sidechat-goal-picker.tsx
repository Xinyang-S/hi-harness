import { useState } from 'react';
import { Button } from '@heroui/react/button';
import { Checkbox } from '@heroui/react/checkbox';
import { t } from '../../i18n/locale.js';
import { Drawer } from '../../ui/components.js';
import {
  goalDescriptionLimit,
  selectedPassages,
  type SidechatGoalSource,
} from './sidechat-goal.js';
import './sidechat-goal.css';

export function SidechatGoalPicker({
  source,
  onClose,
  onReview,
}: {
  source: SidechatGoalSource;
  onClose(): void;
  onReview(description: string): void;
}) {
  const [selected, setSelected] = useState(new Set<number>());
  const text = selectedPassages(source, selected);
  const tooLong = text.length > goalDescriptionLimit;
  return (
    <Drawer
      title={t('sidechat.goal.choose')}
      placement="center"
      className="sidechat-goal-picker"
      onClose={onClose}
    >
      <div className="sidechat-goal-context">
        <strong>{source.title}</strong>
        <p>{t('sidechat.goal.scope')}</p>
        {source.partial && <p>{t('sidechat.goal.partial')}</p>}
      </div>
      <div className="sidechat-goal-passages" role="group" aria-label={t('sidechat.goal.reply')}>
        {source.passages.map((passage, index) => (
          <Checkbox
            key={index}
            isSelected={selected.has(index)}
            aria-label={passage}
            onChange={(checked) =>
              setSelected((previous) => {
                const next = new Set(previous);
                if (checked) next.add(index);
                else next.delete(index);
                return next;
              })
            }
          >
            <Checkbox.Content className="sidechat-goal-passage">
              <Checkbox.Control>
                <Checkbox.Indicator />
              </Checkbox.Control>
              <span dir="auto">{passage}</span>
            </Checkbox.Content>
          </Checkbox>
        ))}
      </div>
      <div className="sidechat-goal-footer">
        <span role="status" data-over-limit={tooLong}>
          {tooLong
            ? t('sidechat.goal.overLimit', { count: String(text.length - goalDescriptionLimit) })
            : t('sidechat.goal.count', {
                count: String(selected.size),
                length: String(text.length),
                limit: String(goalDescriptionLimit),
              })}
        </span>
        <Button type="button" variant="ghost" onPress={onClose}>
          {t('desktop.action.cancel')}
        </Button>
        <Button
          type="button"
          variant="primary"
          className="pill primary"
          isDisabled={!text || tooLong}
          onPress={() => onReview(text)}
        >
          {t('sidechat.goal.review')}
        </Button>
      </div>
    </Drawer>
  );
}
