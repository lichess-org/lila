import { h, type VNode } from 'snabbdom';

const SVG_NS = 'http://www.w3.org/2000/svg';

export const svgIcon = (name: string): VNode => {
  const icon = site.manifest.svgIcons?.[name];
  if (!icon) throw new Error(`Missing inline SVG icon: ${name}`);

  const setContents = (vnode: VNode) => {
    const svg = vnode.elm as SVGSVGElement;
    if (svg.innerHTML !== icon.contents) svg.innerHTML = icon.contents;
  };

  return h('svg', {
    ns: SVG_NS,
    attrs: {
      viewBox: icon.viewBox,
      width: '1em',
      height: '1em',
      style: 'outline: none',
      'aria-hidden': 'true',
      tabindex: '-1',
    },
    hook: {
      insert: setContents,
      postpatch: (_, vnode) => setContents(vnode),
    },
  });
};

export function svgUse(src: string, color?: string, id = 'icon'): VNode {
  return h(
    'svg',
    {
      ns: SVG_NS,
      attrs: {
        width: '1em',
        height: '1em',
        style: 'outline: none',
        'aria-hidden': 'true',
        tabindex: '-1',
        ...(color ? { color } : {}),
      },
    },
    [
      h('use', {
        ns: SVG_NS,
        attrs: { href: `${src}#${id}`, width: '100%', height: '100%' },
      }),
    ],
  );
}
