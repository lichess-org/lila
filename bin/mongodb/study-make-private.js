const text = `
/study/gdNM5TOK/qy7sCVIz
/study/pCgkOjxP/xmT38c4y
/study/Hxd5IDGc
/study/jM9NjljF
/study/lA62mFov
/study/YoQas3IC/sZA5XCXi
/study/pdOU4S3U
`;

const ids = text
  .split('\n')
  .filter(Boolean)
  .map(line => /(?:study\/)*(\w{8})/.exec(line)?.[1]);

console.log(`Making ${ids.length} studies private...`);

db.study.updateMany({ _id: { $in: ids } }, { $set: { visibility: 'private' } });
