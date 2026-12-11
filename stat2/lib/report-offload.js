'use strict';

const path = require('path');
const { Worker } = require('worker_threads');

const TIMEOUT_MS = parseInt(process.env.REPORT_TIMEOUT_MS, 10) || 15000;
const SIZE = Math.max(1, Math.min(8, parseInt(process.env.REPORT_WORKERS, 10) || 2));
const OFF = process.env.REPORT_OFFLOAD === '0';

class Slot {
  constructor(dbFile) {
    this.dbFile = dbFile;
    this.worker = null;
    this.ready = false;
    this.inFlight = null;      // { id, resolve, reject, timer }
    this.seq = 0;
    this.closing = false;      // 主动关闭中：退出是预期内的，不能当崩溃重启
    this.spawn();
  }

  spawn() {
    this.ready = false;
    try {
      this.worker = new Worker(path.join(__dirname, 'report-worker.js'), {
        workerData: { dbFile: this.dbFile },
        resourceLimits: { maxOldGenerationSizeMb: 512 },
      });
    } catch (e) {
      this.worker = null;
      return;
    }

    this.worker.on('message', (msg) => this.onMessage(msg));
    this.worker.on('error', (e) => {
      if (this.closing) return;
      console.error('[report-worker] 线程异常:', e.message);
      this.fail(e.message);
      this.respawn();
    });
    this.worker.on('exit', (code) => {
      if (this.closing) return;
      if (code !== 0 && this.worker) {
        console.error(`[report-worker] 线程退出 code=${code}，重启`);
        this.fail('报表线程异常退出');
        this.respawn();
      }
    });
    this.ready = true;
  }

  respawn() {
    const old = this.worker;
    this.worker = null;
    this.ready = false;
    if (old) { try { old.terminate(); } catch (e) { /* 已死 */ } }
    setTimeout(() => this.spawn(), 1000);
  }

  onMessage(msg) {
    const cur = this.inFlight;
    if (!cur || cur.id !== msg.id) return;   // 过期响应（超时后才回来的），丢弃
    clearTimeout(cur.timer);
    this.inFlight = null;
    if (msg.ok) cur.resolve(msg.data);
    else cur.reject(new Error(msg.err || '报表失败'));
  }

  fail(reason) {
    const cur = this.inFlight;
    if (!cur) return;
    clearTimeout(cur.timer);
    this.inFlight = null;
    cur.reject(new Error(reason));
  }

  call(kind, payload) {
    if (!this.worker) return Promise.reject(new Error('no worker'));
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        console.error(`[report-worker] 任务超时 ${TIMEOUT_MS}ms，终止线程并重启`);
        this.fail(new Error('报表查询超时'));
        this.respawn();
      }, TIMEOUT_MS);
      this.inFlight = { id, resolve, reject, timer };
      try {
        this.worker.postMessage({ id, kind, payload });
      } catch (e) {
        clearTimeout(timer);
        this.inFlight = null;
        reject(e);
      }
    });
  }

  get busy() { return !!this.inFlight; }
}

class ReportPool {
  constructor(dbFile) {
    this.dbFile = dbFile;
    this.slots = [];
    this.off = OFF;
    this.stats = { calls: 0, failed: 0, timeouts: 0, fallback: 0 };
    if (!this.off) {
      for (let i = 0; i < SIZE; i++) this.slots.push(new Slot(dbFile));
    }
  }

  statsSnapshot() {
    const alive = this.slots.filter(s => s.worker).length;
    return {
      mode: this.off ? 'inline' : 'worker',
      workers: alive,
      configured: SIZE,
      ...this.stats,
      degraded: this.off || alive < SIZE,
    };
  }

  pick() {
    for (const s of this.slots) if (!s.busy && s.worker) return s;
    return this.slots[0] || null;
  }

  async run(kind, payload, fallback) {
    this.stats.calls++;
    if (this.off || !this.slots.length) {
      this.stats.fallback++;
      return fallback();
    }
    const slot = this.pick();
    if (!slot || !slot.worker) {
      this.stats.fallback++;
      return fallback();
    }
    try {
      return await slot.call(kind, payload);
    } catch (e) {
      this.stats.failed++;
      if (/超时/.test(e.message)) this.stats.timeouts++;
      this.stats.fallback++;
      return fallback();
    }
  }

  broadcastClear() {
    for (const s of this.slots) {
      if (s.worker) { try { s.worker.postMessage({ id: 0, kind: 'flushCache' }); } catch (e) { /* 线程可能正在重启 */ } }
    }
  }

  async close() {
    for (const s of this.slots) {
      s.closing = true;          // 标记：接下来 worker 退出是预期内的
      s.fail('报表线程已关闭');
      if (s.worker) { try { await s.worker.terminate(); } catch (e) { /* 已死 */ } }
      s.worker = null;
    }
    this.slots = [];
  }
}

module.exports = { ReportPool, TIMEOUT_MS, SIZE, OFF };
