#!/usr/bin/env node

import { MongoClient } from 'mongodb';
import { randomInt } from 'node:crypto';

const year = 2026;
const activityDayThousand = 6;
const batchSize = 500;
const createdSince = new Date(2010, 0, 1);
const dry = false;
const followup = process.argv.includes('--followup');

console.log(`Recap notification script for ${year}, followup: ${followup}, dry: ${dry}`);

const oauthToken = process.env.OAUTH_TOKEN;
if (!dry && !oauthToken) {
  console.error('OAUTH_TOKEN env var is required to send notifications');
  process.exit(1);
}

const sec = new MongoClient(
  'mongodb://127.0.0.1:27117/lichess?directConnection=true&serverSelectionTimeoutMS=2000&appName=recap-notif',
);
const yolo = new MongoClient(
  'mongodb://127.0.0.1:27119/lichess?directConnection=true&serverSelectionTimeoutMS=2000&appName=recap-notif',
);
const pri = new MongoClient(
  'mongodb://127.0.0.1:27917/lichess?directConnection=true&serverSelectionTimeoutMS=2000&appName=recap-notif',
);
await sec.connect();
await yolo.connect();
await pri.connect();
const colls = {
  recap_report: sec.db().collection('recap_report'),
  notify: sec.db().collection('notify'),
  notifyPri: pri.db().collection('notify'),
  user4: sec.db().collection('user4'),
  device: sec.db().collection('push_device'),
  unifiedpush: sec.db().collection('push_unifiedpush'),
  activity: yolo.db().collection('activity2'),
  config: sec.db().collection('tmp_stuff'),
};

let countAll = 0;
let countSent = 0;
let countPush = 0;
let lastPrinted = 0;

let hasRecap = new Set();
async function reloadHasRecap() {
  console.log('Loading existing recaps...');
  // not distinct, which fails above 16MB of ids
  const ids = await colls.recap_report
    .find({}, { projection: { _id: 1 } })
    .hint({ _id: 1 }) // only read the index, not the documents
    .map(r => r._id)
    .toArray();
  hasRecap = new Set(ids);
  console.log('Loaded ' + hasRecap.size + ' recaps');
}
await reloadHasRecap();
setInterval(reloadHasRecap, 1000 * 60 * 10);

const unifiedPushIds = new Set(await colls.unifiedpush.distinct('userId', {}));
console.log('Found ' + unifiedPushIds.size + ' unified push users');

const hasActivity = async userIds => {
  // `_id: 'thibault:6183'` activity ID is <username>:<day since lichess epoch>
  const regexes = userIds.map(uid => new RegExp(`^${uid}:${activityDayThousand}`));
  const found = await colls.activity
    .aggregate([
      {
        $match: {
          _id: { $in: regexes },
          $or: [{ g: { $exists: 1 } }, { z: { $exists: 1 } }], // games or puzzles
        },
      },
      {
        $project: {
          _id: { $first: { $split: ['$_id', ':'] } },
        },
      },
      { $group: { _id: null, ids: { $addToSet: '$_id' } } },
    ])
    .next();
  const ids = found?.ids || [];
  return new Set(ids);
};

// only keeps users that don't yet have a recap notification for the year
// and don't have yet loaded their recap from another link
const filterNewUsers = async users => {
  const noRecap = users.filter(u => !hasRecap.has(u._id));
  const hasNotif = new Set(
    await colls.notify.distinct('notifies', {
      notifies: { $in: noRecap.map(u => u._id) },
      'content.type': 'recap',
      'content.year': year,
    }),
  );
  const active = await hasActivity(noRecap.map(u => u._id));
  return noRecap.filter(u => !hasNotif.has(u._id) && active.has(u._id));
};

const hasPushDevice = async userIds => {
  const firebase = await colls.device.distinct('userId', { userId: { $in: userIds }, platform: 'firebase' });
  return new Set(firebase).union(unifiedPushIds);
};

const idChars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const newNotifId = () => Array.from({ length: 8 }, () => idChars[randomInt(idChars.length)]).join('');

function* group(size) {
  let batch = [];
  while (true) {
    const element = yield;
    if (!element) {
      yield batch;
      return;
    }
    batch.push(element);
    if (batch.length >= size) {
      let element = yield batch;
      batch = [element];
    }
  }
}

async function sleep(ms) {
  return ms && new Promise(r => setTimeout(r, ms));
}

