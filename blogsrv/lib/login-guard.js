'use strict';
/* ===========================================================================
 * 登录 / 注册 限流与防爆破（2026-12-11 老吕「5，安全加固」）
 * ---------------------------------------------------------------------------
 * 侦察结论（2026-12-11）：全站 `grep -rn "ratelimit|lockout|failCount"` 零命中。
 * 也就是说 `/login` 的 POST 想试多少次就试多少次 —— 这是本次加固里唯一
 * 一个「明确存在、且必须补」的缺口，其余项（安全头 / Cookie / 目录遍历 /
 * SQL 注入面）实测都已经齐了。
 *
 * ★ 为什么放在**校验密码之前**：
 *   bcrypt.compareSync 一次约 100ms。先算密码再判限流，等于给攻击者一台
 *   免费的 CPU 消耗机（而且 bcrypt 是同步的，会把整个事件循环堵住）。
 *   必须先判闸门，被锁的请求一个字节的 hash 都不算。
 *
 * ★ 为什么要三个维度，不是一个：
 *   ① pair（IP + 账号）：5 次/10 分钟 —— 真正对得上号的暴力破解场景。
 *   ② account（只按账号）：12 次/10 分钟 —— 攻击者换 IP 继续打同一个账号时兜住。
 *      阈值故意比 ① 高：如果账号维度也设 5 次，任何人填 5 个错密码
 *      就能把别人的账号锁死（拿别人邮箱名当武器的 DoS），
 *      而正常用户手滑 5 次是常事。
 *   ③ ip（只按 IP）：25 次/10 分钟 —— 攻击者拿同一台机器换着账号撞库时兜住。
 *
 * ★ IP 从哪来、为什么可信：
 *   Caddy 侧写的是 `header_up X-Forwarded-For {http.request.header.CF-Connecting-IP}`
 *   —— 是**覆盖**不是追加。所以 `clientIp()` 取到的第一个值就是 CF 给出的
 *   真实访客 IP，访客自己塞 X-Forwarded-For 是没用的（会被 Caddy 盖掉）。
 *   这一点不确认就上线，限流键就是攻击者随便填的字符串，整条防线等于没写。
 *
 * ★ 为什么状态放内存不是放库：
 *   限流是「最近 10 分钟」的事，进程重启清零是可接受的（不是账务数据）。
 *   放库的话每条登录请求都要多一次写事务，反而把 content.db 的写锁
 *   暴露在公网攻击面上 —— 得不偿失。单容器部署，内存够用。
 *   （将来若多实例，这里要换共享存储；届时限流键的语义不变。）
 *
 * ★ 键必须归一化：`Admin` / `admin ` / `ADMIN` 是同一个账号，
 *   不归一化的话改个大小写就换了桶，限流形同虚设。
 * =========================================================================== */

/* ── 规则表（单位毫秒）─────────────────────────────────────────────────────
 * limit: 窗口内允许的失败次数
 * win:   统计窗口
 * lock:  触发后锁多久
 * 锁过期后计数清零重新开始（不做「越锁越久」的指数退避：
 * 真实用户被误锁时最需要的是"等一会儿就好"，而不是"越等越久"）。 */
const RULES = {
  pair: { limit: 5, win: 10 * 60e3, lock: 10 * 60e3 },
  account: { limit: 12, win: 10 * 60e3, lock: 15 * 60e3 },
  ip: { limit: 25, win: 10 * 60e3, lock: 15 * 60e3 },
  /* 注册：按 IP 计**尝试次数**（不是失败次数），5 次/小时。
     laolv 是茶文化博客，正常情况下一个人一小时注册不了 5 个号。 */
  regip: { limit: 5, win: 60 * 60e3, lock: 60 * 60e3 },
};

/* 上限兜底：被大范围扫的时候不许把进程内存吃掉。
   超过就跑一次清理，清理完还超就直接丢最老的一半。 */
const MAX_KEYS = 8000;

const store = new Map();   /* key -> { n, t0, until } */

