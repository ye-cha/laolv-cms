'use strict';


const D = require('../../../dirsrv/lib/db');
const STORIES = require('./stories');

function main() {
  const dry = process.argv.includes('--dry');
  const force = process.argv.includes('--force');
  let filled = 0, kept = 0, missing = 0;
  for (const [origin, story] of Object.entries(STORIES)) {
    const s = D.db.prepare('SELECT id, name, story FROM sites WHERE url = ?').get(origin);
    if (!s) { console.log('× 库里没有这个站：', origin); missing += 1; continue; }
    if (!force && s.story && s.story.length > 10) { kept += 1; continue; }   
    if (dry) { console.log('· 会写：', s.name, story.length + ' 字'); filled += 1; continue; }
    D.db.prepare('UPDATE sites SET story = ? WHERE id = ?').run(story, s.id);
    filled += 1;
  }
  console.log(`长介绍：${dry ? '待写' : '已写'} ${filled}，保留原有 ${kept}，库里找不到 ${missing}`);
}

if (require.main === module) main();
module.exports = { STORIES, main };
