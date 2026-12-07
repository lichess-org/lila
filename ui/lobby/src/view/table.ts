import { bind, hl } from 'lib/view';

import type LobbyController from '@/ctrl';

type GameType = 'friend' | 'ai';
type ButtonInfo = { gameType: GameType; label: string; disabled?: boolean };

export default function table(ctrl: LobbyController) {
  const hasOngoingRealTimeGame = ctrl.hasOngoingRealTimeGame(true);
  const lobbyButtons: ButtonInfo[] = [
    {
      gameType: 'friend',
      label: i18n.site.challengeAFriend,
      disabled: hasOngoingRealTimeGame,
    },
    {
      gameType: 'ai',
      label: i18n.site.playAgainstComputer,
      disabled: hasOngoingRealTimeGame,
    },
  ];

  return hl('div.lobby__table', [
    hl('div.lobby__start', [site.blindMode && hl('h2', i18n.site.play), lobbyButtons.map(makeLobbyButton)]),
  ]);

  function makeLobbyButton({ gameType, label, disabled }: ButtonInfo) {
    return hl(
      `button.button.button-metal.lobby__start__button.lobby__start__button--${gameType}`,
      {
        class: { disabled: !!disabled },
        attrs: { type: 'button', 'aria-disabled': disabled ? 'true' : 'false' },
        hook: disabled
          ? {}
          : bind(
              'click',
              () => ctrl.setupCtrl.openModal(gameType),
              ctrl.redraw,
            ),
      },
      label,
    );
  }
}
