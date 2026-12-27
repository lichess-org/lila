import { h, type VNode } from 'snabbdom';

const SVG_NS = 'http://www.w3.org/2000/svg';

export const svgIcon = (name: string): VNode => svgUse(site.asset.url(`images/icons/${name}.svg`));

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
