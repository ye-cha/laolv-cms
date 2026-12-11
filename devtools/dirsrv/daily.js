'use strict';


const WORKER = require('../../dirsrv/lib/worker');
const D = require('../../dirsrv/lib/db');

(async () => {
  const limit = Number(process.argv[2] || 60);
  const t0 = Date.now();
  const r = await WORKER.runOnce(limit);
  console.log(JSON.stringify({
    checked: r.checked, ok: r.ok, suspect: r.suspect, dead: r.dead,
    added: r.added, purged: r.purged, ms: Date.now() - t0,
    errors: r.errors.slice(0, 10),
  }, null, 2));
  console.log('库内：', JSON.stringify(D.stats()));
})();