function normIp(v) {
  return String(v || '').trim().slice(0, 60);
}
function normName(v) {
  return String(v || '').trim().toLowerCase().slice(0, 120);
}

/* ★★ 只信公网 IP（2026-12-11 部署前想清楚的一条，很关键）
 * ---------------------------------------------------------------------------
 * `clientIp()` 的顺序是：先读 X-Forwarded-For 首值，读不到就退回
 * `req.socket.remoteAddress`。第二种情况拿到的**不是访客**，而是上游代理
 * （这里是 Caddy 容器，172.x 内网段），而它是**所有访客共用的一个地址**。
 *
 * 如果照那样建限流键，会发生什么：
 *   CF-Connecting-IP 一旦没透传（CF 走了灰色云、或者 Caddy 换了配置、
 *   或者有别的反向代理横在中间），全站所有访客就共用 `ip:172.x.x.x` 这一个桶。
 *   25 次失败之后 —— **整站的人一起被锁 15 分钟**。
 *   那不是安全加固，是自己给自己做了一个拒绝服务。
 *
 * 所以：内网 / 回环 / 链路本地地址一律视为"不可信"，不参与 IP 与 pair 两个维度。
 * 退化成"只按账号"（12 次/15 分）—— 力度小一点，但永远不会误伤全站。
 *
 * ★ 这条判断本身也要有意义：它必须能区分"真公网 IP"和"代理的容器地址"。
 *   所以下面按 RFC1918 / RFC4193 / 链路本地逐段判，不做"看起来像内网"的模糊匹配。
 */
function isTrustedIp(ip) {
  if (!ip) return false;
  const s = String(ip).trim();
  if (!s) return false;
  /* IPv4-mapped IPv6：::ffff:203.0.113.7 → 取后半段再判 */
  if (/^::ffff:/i.test(s)) return isTrustedIp(s.slice(7));
  if (s === '::1' || s === '::') return false;
  const v4 = s.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const a = Number(v4[1]), b = Number(v4[2]);
    if ([a, b, Number(v4[3]), Number(v4[4])].some(n => n > 255)) return false;
    if (a === 0 || a === 10 || a === 127) return false;          /* 本网 / 私有 / 回环 */
    if (a === 169 && b === 254) return false;                     /* 链路本地 */
    if (a === 172 && b >= 16 && b <= 31) return false;            /* 私有（Docker 默认段） */
    if (a === 192 && b === 168) return false;                     /* 私有 */
    if (a === 100 && b >= 64 && b <= 127) return false;           /* CGNAT */
    return true;
  }
  /* IPv6 唯一本地地址 fc00::/7 与链路本地 fe80::/10 */
  if (/^f[cd][0-9a-f]{2}:/i.test(s)) return false;
  if (/^fe[89ab][0-9a-f]:/i.test(s)) return false;
  return true;
}

/* 取桶并顺手做窗口/锁的过期处理。
   三件事在同一处做，免得 check 和 fail 各自实现一遍、各自写歪一次。 */
function bucket(key, rule, now) {
  let r = store.get(key);
  if (!r) {
    r = { n: 0, t0: now, until: 0 };
    store.set(key, r);
    if (store.size > MAX_KEYS) prune(now);
    return r;
  }
  if (r.until && r.until <= now) {
    /* 锁到期：整桶归零，让用户立刻能再试一次 */
    r.until = 0; r.n = 0; r.t0 = now;
    return r;
  }
  if (now - r.t0 >= rule.win) {
    r.n = 0; r.t0 = now;
  }
  return r;
}

function prune(now) {
  for (const [k, r] of store) {
    const dead = (r.until && r.until <= now) || (!r.until && now - r.t0 >= 60 * 60e3);
    if (dead) store.delete(k);
  }
  if (store.size > MAX_KEYS) {
    /* 还超：按插入顺序丢一半（Map 保持插入顺序，最老的在前面） */
    let drop = Math.ceil(store.size / 2);
    for (const k of store.keys()) {
      if (drop-- <= 0) break;
      store.delete(k);
    }
  }
}