async function push(user) {
  const command = `push recap ${user._id} ${year}`;
  if (!dry) {
    const res = await fetch(`https://lichess.org/run/cli`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${oauthToken}` },
      body: command,
    });
    if (!res.ok) console.error(`Failed to notify "${command}" ${res.status} ${res.statusText}`);
  }
  countPush++;
}

async function sendToUser(user, andPush, delay) {
  if (andPush) {
    // don't await on lila and firebase.
    push(user);
    await sleep(delay);
  }
  return {
    _id: newNotifId(),
    notifies: user._id,
    content: { type: 'recap', year },
    read: false,
    createdAt: new Date(),
  };
}

async function sendToRandomOfflinePlayers() {
  const grouper = group(batchSize);
  grouper.next();
  const process = async user => {
    if (user) countAll++;
    const batch = grouper.next(user).value;
    if (batch) {
      const newUsers = await filterNewUsers(batch);
      const pushIds = await hasPushDevice(newUsers.map(u => u._id));
      const delay = (await colls.config.findOne({ _id: 'recap-notif-delay' })).v;
      const notifs = [];
      for (const u of newUsers) notifs.push(await sendToUser(u, pushIds.has(u._id), delay));
      if (notifs.length > 0 && !dry) await colls.notifyPri.insertMany(notifs);
      await sleep(delay * notifs.length);
      countSent += notifs.length;
      if (user && countAll % 100 === 0) {
        console.log(
          `${user.createdAt.toLocaleDateString('fr')} + ${countSent - lastPrinted} = S:${countSent},P:${countPush} / ${countAll} (d:${delay}) https://lichess.org/@/${user._id}`,
        );
        lastPrinted = countSent;
      }
    }
  };
  const userCursor = colls.user4.find({
    // _id: { $in: ['thibault'] },
    enabled: true,
    createdAt: { $lt: new Date(year, 10, 1), $gte: createdSince },
    seenAt: {
      $gt: new Date(Date.now() - 1000 * 60 * 60 * 24 * 30 * 6),
      // $lt: new Date(Date.now() - 1000 * 60 * 20), // avoid the lila notif cache!
    },
    marks: { $nin: ['boost', 'engine'] },
  });
  for await (const user of userCursor) await process(user);
  await process(); // flush the generator
}

// Updates the existing notification of users who didn't open their recap.
// The `followup` field ensures that each user gets at most one, so it's safe to stop and run again.
async function sendFollowups() {
  const delay = 100;
  const processBatch = async batch => {
    countAll += batch.length;
    const reachable = new Set(
      await colls.user4.distinct('_id', {
        _id: { $in: batch.map(n => n.notifies).filter(id => !hasRecap.has(id)) },
        enabled: true,
        marks: { $nin: ['boost', 'engine'] },
        seenAt: { $lt: new Date(Date.now() - 1000 * 60 * 20) }, // avoid the lila notif cache!
      }),
    );
    const notifs = batch.filter(n => reachable.has(n.notifies));
    const unreadIds = notifs.filter(n => !n.read).map(n => n.notifies);
    const pushIds = await hasPushDevice(unreadIds);
    const now = new Date();
    if (!dry)
      await colls.notifyPri.updateMany(
        { _id: { $in: notifs.map(n => n._id) }, followup: { $exists: false } },
        [{ $set: { read: false, createdAt: now, followup: { at: now, wasRead: '$read' } } }],
      );
    for (const _id of unreadIds.filter(id => pushIds.has(id))) {
      push({ _id }).catch(console.error);
      await sleep(delay);
    }
    await sleep(delay * notifs.length);
    countSent += notifs.length;
    console.log(`S:${countSent},P:${countPush} / ${countAll} (d:${delay})`);
  };

  const cursor = colls.notify
    .find({
      // uses the createdAt index, and excludes the notifications we update along the way
      createdAt: { $gte: new Date(year, 11, 1), $lt: new Date(Date.now() - 1000 * 60 * 60 * 24 * 7) },
      'content.type': 'recap',
      'content.year': year,
      followup: { $exists: false },
    })
    .batchSize(batchSize);
  let batch = [];
  for await (const notif of cursor) {
    batch.push(notif);
    if (batch.length >= batchSize) {
      await processBatch(batch);
      batch = [];
    }
  }
  if (batch.length) await processBatch(batch);
}

if (followup) await sendFollowups();
else await sendToRandomOfflinePlayers();

console.log('Dry : ' + dry);
console.log('Scan: ' + countAll);
console.log('Sent: ' + countSent);
console.log('Push: ' + countPush);
