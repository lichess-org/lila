import { transform } from 'esbuild';
import fg from 'fast-glob';
import fs from 'node:fs';
import { join, basename } from 'node:path';

import { zip } from './algo.ts';
import { env } from './env.ts';
import { type Manifest, updateManifest } from './manifest.ts';
import { readable, isClose, getHash } from './parse.ts';
import { makeTask } from './task.ts';

type PluralMode = 'zero' | 'one' | 'two' | 'few' | 'many' | 'other';
type Plural = Record<PluralMode, string>;
type Dict = Map<string, string | Plural>;

const formatStringRe = /%(?:[\d]\$)?s/;

let dicts = new Map<string, Dict>();
let locales: string[];
let cats: string[];

export const i18nTypingsReady = Promise.withResolvers<void>();

export function i18n(): Promise<void | string> {
  if (!env.begin('i18n')) {
    i18nTypingsReady.resolve();
    return i18nTypingsReady.promise;
  }

  return makeTask({
    includes: [
      { cwd: env.i18nSrcDir, path: '*.xml' },
      { cwd: env.i18nDestDir, path: '**/*.xml' },
    ],
    ctx: 'i18n',
    debounce: 500,
    execute: async () => {
      env.log(`Building`, 'i18n');
      [locales, cats] = (
        await Promise.all([
          fg.glob('*.xml', { cwd: join(env.i18nDestDir, 'site') }),
          fg.glob('*.xml', { cwd: env.i18nSrcDir }),
        ])
      ).map(list => list.map(x => x.split('.')[0]));
      await Promise.allSettled(cats.map(async cat => fs.promises.mkdir(join(env.i18nDestDir, cat))));
      await compileTypings().finally(i18nTypingsReady.resolve);
      await compileJavascripts();
      await i18nManifest();
    },
  });
}

async function compileTypings(): Promise<void> {
  const typingsPathname = join(env.typesDir, 'lichess', `i18n.d.ts`);
  const [tstat, catStats] = await Promise.all([
    fs.promises.stat(typingsPathname).catch(() => undefined),
    Promise.all(cats.map(cat => updated(cat))),
    fs.promises.mkdir(env.i18nJsDir).catch(() => {}),
  ]);
  if (tstat && !catStats.some(Boolean)) return;

  dicts = new Map(
    zip(
      cats,
      await Promise.all(
        cats.map(d => fs.promises.readFile(join(env.i18nSrcDir, `${d}.xml`), 'utf8').then(parseXml)),
      ),
    ),
  );
  const typingsContent =
    tsPrelude +
    [...dicts]
      .map(
        ([cat, dict]) =>
          `  ${cat}: {\n` +
          [...dict.entries()]
            .map(([k, v]) => {
              if (!/^[A-Za-z_]\w*$/.test(k)) k = `'${k}'`;
              const tpe =
                typeof v !== 'string' ? 'I18nPlural' : formatStringRe.test(v) ? 'I18nFormat' : 'string';
              const comment = typeof v === 'string' ? v.split('\n')[0] : v['other']?.split('\n')[0];
              return `    /** ${comment} */\n    ${k}: ${tpe};`;
            })
            .join('\n') +
          '\n  };\n',
      )
      .join('') +
    '}\n';
  if ((await fs.promises.readFile(typingsPathname, 'utf8').catch(() => '')) === typingsContent) return;

  await fs.promises.writeFile(typingsPathname, typingsContent);
  const histat = catStats.reduce((a, b) => (a && b && a.mtimeMs - b.mtimeMs > 2 ? a : b), tstat || false);
  if (histat) await fs.promises.utimes(typingsPathname, histat.mtime, histat.mtime);
}

function compileJavascripts(): Promise<void[]> {
  return Promise.all(
    cats.map(async cat => {
      const u = await updated(cat);
      if (u) await writeJavascript(cat, undefined, u);
      for (const locale of locales) {
        const xstat = await updated(cat, locale);
        if (u || xstat) await writeJavascript(cat, locale, xstat);
      }
    }),
  );
}

async function writeJavascript(cat: string, locale?: string, xstat: fs.Stats | false = false) {
  if (!dicts.has(cat))
    dicts.set(cat, await fs.promises.readFile(join(env.i18nSrcDir, `${cat}.xml`), 'utf8').then(parseXml));

  const localeSpecific = locale
    ? await fs.promises
        .readFile(join(env.i18nDestDir, cat, `${locale}.xml`), 'utf-8')
        .catch(() => '')
        .then(parseXml)
    : new Map<string, string | Plural>();

  const translations = new Map([...dicts.get(cat)!, ...localeSpecific]);
  const lang = locale?.split('-')[0];
  const jsInit =
    cat !== 'site'
      ? ''
      : 'window.i18n={quantity:' +
        (jsQuantity.find(({ l }) => l.includes(lang ?? ''))?.q ?? `o=>o==1?'one':'other'`) +
        '};';
  if (!jsInit && locale && !localeSpecific.size) return;
  const code =
    jsPrelude +
    jsInit +
    `let i=window.i18n.${cat}={};` +
    [...translations]
      .map(
        ([k, v]) =>
          `i['${k}']=` +
          (typeof v !== 'string'
            ? `p(${JSON.stringify(v)})`
            : formatStringRe.test(v)
              ? `s(${JSON.stringify(v)})`
              : JSON.stringify(v)),
      )
      .join(';') +
    '})()';

  const filename = join(env.i18nJsDir, `${cat}.${locale ?? 'en-GB'}.js`);
  await fs.promises.writeFile(filename, code);

  if (!xstat) return;
  return fs.promises.utimes(filename, xstat.mtime, xstat.mtime);
}

