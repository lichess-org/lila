import { attributesModule, classModule, init, propsModule, styleModule } from 'snabbdom';

import menuHover from 'lib/menuHover';
import { mountApp } from 'lib/view';

import RacerCtrl from './ctrl';
import type { RacerOpts } from './interfaces';

const patch = init([classModule, attributesModule, propsModule, styleModule]);

import view from './view/main';

export async function initModule(opts: RacerOpts) {
  if (opts.data.race.practice) {
    const navigation = performance
      .getEntries()
      .find((entry): entry is PerformanceNavigationTiming => entry.entryType === 'navigation');

    if (navigation?.type === 'reload') {
      window.location.replace(window.location.pathname.replace(/\/racer\/[^/]+$/, '/racer'));
      return;
    }
  }

  await site.asset.loadPieces;
  const element = document.querySelector('.racer-app') as HTMLElement;

  mountApp({
    el: element,
    patch,
    makeCtrl: redraw => new RacerCtrl(opts, redraw),
    view,
  });

  menuHover();
  $('script').remove();
}
