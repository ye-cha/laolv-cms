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

function tar(dirName, outName, cwd) {
  const out = path.join(OUT, outName);
  fs.rmSync(out, { force: true });
  const base = cwd || DIST;
  execFileSync('tar', ['--force-local', '-czf', path.join(OUT, outName), '-C', base, dirName], { cwd: base });
  return { file: out, bytes: fs.statSync(out).size, sha256: sha(out) };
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
