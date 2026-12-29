import { transform } from 'esbuild';
import cps from 'node:child_process';
import fs from 'node:fs';
import { join } from 'node:path';
import pc from 'picocolors';

import { shallowSort, isContained } from './algo.ts';
import { jsLogger } from './console.ts';
import { env } from './env.ts';
import { getHash } from './parse.ts';

const manifest = {
  i18n: {} as Manifest,
  js: {} as Manifest,
  css: {} as Manifest,
  hashed: {} as Manifest,
  dirty: false,
};
let writeTimer: NodeJS.Timeout;

type SplitAsset = { hash?: string; path?: string; imports?: string[]; inline?: string; omit?: boolean };
type ManifestEntry = [name: string, asset: SplitAsset];

export type Manifest = Record<string, SplitAsset>;
export type ManifestUpdate = Partial<Omit<typeof manifest, 'dirty'>>;

export function stopManifest(clear = false): void {
  clearTimeout(writeTimer);
  if (clear) {
    manifest.i18n = {};
    manifest.js = {};
    manifest.css = {};
    manifest.hashed = {};
    manifest.dirty = false;
  }
}

export function updateManifest(update: ManifestUpdate = {}): void {
  for (const [key, partial] of Object.entries(update) as [keyof ManifestUpdate, Manifest][]) {
    const full = manifest[key];
    if (isContained(full, partial)) continue;
    for (const [name, entry] of Object.entries(partial)) {
      full[name] = shallowSort({ ...full[name], ...entry });
    }
    manifest[key] = shallowSort(full);
    manifest.dirty = true;
  }
  if (manifest.dirty) {
    clearTimeout(writeTimer);
    writeTimer = setTimeout(writeManifest, env.watch && !env.startTime ? 750 : 0);
  }
}

async function writeManifest() {
  if (!env.buildOk()) return;

  const jsEntries = Object.entries(manifest.js).filter(([name]) => !/lib\.[A-Z0-9]{8}/.test(name));
  const cssEntries = Object.entries(manifest.css);
  const hashedEntries = Object.entries(manifest.hashed).filter(([, { omit }]) => !omit);
  const pathPrefixes = getClientPathPrefixes(hashedEntries);

  const clientJs: string[] = [
    'if (!window.site) window.site={};',
    'const s=window.site;',
    `s.info={commit:'${cps.execSync('git rev-parse -q HEAD', { encoding: 'utf-8' }).trim()}'};`,
    `s.debug=${env.debug};`,
    's.asset={loadEsm:(m,o)=>import(`/assets/compiled/${m}${s.manifest.js[m]?"."+s.manifest.js[m]:""}.js`)' +
      '.then(x=>(x.initModule||x.default)(o.init))};',
    // a light version of loadEsm for embeds. on pages this will be overwritten by site.js
    `const pathPrefixes=${JSON.stringify(pathPrefixes)},unpack=(data)=>{const map={};let cursor=0;while(cursor<data.length){const delimiter=data.indexOf(':',cursor),keyLength=parseInt(data.slice(cursor,delimiter),36),start=delimiter+1,end=start+keyLength,storedKey=data.slice(start,end),hashDelimiter=data.indexOf(':',end),hashLength=parseInt(data.slice(end,hashDelimiter),36),valueStart=hashDelimiter+1;let key=storedKey;if(key[0]==='~'){if(key[1]==='~')key=key.slice(1);else{const prefixEnd=key.indexOf(':',1);key=pathPrefixes[parseInt(key.slice(1,prefixEnd),36)]+key.slice(prefixEnd+1)}}map[key]=data.slice(valueStart,valueStart+hashLength);cursor=valueStart+hashLength}return map};`,
  ];

  if (env.remoteLog) clientJs.push(await jsLogger());

  clientJs.push(
    `s.manifest={css:unpack(${packClientManifestEntries(cssEntries)}),js:unpack(${packClientManifestEntries(jsEntries)}),hashed:unpack(${packClientManifestEntries(hashedEntries, pathPrefixes)})};`,
  );

  const hashable = clientJs.join('\n');
  const hash = getHash(hashable);

  const clientManifest = hashable + `\ns.info.date='${new Date().toISOString().split('.')[0] + '+00:00'}';\n`;
  const serverManifest = JSON.stringify(
    {
      js: compactSeverManifestEntries({ manifest: { hash }, ...manifest.js, ...manifest.i18n }),
      css: compactSeverManifestEntries(manifest.css),
      hashed: compactSeverManifestEntries(manifest.hashed),
    },
    null,
    env.prod ? undefined : 2,
  );
  const minifiedClientManifest = (await transform(clientManifest, { minify: true, loader: 'js' })).code;
  await Promise.all([
    fs.promises.writeFile(join(env.jsOutDir, `manifest.${hash}.js`), minifiedClientManifest),
    fs.promises.writeFile(join(env.jsOutDir, `manifest.json`), serverManifest),
  ]);
  manifest.dirty = false;
  const serverHash = getHash(serverManifest);
  env.log(
    `'${pc.cyan(`public/compiled/manifest.${hash}.js`)}', '${pc.cyan(`public/compiled/manifest.json`)}' ${pc.gray(serverHash)} ${pc.gray(`(${(Buffer.byteLength(minifiedClientManifest) / 1024).toFixed(1)} KB)`)}`,
    'manifest',
  );
}

function compactSeverManifestEntries(manifest: Manifest): Record<string, SplitAsset | string> {
  const compacted: Record<string, SplitAsset | string> = {};
  for (const [key, info] of Object.entries(manifest)) {
    const infoKeys = Object.keys(info);
    if (infoKeys.length === 1 && infoKeys[0] === 'hash') compacted[key] = info.hash!;
    else compacted[key] = info;
  }
  return compacted;
}

function getClientPathPrefixes(entries: ManifestEntry[]): string[] {
  const counts = new Map<string, number>();
  const used = new Set<string>();

  for (const [name] of entries) {
    for (const { index } of name.matchAll(/\//g)) {
      const prefix = name.slice(0, index + 1);
      counts.set(prefix, (counts.get(prefix) ?? 0) + 1);
    }
  }

  for (const [name] of entries) {
    for (let end = name.length; end > 0;) {
      end = name.lastIndexOf('/', end - 1);
      if (end < 0) break;
      const prefix = name.slice(0, end + 1);
      if ((counts.get(prefix) ?? 0) < 2) continue;
      used.add(prefix);
      break;
    }
  }

  return [...used].sort((a, b) => b.length - a.length || (a < b ? -1 : Number(a > b)));
}

function packClientManifestEntries(entries: ManifestEntry[], prefixes: string[] = []): string {
  const frame = (value: string) => `${value.length.toString(36)}:${value}`;

  return JSON.stringify(
    entries
      .map(([name, { hash }]) => {
        const index = prefixes.findIndex(prefix => name.startsWith(prefix));
        const prefix = prefixes[index];
        const encoded = prefix
          ? `~${index.toString(36)}:${name.slice(prefix.length)}`
          : name.replace(/^~/, '~~');

        return frame(encoded) + frame(String(hash));
      })
      .join(''),
  );
}
