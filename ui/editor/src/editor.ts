import { init, attributesModule, eventListenersModule, classModule, propsModule } from 'snabbdom';

import { initChessgroundFactory } from 'lib/chessgroundFactory';
import menuHover from 'lib/menuHover';

import EditorCtrl from './ctrl';
import type { LichessEditor, Config } from './interfaces';
import view from './view';

const patch = init([classModule, attributesModule, propsModule, eventListenersModule]);

export type { LichessEditor } from './interfaces';

export async function initModule(config: Config): Promise<LichessEditor> {
  await initChessgroundFactory();
  const ctrl = new EditorCtrl(config, redraw);

  const el = config.el || document.getElementById('board-editor')!;

  el.replaceChildren();

  const inner = document.createElement('div');
  el.appendChild(inner);
  let vnode = patch(inner, view(ctrl));

  function redraw() {
    vnode = patch(vnode, view(ctrl));
  }

  menuHover();

  const pasteListener = (e: ClipboardEvent) => {
    const file = Array.from(e.clipboardData?.files || []).find(file => file.type.startsWith('image/'));
    if (file) {
      e.preventDefault();
      ctrl.loadFromImage(file);
    }
  };
  document.addEventListener('paste', pasteListener);

  // Embeds share this module, and their host page may have its own query string.
  if (!config.embed) {
    const imageUrl = new URLSearchParams(location.search).get('image');
    if (imageUrl) ctrl.loadFromImage(imageUrl);
  }

  return {
    getFen: ctrl.getFen.bind(ctrl),
    setFen: fen => ctrl.setFen(fen),
    setOrientation: ctrl.setOrientation.bind(ctrl),
    setVariant: ctrl.setVariant.bind(ctrl),
    close: () => document.removeEventListener('paste', pasteListener),
  };
}