async function updated(cat: string, locale?: string): Promise<fs.Stats | false> {
  const xmlPath = locale ? join(env.i18nDestDir, cat, `${locale}.xml`) : join(env.i18nSrcDir, `${cat}.xml`);
  const jsPath = join(env.i18nJsDir, `${cat}.${locale ?? 'en-GB'}.js`);
  const [xml, js] = await Promise.allSettled([fs.promises.stat(xmlPath), fs.promises.stat(jsPath)]);
  return xml.status === 'rejected' ||
    (js.status !== 'rejected' && isClose(xml.value.mtimeMs, js.value.mtimeMs))
    ? false
    : xml.value.size > 64 && xml.value;
}

// translation/ XML is flat: <string> and <plurals><item>, text only, no CDATA. Parsing it
// by hand gives what fast-xml-parser gave (trimmed text, the five XML entities decoded,
// &#10; left as is) in half the time.
const xmlAttrs = '((?:[^>"]|"[^"]*")*)';
const xmlStringRe = new RegExp(`<string\\s${xmlAttrs}>([^<]*)</string>`, 'g');
const xmlPluralsRe = new RegExp(`<plurals\\s${xmlAttrs}>([\\s\\S]*?)</plurals>`, 'g');
const xmlItemRe = new RegExp(`<item\\s${xmlAttrs}>([^<]*)</item>`, 'g');
const xmlEntities: Record<string, string> = { apos: "'", gt: '>', lt: '<', quot: '"' };

function xmlAttr(attrs: string, name: string): string {
  const value = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attrs)?.[1];
  if (value === undefined) throw new Error(`no ${name} in <${attrs}>`);
  return value;
}

function xmlText(text: string): string {
  return text
    .trim()
    .replace(/&(apos|gt|lt|quot);/g, (_, entity: string) => xmlEntities[entity])
    .replaceAll('&amp;', '&')
    .replaceAll('\\"', '"')
    .replaceAll("\\'", "'");
}

function parseXml(xmlData: string): Map<string, string | Plural> {
  const i18nMap = new Map<string, string | Plural>();
  if (!xmlData) return i18nMap;

  xmlData = xmlData.replace(/<!--[\s\S]*?-->/g, '');
  for (const [, attrs, text] of xmlData.matchAll(xmlStringRe))
    i18nMap.set(xmlAttr(attrs, 'name'), xmlText(text));
  for (const [, attrs, items] of xmlData.matchAll(xmlPluralsRe)) {
    const group: Record<string, string> = {};
    for (const [, itemAttrs, text] of items.matchAll(xmlItemRe))
      group[xmlAttr(itemAttrs, 'quantity')] = xmlText(text);
    i18nMap.set(xmlAttr(attrs, 'name'), group as Plural);
  }
  return new Map([...i18nMap.entries()].sort(([a], [b]) => a.localeCompare(b, 'en')));
}

async function minify(js: string): Promise<string> {
  return (await transform(js, { minify: true, loader: 'js' })).code;
}

export async function i18nManifest(): Promise<void> {
  const i18n: Manifest = {};
  fs.mkdirSync(join(env.jsOutDir, 'i18n'), { recursive: true });

  await Promise.all(
    (await fg.glob('*.js', { cwd: env.i18nJsDir, absolute: true })).map(async file => {
      const name = basename(file, '.js');
      const content = await fs.promises.readFile(file, 'utf-8');
      const hash = getHash(content);
      const manifestPath = `i18n/${name}`;
      const destPath = join(env.jsOutDir, `${manifestPath}.${hash}.js`);
      i18n[manifestPath] = { hash };

      if (!(await readable(destPath))) await fs.promises.writeFile(destPath, content);
    }),
  );
  await Promise.all(
    ['en-GB', ...locales].map(async locale => {
      const content =
        ['window.site.manifest.i18n={'] +
        cats
          .map(cat => {
            const isCatalogLocalized = !!i18n[`i18n/${cat}.${locale}`];
            const safeLocale = isCatalogLocalized ? locale : 'en-GB';
            const hash = i18n[`i18n/${cat}.${safeLocale}`].hash;
            return `${cat}:'${safeLocale}.${hash}'`;
          })
          .join(',') +
        '}';
      const hash = getHash(content);
      const manifestPath = `i18n/${locale}`;
      const destPath = join(env.jsOutDir, `${manifestPath}.${hash}.js`);
      i18n[manifestPath] = { hash };
      if (!(await readable(destPath))) await fs.promises.writeFile(destPath, content);
    }),
  );
  updateManifest({ i18n });
}