/* 本次要判的几个桶：注册只看 IP；登录看 三件套。
   ★ pair 需要账号名，账号没填就跳过 —— 空账号会被下面"账号密码都要填"
     那条拦掉，不该在这里先给它造一个空桶。
   ★★ IP 必须先过 isTrustedIp：不可信的地址（Caddy 容器内网段）
     会让全站共用一个桶，25 次失败就把所有人一起锁死。注册只按 IP 计数，
     这种情况下没有可用的维度，就**放弃注册限流**而不是误锁全站 ——
     注册本身还有"账号重复""格式校验"在挡，漏一层不会塌。 */
function keysOf(o) {
  const raw = normIp(o.ip);
  const ip = isTrustedIp(raw) ? raw : '';
  const un = normName(o.username);
  if (o.kind === 'register') {
    return ip ? [['regip', 'regip:' + ip]] : [];
  }
  const out = [];
  if (ip && un) out.push(['pair', 'pair:' + ip + '|' + un]);
  if (un) out.push(['account', 'u:' + un]);
  if (ip) out.push(['ip', 'ip:' + ip]);
  return out;
}

/**
 * 开工前问一句：这次请求允许吗？
 * @returns {{ok:true}|{ok:false,retryAfter:number,scope:string,msg:string}}
 */
function check(o) {
  const opt = o || {};
  const now = Number(opt.now) || Date.now();
  for (const [scope, key] of keysOf(opt)) {
    const rule = RULES[scope];
    const r = bucket(key, rule, now);
    /* 注册是"尝试即计数"，在 check 时就占坑（下面 fail 不会重复计） */
    if (scope === 'regip') {
      r.n += 1;
      if (r.n > rule.limit) {
        if (!r.until) r.until = now + rule.lock;
        return deny(scope, r.until, now);
      }
      continue;
    }
    if (r.until && r.until > now) return deny(scope, r.until, now);
  }
  return { ok: true };
}

function deny(scope, until, now) {
  const sec = Math.max(1, Math.ceil((until - now) / 1000));
  const min = Math.max(1, Math.ceil(sec / 60));
  const msg = sec < 60
    ? `试得太频繁了，请 ${sec} 秒后再试。`
    : `试得太频繁了，请 ${min} 分钟后再试。`;
  /* ★ 日志只记范围不记账号：日志本身不该变成"哪些账号被撞过"的清单。 */
  try { console.warn('[login-guard] 触发限流 scope=' + scope + ' retryAfter=' + sec); } catch (e) { /* ignore */ }
  return { ok: false, retryAfter: sec, scope, msg };
}

/** 记一次失败（只在"账号或密码不对"时调）。 */
function fail(o) {
  const opt = o || {};
  const now = Number(opt.now) || Date.now();
  for (const [scope, key] of keysOf(opt)) {
    if (scope === 'regip') continue;       /* 注册的次数在 check 里已经记过 */
    const rule = RULES[scope];
    const r = bucket(key, rule, now);
    r.n += 1;
    if (r.n >= rule.limit && !r.until) r.until = now + rule.lock;
  }
}

/** 登录成功：把 IP+账号 与 账号 两个桶清掉（成功就是最强的清白证明）。
 *  IP 桶不清：同一台机器上别的账号可能仍在被撞，清了等于给攻击者刷白。 */
function succeed(o) {
  const opt = o || {};
  const un = normName(opt.username);
  const ip = normIp(opt.ip);
  if (ip && un) store.delete('pair:' + ip + '|' + un);
  if (un) store.delete('u:' + un);
}

/** 观测用（闸门/自检读它，不要拿去判断业务）。 */
function stats(now) {
  const t = Number(now) || Date.now();
  let locked = 0, live = 0;
  for (const r of store.values()) {
    if (r.until && r.until > t) locked += 1;
    else live += 1;
  }
  return { keys: store.size, locked, live, rules: RULES };
}

/** 仅测试用：清空全部状态。 */
function reset() { store.clear(); }

module.exports = { check, fail, succeed, stats, reset, RULES, isTrustedIp };
