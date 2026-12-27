import type { SkillSummary } from '@hi-harness/client-sdk';
import { t } from '../../i18n/locale.js';

export function skillDescription(skill: SkillSummary) {
  if (skill.source === 'builtin' && skill.name === 'hh-goal')
    return t('settings.skills.goalSkillDescription');
  if (skill.source === 'builtin' && skill.name === 'hh-theme-builder')
    return t('settings.skills.themeBuilderDescription');
  if (skill.source === 'builtin' && skill.name === 'hh-troubleshoot')
    return t('settings.skills.troubleshootSkillDescription');
  return skill.description;
}
