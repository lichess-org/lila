import * as xhr from 'lib/xhr';
import { readNdJson } from 'lib/xhr';

import { allModes, allRatings, allSpeeds, broadcastsSpeeds, type ExplorerConfigData } from './explorerConfig';
import type { ExplorerDb, OpeningData, TablebaseData } from './interfaces';

interface OpeningXhrOpts {
  endpoint: string;
  db: ExplorerDb;
  rootFen: FEN;
  play: string[];
  fen: FEN;
  variant?: VariantKey; // only lichess & player
  config: ExplorerConfigData;
  withGames?: boolean;
}

export async function opening(
  opts: OpeningXhrOpts,
  processData: (data: OpeningData) => void,
  signal?: AbortSignal,
): Promise<void> {
  const conf = opts.config;
  const confByDb = conf.byDb();
  const url = new URL(`./${opts.db}`, opts.endpoint);
  const params = url.searchParams;
  params.set('variant', opts.variant || 'standard');
  params.set('fen', opts.rootFen);
  params.set('play', opts.play.join(','));
  if (opts.db === 'masters') {
    if (confByDb.since()) params.set('since', confByDb.since().split('-')[0]);
    if (confByDb.until()) params.set('until', confByDb.until().split('-')[0]);
  } else {
    if (confByDb.since()) params.set('since', confByDb.since());
    if (confByDb.until()) params.set('until', confByDb.until());
  }
  if (opts.db === 'lichess' || opts.db === 'player') {
    params.set('speeds', inCanonicalOrder(allSpeeds, conf.speed()));
  }
  if (opts.db === 'broadcasts') {
    // games with unknown speed are only included without filter
    const speeds = conf.speed().filter(s => broadcastsSpeeds.includes(s));
    if (speeds.length < broadcastsSpeeds.length)
      params.set('speeds', inCanonicalOrder(broadcastsSpeeds, speeds));
  }
  if (opts.db === 'lichess' || opts.db === 'broadcasts') {
    params.set('ratings', inCanonicalOrder(allRatings, conf.rating()));
  }
  if (opts.db === 'player') {
    const playerName = conf.playerName.value();
    if (!playerName) throw new Error('Missing player name');
    params.set('player', playerName);
    params.set('color', conf.color());
    params.set('modes', inCanonicalOrder(allModes, conf.mode()));
  }
  if (!opts.withGames) {
    params.set('topGames', '0');
    params.set('recentGames', '0');
  }
  params.set('source', 'analysis');

  const res = await fetch(url.href, {
    cache: 'default',
    headers: {}, // avoid default headers for cors
    credentials: opts.db === 'masters' || opts.db === 'broadcasts' ? 'omit' : 'include',
    signal,
  });

  await readNdJson<Partial<OpeningData>>(res, data => {
    data.isOpening = true;
    data.fen = opts.fen;
    processData(data as OpeningData);
  });
}

const inCanonicalOrder = <T>(all: T[], selected: T[]): string =>
  [...selected].sort((a, b) => all.indexOf(a) - all.indexOf(b)).join(',');

export async function tablebase(
  endpoint: string,
  variant: VariantKey,
  fen: FEN,
  signal?: AbortSignal,
): Promise<TablebaseData> {
  const effectiveVariant = variant === 'fromPosition' || variant === 'chess960' ? 'standard' : variant;
  const data = await xhr.json(xhr.url(`${endpoint}/${effectiveVariant}`, { fen }), {
    cache: 'default',
    headers: {}, // avoid default headers for cors
    credentials: 'omit',
    signal,
  });
  data.tablebase = true;
  data.fen = fen;
  return data as TablebaseData;
}
