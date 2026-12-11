'use strict';
/* ============================================================================
   支付适配器 · 货到付款（cod）
   ----------------------------------------------------------------------------
   ★ 为什么它值得有一个适配器（虽然不"收钱"）：
     很多茶商第一笔生意就是"快递到了再付"。没有这个选项，
     他要么不用在线下单，要么去用别的系统。
   ★ 它也是**唯一不需要任何资质**的支付方式：客户填完地址就能下单，
     订单直接进 paid（"待收款"），发货时收钱。这让"新站没配好商户号"时也能做生意。
   ★ 它不走回调 —— notify 永远不会被调用。留着是为了契约统一（拿掉会漏分支）。
   ========================================================================== */

module.exports = {
  key: 'cod',
  label: '货到付款',
  scene: 'any',

  fields: [
    { k: 'note', label: '提示语', ph: '快递到了当面付款，可以先验货' },
    { k: 'limit', label: '单笔上限（元）', ph: '留空不限' },
  ],

  /** 货到付款没有任何必填配置 —— 这也是它"永远可用"的原因 */
  ready(cfg) {
    return { ok: true, miss: [] };
  },

  /**
   * 下单：直接返回一个"已确认"的结果。
   * ★ 这里把订单当成"待收款"处理：不改状态（仍 pending），
   *   由后台在发货时手动确认收款 —— 不能自动标 paid，钱还没到手。
   */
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

  /** 货到付款没有回调 */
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
