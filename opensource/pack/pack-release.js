'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { VERSION, ORDER, CHANNELS } = require('./spec');

const OS = path.join(__dirname, '..');
const DIST = path.join(OS, 'dist');
const OUT = path.join(DIST, '_assets');

function sha(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

// 可复现打包：条目按名排序、mtime 归零、属主归零、gzip 不存时间戳。
// 目的是「同样的源码 → 同样的 sha256」，跨机器跨时间都能对账；
// 否则 tar 会把文件 mtime 写进包头，每次构建 sha 都变，catalog 与 manifest 永远没基线。
const TAR_OPTS = [
  '--force-local',
  '--sort=name',
  '--mtime=@0',
  '--owner=0',
  '--group=0',
  '--numeric-owner',
  '--format=gnu',
  '--use-compress-program=gzip -9n'
];

function tar(dirName, outName, cwd) {
  const out = path.join(OUT, outName);
  const base = cwd || DIST;
  const pack = (target) => {
    fs.rmSync(target, { force: true });
    execFileSync('tar', [...TAR_OPTS, '-cf', target, '-C', base, dirName], { cwd: base });
    return sha(target);
  };
  const h1 = pack(out);
  // REPRO=1 时同参数再打一份比对，不同即失败（判据：不许只喊口号）
  if (process.env.REPRO === '1') {
    const again = out + '.repro';
    const h2 = pack(again);
    fs.rmSync(again, { force: true });
    if (h1 !== h2) {
      console.error('FAIL 不可复现：' + outName + ' ' + h1.slice(0, 12) + ' ≠ ' + h2.slice(0, 12));
      process.exitCode = 1;
    }
  }
  return { file: out, bytes: fs.statSync(out).size, sha256: h1 };
}

function main() {
  execFileSync(process.execPath, [path.join(__dirname, 'build.js')], { stdio: 'inherit' });
  fs.mkdirSync(OUT, { recursive: true });

  const shas = {};
  for (const k of ORDER) {
    const r = tar('laolv-channel-' + k + '-' + VERSION, 'laolv-channel-' + k + '-' + VERSION + '.tgz', path.join(DIST, '_channels'));
    shas[k] = r.sha256;
    console.log('  channel ' + k.padEnd(6) + (r.bytes / 1048576).toFixed(1) + 'MB  ' + r.sha256.slice(0, 12));
  }
  fs.writeFileSync(path.join(DIST, '_channels', 'sha256.json'), JSON.stringify(shas, null, 2));

  execFileSync(process.execPath, [path.join(__dirname, 'build.js')], { stdio: 'inherit' });

  const rows = [];
  for (const k of ORDER) {
    const r = tar('laolv-' + k + '-' + VERSION, 'laolv-' + k + '-' + VERSION + '.tgz');
    rows.push({ key: k, name: CHANNELS[k].name, file: path.basename(r.file), bytes: r.bytes, sha256: r.sha256 });
    console.log('  package ' + k.padEnd(6) + (r.bytes / 1048576).toFixed(1) + 'MB  ' + r.sha256.slice(0, 12));
  }
  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify({ version: VERSION, packages: rows, channels: shas }, null, 2) + '\n');
  console.log('产物在 ' + OUT);
}

main();
