import cps from 'node:child_process';
import fs from 'node:fs';
import { join } from 'node:path';
import pc from 'picocolors';

import { shallowSort, isContained, isEquivalent } from './algo.ts';
import { jsLogger } from './console.ts';
import { env } from './env.ts';
import { getHash } from './parse.ts';

const manifest = {
  i18n: {} as Manifest,
  js: {} as Manifest,
  css: {} as Manifest,
  hashed: {} as Manifest,
  svgIcons: {} as Record<string, SvgIcon>,
  dirty: false,
};
let writeTimer: NodeJS.Timeout;

type SplitAsset = { hash?: string; path?: string; imports?: string[]; inline?: string; omit?: boolean };
type SvgIcon = { viewBox: string; contents: string };

export type Manifest = Record<string, SplitAsset>;
export type ManifestUpdate = Partial<Pick<typeof manifest, 'i18n' | 'js' | 'css' | 'hashed' | 'svgIcons'>>;

export function stopManifest(clear = false): void {
  clearTimeout(writeTimer);
  if (clear) {
    manifest.i18n = {};
    manifest.js = {};
    manifest.css = {};
    manifest.hashed = {};
    manifest.svgIcons = {};
    manifest.dirty = false;
  }
}

export function updateManifest(update: ManifestUpdate = {}): void {
  for (const key of ['i18n', 'js', 'css', 'hashed'] as const) {
    const partial = update[key];
    if (!partial) continue;
    const full = manifest[key];
    if (isContained(full, partial)) continue;
    for (const [name, entry] of Object.entries(partial)) {
      full[name] = shallowSort({ ...full[name], ...entry });
    }
    manifest[key] = shallowSort(full);
    manifest.dirty = true;
  }
  if (update.svgIcons && !isEquivalent(manifest.svgIcons, update.svgIcons)) {
    manifest.svgIcons = update.svgIcons;
    manifest.dirty = true;
  }
  if (manifest.dirty) {
    clearTimeout(writeTimer);
    writeTimer = setTimeout(writeManifest, env.watch && !env.startTime ? 750 : 0);
  }
}

async function writeManifest() {
  if (!env.buildOk()) return;

  const clientJs: string[] = [
    'if (!window.site) window.site={};',
    'const s=window.site;',
    `s.info={commit:'${cps.execSync('git rev-parse -q HEAD', { encoding: 'utf-8' }).trim()}'};`,
    `s.debug=${env.debug};`,
    's.asset={loadEsm:(m,o)=>import(`/assets/compiled/${m}${s.manifest.js[m]?"."+s.manifest.js[m]:""}.js`)' +
      '.then(x=>(x.initModule||x.default)(o.init))};',
    // a light version of loadEsm for embeds. on pages this will be overwritten by site.js
  ];
  if (env.remoteLog) clientJs.push(await jsLogger());

  const pairLine = ([name, info]: [string, SplitAsset]) => `'${name.replaceAll("'", "\\'")}':'${info.hash}'`;
  const jsLines = Object.entries(manifest.js)
    .filter(([name]) => !/lib\.[A-Z0-9]{8}/.test(name))
    .map(pairLine)
    .join(',');
  const cssLines = Object.entries(manifest.css).map(pairLine).join(',');
  const hashedLines = Object.entries(manifest.hashed)
    .filter(([, { omit }]) => !omit)
    .map(([name, { hash }]) => pairLine([name, { hash }]))
    .join(',');
  clientJs.push(
    `s.manifest={\ncss:{${cssLines}},\njs:{${jsLines}},\nhashed:{${hashedLines}},\nsvgIcons:${JSON.stringify(manifest.svgIcons)}\n};`,
  );

  const hashable = clientJs.join('\n');
  const hash = getHash(hashable);

  const clientManifest = hashable + `\ns.info.date='${new Date().toISOString().split('.')[0] + '+00:00'}';\n`;
  const serverManifest = JSON.stringify(
    {
      js: compactManifest({ manifest: { hash }, ...manifest.js, ...manifest.i18n }),
      css: compactManifest(manifest.css),
      hashed: compactManifest(manifest.hashed),
      svgIcons: manifest.svgIcons,
    },
    null,
    env.prod ? undefined : 2,
  );
  await Promise.all([
    fs.promises.writeFile(join(env.jsOutDir, `manifest.${hash}.js`), clientManifest),
    fs.promises.writeFile(join(env.jsOutDir, `manifest.json`), serverManifest),
  ]);
  manifest.dirty = false;
  const serverHash = getHash(serverManifest);
  env.log(
    `'${pc.cyan(`public/compiled/manifest.${hash}.js`)}', '${pc.cyan(`public/compiled/manifest.json`)}' ${pc.gray(serverHash)}`,
    'manifest',
  );
}

function compactManifest(manifest: Manifest): Record<string, SplitAsset | string> {
  const compacted: Record<string, SplitAsset | string> = {};
  for (const [key, info] of Object.entries(manifest)) {
    const infoKeys = Object.keys(info);
    if (infoKeys.length === 1 && infoKeys[0] === 'hash') compacted[key] = info.hash!;
    else compacted[key] = info;
  }
  return compacted;
}
