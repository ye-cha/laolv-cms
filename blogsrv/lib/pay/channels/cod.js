'use strict';


module.exports = {
  key: 'cod',
  label: '货到付款',
  scene: 'any',

  fields: [
    { k: 'note', label: '提示语', ph: '快递到了当面付款，可以先验货' },
    { k: 'limit', label: '单笔上限（元）', ph: '留空不限' },
  ],

  
  ready(cfg) {
    return { ok: true, miss: [] };
  },

  
  async create(session, cfg, order) {
    const lim = String((cfg && cfg.limit) || '').trim();
    if (lim) {
      const maxFen = Math.round(parseFloat(lim) * 100);
      if (Number.isFinite(maxFen) && session.amount > maxFen) {
        return { ok: false, err: '货到付款单笔不超过 ¥' + lim + '，这单超了' };
      }
    }
    return {
      ok: true,
      pay_url: '',
      raw: JSON.stringify({ mode: 'cod', note: (cfg && cfg.note) || '' }),
    };
  },

  
  async notify() {
    return { ok: false, err: '货到付款没有回调' };
  },

  ack() {
    return { status: 200, body: 'ok' };
  },

  async query() {
    return { ok: true, status: 'none' };
  },
};
