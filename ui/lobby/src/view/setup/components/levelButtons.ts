import { h } from 'snabbdom';

import { taktikonBots } from 'lib/taktikonBots';
import { radioGroup } from 'lib/view/radio';

import type SetupController from '@/setupCtrl';

const botCard = (bot: (typeof taktikonBots)[number]) =>
  h('div.bot-card', [
    h('img.bot-avatar', {
      attrs: {
        src: site.asset.url(`images/bots/${bot.avatar ?? `${bot.id}.svg`}`),
        alt: '',
        loading: 'lazy',
      },
    }),
    h('span.bot-name', bot.name),
    h('span.bot-strength', bot.strength),
    h('span.bot-desc', bot.desc),
  ]);

export const levelButtons = ({ aiLevel }: SetupController) => {
  return h('div.config-group.bot-picker', [
    h('div.label', 'Выбери соперника'),
    radioGroup({
      name: 'sf-level',
      active: aiLevel().toString(),
      onChange: key => aiLevel(parseInt(key)),
      attrs: { class: 'bot-grid' },
      buttons: taktikonBots.map(bot => ({
        key: bot.level.toString(),
        content: botCard(bot),
      })),
    }),
  ]);
};
