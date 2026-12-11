/* ⚠ 本文件由 shared/gen-webp.js 生成，改请改 shared/webp.js（hash f4942828ccd6） */
'use strict';
/*
 * ============================================================================
 * 上传图片一律转 WebP —— 全站唯一实现（shared/webp.js）
 * ----------------------------------------------------------------------------
 * 2026-12-05 老吕定：
 *   「所有上传图片格式自动转为 webp。记住这条。我所有的都要有这个要求。」
 *
 * 这是**产品规则**，不是可选优化，所以：
 *   ① 唯一实现。改规则只改这一个文件 → `node shared/gen-webp.js` 分发到
 *      blogsrv 与 bbssrv（两个服务都要，论坛也传图）。
 *   ② 上传口必须先过这里再落盘。落盘函数（saveImage / MEDIA.place）本身
 *      不做格式决策 —— 它们只负责"按给定扩展名存字节"。
 *   ③ 转不了不许静默按原格式存下来当成成功。缺工具/超时/子进程报错都要
 *      返回 `converted:false` + `why`，调用方打日志，闸门 `tools/check-webp.js`
 *      在服务器上把它判红。**"跳过"和"转了"必须长得不一样。**
 *
 * ── 为什么用 cwebp 子进程而不是 npm 包 ──────────────────────────────────
 * 本项目五个服务全是**零第三方依赖**（node 内置即可），这是能在老服务器上
 * 一键起得来的前提。为转图引入 sharp（原生二进制 + 30MB）会打破这个前提，
 * 且容器/glibc 版本一变就报 "cannot open shared object"。
 * libwebp 官方 CLI 是 1.5MB 的系统包（Debian: apt install webp），
 * 稳定、跨架构、出问题直接命令行复现。
 *
 * ── 为什么用临时文件而不是 stdin/stdout 管道 ────────────────────────────
 * 踩过：Windows 版 cwebp **不支持** `-` 作输入（Error opening input file -），
 * 管道写法在开发机上永远失败、在 Linux 上又"恰好"能跑 —— 这种"只在生产
 * 能跑"的差异最难查。改成临时文件后两边行为一致。
 *
 * ── EXIF 为什么保留（-metadata all）─────────────────────────────────────
 * 手机竖拍是靠 EXIF Orientation 表达的：剥掉 EXIF，竖图会变成躺着的横图，
 * 用户上传完立刻就看到 bug。同时保留 ICC 以免广色域照片发灰。
 * ★ 隐私上并没有变差：现状是原图（含 EXIF）直接存盘，转 webp 保留 EXIF
 *   是**保持原样**，不是新增泄露。
 * ========================================================================== */

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const BIN_CWEBP = String(process.env.CWEBP_BIN || 'cwebp').trim();
const BIN_GIF2WEBP = String(process.env.GIF2WEBP_BIN || 'gif2webp').trim();
const QUALITY = clampNum(Number(process.env.WEBP_QUALITY) || 82, 1, 100);
const TIMEOUT = Math.max(5000, Number(process.env.WEBP_TIMEOUT_MS) || 25000);
/* 同时最多两个编码进程。转图是 CPU 密集的，一次十张并发会把小机器打满 ——
   老吕「验收/上传都不许把服务器压垮」那条同样管这里。 */
const CONCURRENCY = Math.max(1, Number(process.env.WEBP_CONCURRENCY) || 2);

function clampNum(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }

/* cwebp/gif2webp 读得进来的格式。AVIF 不在列：libwebp 1.5 不解 AVIF 码流，
   转不了就原样存（它本身就是现代格式，浏览器支持度略低于 webp，
   比退回 jpg 强）。列表要与 upload 口的 sniffImage 白名单一致。 */
const SRC = new Set(['png', 'jpg', 'jpeg', 'gif']);
const ALREADY = 'webp';

/* ── 工具探测（进程内缓存一次）──────────────────────────────────────────
   ★ 不能用"文件存在"判断：PATH 里的同名脚本、权限不足、缺 .exe 后缀都会骗人。
     只有真跑一次 `-version` 拿到退出码 0 才算在位。 */
let _probe = null;
function probe() {
  if (_probe) return _probe;
  _probe = { webp: null, gif: null };
  for (const k of ['webp', 'gif']) {
    const bin = k === 'webp' ? BIN_CWEBP : BIN_GIF2WEBP;
    const r = spawnSyncShort(bin, ['-version']);
    _probe[k] = r ? { bin, ok: true, ver: (r || '').split('\n')[0] } : { bin, ok: false };
  }
  return _probe;
}

/* 同步跑一下拿版本号（只在首次上传时执行一次，几十毫秒）。
   ★ 用 spawnSync 而不是异步：探测发生在请求处理里，异步版本要改所有调用
     签名；而它一辈子只跑一次。 */
function spawnSyncShort(bin, args) {
  try {
    const { spawnSync } = require('child_process');
    const r = spawnSync(bin, args, { timeout: 4000, encoding: 'utf8' });
    if (r.error || r.status !== 0) return null;
    return String(r.stdout || r.stderr || '').trim();
  } catch (e) {
    return null;
  }
}

/* ── 并发闸 ─────────────────────────────────────────────────────────── */
let active = 0;
const waiting = [];
function takeSlot() {
  if (active < CONCURRENCY) { active++; return Promise.resolve(); }
  return new Promise((res) => waiting.push(res));
}
function freeSlot() {
  const next = waiting.shift();
  if (next) return next();          // 名额直接转交，active 不变
  active--;
}

