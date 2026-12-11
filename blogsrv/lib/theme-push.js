'use strict';

/*
 * 默认色系的「一处设置，七站生效」。
 *
 * 老吕 2026-11-25：「这个主题设置色系默认只有博客生效，要改成所有频道都生效。」
 *
 * 以前的做法：各站的 CSS `:root` 里各自写死品牌色，色系文件只覆盖博客那份 token
 * —— 所以换色只对博客生效，其余六站还是蓝的。
 *
 * 现在分两步：
 *   ① 各站的颜色全部改成 `var(--brand, 兜底)`（tokens.css 是唯一真源），
 *      并且都内联同一份 palettes.css（[data-palette="key"] 覆盖）
 *   ② 这个模块把选中的 key **推**给每一站，各站写进自己的 data/theme.json
 *
 * 为什么推、不轮询：改色系是管理员动作、一天没几次；轮询要每个进程常驻定时器，
 * 还得处理"博客重启/网络抖动"的边界。推失败会**明确报出来**（见返回值），
 * 而不是悄悄不同步 —— 那才是最难查的。
 */

const fs = require('fs');
const path = require('path');
const T = require('./theme');

const KEY = String(process.env.CHANNEL_ADMIN_KEY || '');
const TIMEOUT = Number(process.env.CH_TIMEOUT_MS || 2000);

const NET = {
  bbs: (process.env.CH_BBS || 'http://bbssrv:3400').replace(/\/$/, ''),
  dir: (process.env.CH_DIR || 'http://dirsrv:3611').replace(/\/$/, ''),
  code: (process.env.CH_CODE || 'http://codesrv:3600').replace(/\/$/, ''),
  stat: (process.env.CH_STAT || 'http://mini-stats:3100').replace(/\/$/, ''),
};

const LABEL = { bbs: '论坛', dir: '博客集 / 主题站', code: '源码站', stat: '统计' };

function installed() {
  try { return require('./installed').installed(); } catch (e) { return ['bbs', 'dir', 'code', 'stat']; }
}

/** 单站推送：成功返回 {ok:true}，失败带原因（超时/连不上/HTTP 码） */
function pushOne(name, palette) {
  return new Promise(resolve => {
    const base = NET[name];
    if (!base) return resolve({ name, ok: false, err: '没有配置地址' });
    if (!KEY) return resolve({ name, ok: false, err: '没有配置 CHANNEL_ADMIN_KEY' });

    let done = false;
    const fin = v => { if (!done) { done = true; resolve(v); } };

    let u;
    try { u = new URL(base + '/api/channel/theme'); }
    catch (e) { return fin({ name, ok: false, err: '地址不合法' }); }

    const body = Buffer.from(JSON.stringify({ palette }), 'utf8');
    let req;
    try {
      req = require('http').request({
        method: 'POST',
        hostname: u.hostname,
        port: u.port || 80,
        path: u.pathname,
        timeout: TIMEOUT,
        headers: {
          'x-channel-key': KEY,
          'content-type': 'application/json',
          'content-length': body.length,
        },
      }, res => {
        let b = '';
        res.setEncoding('utf8');
        res.on('data', c => { if (b.length < 4096) b += c; });
        res.on('end', () => {
          let j = null;
          try { j = JSON.parse(b); } catch (e) { /* 非 JSON */ }
          if (res.statusCode === 200 && j && j.ok) fin({ name, ok: true });
          else fin({ name, ok: false, err: (j && j.err) || ('HTTP ' + res.statusCode) });
        });
      });
    } catch (e) {
      return fin({ name, ok: false, err: String(e.message || e) });
    }
    req.on('timeout', () => { req.destroy(); fin({ name, ok: false, err: '超时（' + TIMEOUT + 'ms）' }); });
    req.on('error', e => fin({ name, ok: false, err: String(e.message || e) }));
    req.end(body);
  });
}

/**
 * 应用默认色系：先写自己，再推给所有装了频道。
 *
 * 写自己排在最前：博客是这套主题的家，它没变而别人变了才是真的坏。
 *
 * @returns {Promise<{palette:string, self:boolean, channels:Array<{name,label,ok,err}>}>}
 */
async function apply(palette) {
  const self = T.setDefault(palette);
  if (!self) return { palette, self: false, channels: [] };

  // 主题站与博客集是同一个服务（dir），只推一次
  const list = installed().filter(k => NET[k] && k !== 'blog');
  const uniq = [...new Set(list)];

  const channels = await Promise.all(uniq.map(async k => {
    const r = await pushOne(k, palette);
    return { ...r, label: LABEL[k] || k };
  }));

  return { palette, self, channels };
}

module.exports = { apply, pushOne, NET };
