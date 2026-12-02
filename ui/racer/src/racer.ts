import { attributesModule, classModule, init, propsModule, styleModule } from 'snabbdom';

import menuHover from 'lib/menuHover';
import { mountApp } from 'lib/view';

import RacerCtrl from './ctrl';
import type { RacerOpts } from './interfaces';

const patch = init([classModule, attributesModule, propsModule, styleModule]);

import { initChessgroundFactory } from 'lib/chessgroundFactory';

import view from './view/main';

export async function initModule(opts: RacerOpts): Promise<void> {
  await Promise.all([site.asset.loadPieces, initChessgroundFactory()]);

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