/* ── 跑一次编码 ─────────────────────────────────────────────────────── */
function runEncode(bin, args) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      return resolve({ ok: false, why: 'spawn:' + (e && e.message) });
    }
    const err = [];
    let finished = false, killed = false;
    const timer = setTimeout(() => {
      killed = true;
      try { child.kill('SIGKILL'); } catch (e) { /* 已经退了 */ }
    }, TIMEOUT);

    child.stderr.on('data', (d) => { if (err.length < 40) err.push(d); });
    child.stdout.on('data', () => {});            // 有输出即丢弃（我们要的是文件）
    child.on('error', (e) => {
      if (finished) return;
      finished = true; clearTimeout(timer);
      resolve({ ok: false, why: 'spawn:' + (e && (e.code || e.message)) });
    });
    child.on('close', (code) => {
      if (finished) return;
      finished = true; clearTimeout(timer);
      if (killed) return resolve({ ok: false, why: 'timeout ' + TIMEOUT + 'ms' });
      if (code !== 0) {
        const msg = Buffer.concat(err).toString('utf8').replace(/\s+/g, ' ').trim().slice(0, 160);
        return resolve({ ok: false, why: 'exit' + code + (msg ? ' ' + msg : '') });
      }
      resolve({ ok: true });
    });
  });
}

/* ── 主函数 ─────────────────────────────────────────────────────────────
 * 入参：原始字节 + sniffImage 判出的扩展名
 * 出参：{ buf, ext, converted, before, after, why }
 *   converted=false 且 ext===原 ext ⇒ 调用方按原格式存（并记日志）
 *   converted=true               ⇒ 存 .webp
 */
async function toWebp(buf, ext) {
  const src = String(ext || '').toLowerCase().replace(/^\./, '');
  const before = buf ? buf.length : 0;

  if (!buf || !buf.length) return { buf, ext: src, converted: false, before, after: before, why: 'empty' };
  if (src === ALREADY) return { buf, ext: 'webp', converted: false, before, after: before, why: 'already-webp' };
  if (!SRC.has(src)) return { buf, ext: src, converted: false, before, after: before, why: 'not-convertible' };

  const p = probe();
  const isGif = (src === 'gif');
  const tool = isGif ? p.gif : p.webp;
  if (!tool.ok) {
    /* 工具不在位：**不阻断上传**（用户不该为环境问题买单），
       但要留下明确痕迹，闸门据此判红。 */
    return {
      buf, ext: src, converted: false, before, after: before,
      why: 'no-binary:' + tool.bin,
    };
  }

  await takeSlot();
  const tag = process.pid.toString(36) + '-' + crypto.randomBytes(5).toString('hex');
  const inPath = path.join(os.tmpdir(), 'lvcms-in-' + tag + '.' + (src === 'jpeg' ? 'jpg' : src));
  const outPath = path.join(os.tmpdir(), 'lvcms-out-' + tag + '.webp');
  let res;
  try {
    fs.writeFileSync(inPath, buf);
    const q = String(QUALITY);
    /* gif2webp 与 cwebp 的参数名基本一致，但 gif2webp 没有 -metadata
       （动画 GIF 本来就没什么 EXIF 可保）。 */
    const args = isGif
      ? ['-quiet', '-q', q, '-m', '4', '-mt', inPath, '-o', outPath]
      : ['-quiet', '-q', q, '-m', '4', '-metadata', 'all', '-mt', inPath, '-o', outPath];
    const r = await runEncode(tool.bin, args);
    if (!r.ok) {
      res = { buf, ext: src, converted: false, before, after: before, why: r.why };
    } else {
      let out = null;
      try { out = fs.readFileSync(outPath); } catch (e) { out = null; }
      /* ★ 不信退出码就完事：真读回字节再验魔数（RIFF....WEBP）。
         子进程 0 退出却写了个空文件，历史上真发生过（磁盘满 / 权限）。
         只按退出码判会存进 0 字节图片，页面上一张破图。 */
      if (!out || out.length < 16
          || out.slice(0, 4).toString('latin1') !== 'RIFF'
          || out.slice(8, 12).toString('latin1') !== 'WEBP') {
        res = { buf, ext: src, converted: false, before, after: before, why: 'bad-output' };
      } else {
        res = { buf: out, ext: 'webp', converted: true, before, after: out.length, why: '' };
      }
    }
  } catch (e) {
    res = { buf, ext: src, converted: false, before, after: before, why: 'io:' + (e && e.message) };
  } finally {
    freeSlot();
    try { fs.unlinkSync(inPath); } catch (e) { /* 已经没了 */ }
    try { fs.unlinkSync(outPath); } catch (e) { /* 没生成 */ }
  }
  return res;
}

/* 给调用方用的一句话日志。★ 只在该打的时候打（降级时），不要每张图都刷屏。 */
function noteIfFailed(r, ctx) {
  if (!r || r.converted || r.why === 'already-webp' || r.why === 'empty') return;
  if (r.why === 'not-convertible') return;      // AVIF / 其它，预期内
  console.error('[webp] 没能转成 webp（按原格式存了）' + (ctx ? ' ' + ctx : '') + '：' + r.why);
}

module.exports = { toWebp, probe, noteIfFailed, QUALITY, CONCURRENCY, SRC };
