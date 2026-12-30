import fs from 'node:fs';
import { relative, join, resolve, basename } from 'node:path';
import pc from 'picocolors';

import { isEquivalent } from './algo.ts';
import { env, type Package } from './env.ts';
import { type Manifest, updateManifest } from './manifest.ts';
import { isClose, getHash } from './parse.ts';
import { makeTask } from './task.ts';

export async function hash(): Promise<void> {
  if (!env.begin('hash')) return;
  const hashed: Manifest = {};
  const withClient: { globs: string[] } = { globs: [] };
  const serverOnly: { globs: string[] } = { globs: [] };
  const hashRuns: { globs: string[]; omit: boolean; catalog?: string; pkg?: Package }[] = [];

  for (const [pkg, { path, catalog, omit }] of env.tasks('hash')) {
    if (catalog) hashRuns.push({ globs: [path], catalog, pkg, omit: omit ?? true });
    else if (omit) serverOnly.globs.push(path);
    else withClient.globs.push(path);
    hashLog(path, '', pkg?.name);
  }
  if (withClient.globs.length) hashRuns.push({ globs: withClient.globs, omit: false });
  if (serverOnly.globs.length) hashRuns.push({ globs: serverOnly.globs, omit: true });

  await fs.promises.mkdir(env.hashOutDir).catch(() => {});
  const symlinkHashes = await symlinkTargetHashes();
  await Promise.all(
    hashRuns.map(({ globs, catalog, omit, pkg }) =>
      makeTask({
        pkg,
        ctx: 'hash',
        debounce: 300,
        root: env.rootDir,
        includes: globs.map(path => ({ cwd: env.rootDir, path })),
        execute: async (files, fullList) => {
          const shouldLog = !isEquivalent(files, fullList);
          await Promise.all(
            files.map(async src => {
              const name = relative(env.outDir, src);
              const hash =
                symlinkHashes[name] && !(await isLinkStale(hashedBasename(name, symlinkHashes[name])))
                  ? symlinkHashes[name]
                  : await hashAndLink(name);
              hashed[name] = omit ? { hash, omit } : { hash };
              if (shouldLog) hashLog(src, hashedBasename(name, hash), pkg?.name);
            }),
          );
          if (catalog && pkg?.root) {
            const replacements: Record<string, string> = {};
            for (const src of fullList.map(f => relative(env.outDir, f))) {
              replacements[src] = `hashed/${hashedBasename(src, hashed[src].hash!)}`;
            }
            const { name, hash } = await replaceAllWithHashUrls(catalog, replacements);
            hashed[name] = { hash };
            if (shouldLog) hashLog(name, hashedBasename(name, hash), pkg.name);
          }
          updateManifest({ hashed });
        },
      }),
    ),
  );
  await inlineSvgIconsTask();
}

async function inlineSvgIconsTask() {
  return makeTask({
    key: 'inlineSvgIcons',
    ctx: 'hash',
    root: env.rootDir,
    includes: [{ cwd: env.rootDir, path: 'public/images/icons/*.svg' }],
    execute: async (_, files) => {
      const svgIcons: Record<string, { viewBox: string; contents: string }> = {};
      await Promise.all(
        [...files].sort().map(async file => {
          const source = await fs.promises.readFile(join(env.rootDir, file), 'utf8');
          const root = source.match(/^<svg\b([^>]*)>([\s\S]*)<\/svg>\s*$/);
          if (!root) throw new Error(`Invalid SVG icon source: ${file}`);
          if (!/\sid=(["'])icon\1/.test(root[1])) return;

          const viewBox = root[1].match(/\sviewBox=(["'])(.*?)\1/);
          if (!viewBox) throw new Error(`SVG icon has no viewBox: ${file}`);

          svgIcons[basename(file, '.svg')] = {
            viewBox: viewBox[2],
            contents: root[2],
          };
        }),
      );
      updateManifest({ svgIcons });
    },
  });
}

export async function symlinkTargetHashes(newLinks?: string[]) {
  const targetHashes: Record<string, string> = {};
  if (newLinks?.length === 0) return targetHashes;

  await fs.promises.readdir(env.hashOutDir).then(files =>
    Promise.all(
      files.map(async symlink => {
        const [, hash] = symlink.match(/^.+\.([0-9a-f]{8})(?:\.[^\.]*)?$/) ?? [];
        if (!hash || (newLinks && !newLinks.some(l => l.endsWith(symlink)))) return;
        const absSymlink = join(env.hashOutDir, symlink);
        try {
          const [target, stale] = await Promise.all([fs.promises.readlink(absSymlink), isLinkStale(symlink)]);
          if (!stale) targetHashes[relative(env.outDir, resolve(env.hashOutDir, target))] = hash;
        } catch {}
      }),
    ),
  );
  return targetHashes;
}

export function hashedBasename(path: string, hash: string) {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const extPos = name.lastIndexOf('.');
  return extPos === -1 ? `${name}.${hash}` : `${name.slice(0, extPos)}.${hash}${name.slice(extPos)}`;
}

async function isLinkStale(symlink: string) {
  const absSymlink = join(env.hashOutDir, symlink);
  const [{ mtimeMs: linkMs }, { mtimeMs: targetMs }] = await Promise.all([
    fs.promises.lstat(absSymlink),
    fs.promises.stat(absSymlink),
  ]);
  return !isClose(linkMs, targetMs);
}

async function replaceAllWithHashUrls(name: string, files: Record<string, string>) {
  const result = Object.entries(files).reduce(
    (data, [from, to]) => data.replaceAll(from, to),
    await fs.promises.readFile(name, 'utf8'),
  );
  const hash = getHash(result);
  await fs.promises.writeFile(join(env.hashOutDir, hashedBasename(name, hash)), result);
  return { name: relative(env.outDir, name), hash };
}

async function hashAndLink(name: string) {
  const src = join(env.outDir, name);
  const [content, { mtime }] = await Promise.all([fs.promises.readFile(src), fs.promises.stat(src)]);
  const hash = getHash(content);
  const link = join(env.hashOutDir, hashedBasename(name, hash));
  await fs.promises.symlink(relative(env.outDir, name), link).catch(() => {});
  await fs.promises.lutimes(link, mtime, mtime);
  return hash;
}

const hashLog = (src: string, hashName: string, pkgName?: string): void =>
  env.log(
    `${pkgName ? pc.gray(pkgName) + ' ' : ''}'${pc.cyan(src)}' -> '${pc.cyan(join('public', 'hashed', hashName))}'`,
    'hash',
  );
