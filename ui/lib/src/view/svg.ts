import { h, type VNode } from 'snabbdom';

const SVG_NS = 'http://www.w3.org/2000/svg';

export function svgUse(src: string, id: string, color?: string): VNode {
  return h(
    'svg',
    {
      ns: SVG_NS,
      attrs: {
        width: '1em',
        height: '1em',
        'aria-hidden': 'true',
        focusable: 'false',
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