const tsPrelude = `// Generated
interface I18nFormat {
  (...args: (string | number)[]): string; // formatted
  asArray: <T>(...args: T[]) => (T | string)[]; // vdom
}
interface I18nPlural {
  (quantity: number | string, ...args: (string | number)[]): string; // pluralSame
  asArray: <T>(quantity: number, ...args: T[]) => (T | string)[]; // vdomPlural / plural
}
interface I18n {
  /** global noarg key lookup */
  (key: string): string;
  quantity: (count: number) => 'zero' | 'one' | 'two' | 'few' | 'many' | 'other';\n\n`;

const jsPrelude =
  '"use strict";(function(){' +
  (await minify(
    // s(...) is the standard format function, p(...) is the plural format function.
    // both have an asArray method for vdom.
    `
    function p(t) {
      let r = (n, ...e) => l(o(t, n), n, ...e).join('');
      return (r.asArray = (n, ...e) => l(o(t, n), ...e)), r;
    }
    function s(t) {
      let r = (...n) => l(t, ...n).join('');
      return (r.asArray = (...n) => l(t, ...n)), r;
    }
    function o(t, n) {
      return t[i18n.quantity(n)] || t.other || t.one || '';
    }
    function l(t, ...r) {
      let n = t.split(/(%(?:\\d\\$)?s)/);
      if (r.length) {
        let e = n.indexOf('%s');
        if (e != -1) n[e] = r[0];
        else
          for (let i = 0; i < r.length; i++) {
            let s = n.indexOf('%' + (i + 1) + '$s');
            s != -1 && (n[s] = r[i]);
          }
      }
      return n;
    }`,
  ));

const jsQuantity = [
  {
    l: ['fr', 'ff', 'kab', 'co', 'ak', 'am', 'bh', 'fil', 'tl', 'guw', 'hi', 'ln', 'mg', 'nso', 'ti', 'wa'],
    q: `o=>o<=1?"one":"other"`, // french
  },
  {
    l: ['cs', 'sk'],
    q: `o=>1==o?"one":o>=2&&o<=4?"few":"other"`, // czech
  },
  {
    l: ['hr', 'ru', 'sr', 'uk', 'be', 'bs', 'sh', 'ry'], // balkan
    q: `o=>{const e=o%100,t=o%10;return 1==t&&11!=e?"one":t>=2&&t<=4&&!(e>=12&&e<=14)?"few":0==t||t>=5&&t<=9||e>=11&&e<=14?"many":"other"}`,
  },
  {
    l: ['lv'], // latvian
    q: `o=>0==o?"zero":o%10==1&&o%100!=11?"one":"other"`,
  },
  {
    l: ['lt'], // lithuanian
    q: `o=>{const e=o%100,t=o%10;return 1!=t||e>=11&&e<=19?t>=2&&t<=9&&!(e>=11&&e<=19)?"few":"other":"one"}`,
  },
  {
    l: ['pl'], // polish
    q: `o=>{const e=o%100,t=o%10;return 1==o?"one":t>=2&&t<=4&&!(e>=12&&e<=14)?"few":"other"}`,
  },
  {
    l: ['ro', 'mo'], // romanian
    q: `o=>{const e=o%100;return 1==o?"one":0==o||e>=1&&e<=19?"few":"other"}`,
  },
  {
    l: ['sl'], // slovenian
    q: `o=>{const e=o%100;return 1==e?"one":2==e?"two":e>=3&&e<=4?"few":"other"}`,
  },
  {
    l: ['ar'], // arabic
    q: `o=>{const e=o%100;return 0==o?"zero":1==o?"one":2==o?"two":e>=3&&e<=10?"few":e>=11&&e<=99?"many":"other"}`,
  },
  {
    l: ['mk'], // macedonian
    q: `o=>o%10==1&&11!=o?"one":"other"`,
  },
  {
    l: ['cy', 'br'], // welsh
    q: `o=>0==o?"zero":1==o?"one":2==o?"two":3==o?"few":6==o?"many":"other"`,
  },
  {
    l: ['mt'], // maltese
    q: `o=>{const e=o%100;return 1==o?"one":0==o||e>=2&&e<=10?"few":e>=11&&e<=19?"many":"other"}`,
  },
  {
    l: ['ga', 'se', 'sma', 'smi', 'smj', 'smn', 'sms'],
    q: `o=>1==o?"one":2==o?"two":"other"`,
  },
  {
    l: [
      'az',
      'bm',
      'fa',
      'ig',
      'hu',
      'ja',
      'kde',
      'kea',
      'ko',
      'my',
      'ses',
      'sg',
      'to',
      'tr',
      'vi',
      'wo',
      'yo',
      'zh',
      'bo',
      'dz',
      'id',
      'jv',
      'ka',
      'km',
      'kn',
      'ms',
      'th',
      'tp',
      'io',
      'ia',
    ],
    q: `o=>"other"`,
  },
];
