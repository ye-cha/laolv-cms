'use strict';
/* ============================================================================
   内容模型的种子（2026-12-03 · B3）
   ----------------------------------------------------------------------------
   这些是"开箱就有"的字段清单，首次启动时灌进 `content_models` 表。
   灌完之后**库是唯一真源**，改字段去后台改库，不再改这个文件。
   这个文件只保证"新站一装上就有合理的默认字段"，不做别的。

   ★ 字段从**实际数据**反推（2026-12-03 查线上库）：
     product 用到的 spec_ 键 17 个、case 7 个、job 4 个、download 2 个。
     不是我拍脑袋列的 —— 列多了客户看不懂，列少了已有数据读不出来。
   ★ 只加了三个现有数据里没有的字段：price / stock / sku。
     它们标 `trade:1`，是给第 4 章交易系统用的（价格、库存、货号）。
     没有它们，交易内核无处存价格。
   ★ `spec_` 前缀保留：老视图与主题按这个名字读，剥掉就是不可逆的破坏。
   ========================================================================== */

const MODELS = [
  {
    type: 'product',
    name: '茶品',
    seg: 'product',
    icon: 'post',
    schema: [
      { k: 'cover', label: '封面', t: 'image', list: 1 },
      /* ── 交易字段（trade:1 = 只有交易模块能读写）── */
      { k: 'price', label: '价格', t: 'num', unit: '元', trade: 1, list: 1, sort: 1 },
      { k: 'stock', label: '库存', t: 'num', unit: '件', trade: 1, list: 1, hint: '售罄就填 0，前台会显示"暂时缺货"' },
      { k: 'sku', label: '货号', t: 'text', trade: 1, hint: '自己编，发货对单用' },
      /* ── 参数（老数据里已有的键，一个不能少）── */
      { k: 'spec_品类', label: '品类', t: 'text', list: 1 },
      { k: 'spec_原料', label: '原料', t: 'text', list: 1 },
      { k: 'spec_净重', label: '净重', t: 'text' },
      { k: 'spec_规格', label: '规格', t: 'text' },
      { k: 'spec_年份', label: '年份', t: 'num', sort: 1 },
      { k: 'spec_产区', label: '产区', t: 'text' },
      { k: 'spec_级别', label: '级别', t: 'text' },
      { k: 'spec_形制', label: '形制', t: 'text' },
      { k: 'spec_工艺', label: '工艺', t: 'text' },
      { k: 'spec_树龄', label: '树龄', t: 'text' },
      { k: 'spec_树型', label: '树型', t: 'text' },
      { k: 'spec_采制', label: '采制', t: 'text' },
      { k: 'spec_压法', label: '压制', t: 'text' },
      { k: 'spec_众筹', label: '众筹批次', t: 'text' },
      { k: 'spec_限量', label: '限量', t: 'text' },
      { k: 'spec_定位', label: '定位', t: 'text' },
    ],
  },
  {
    type: 'case',
    name: '案例',
    seg: 'case',
    icon: 'page',
    schema: [
      { k: 'cover', label: '封面', t: 'image', list: 1 },
      { k: 'spec_门店', label: '客户 / 门店', t: 'text', list: 1 },
      { k: 'spec_数量', label: '数量', t: 'text' },
      { k: 'spec_交期', label: '交期', t: 'text' },
      { k: 'spec_锁价', label: '锁价', t: 'text' },
      { k: 'spec_连续供货', label: '连续供货', t: 'text' },
      { k: 'spec_批次投诉', label: '批次投诉', t: 'text' },
    ],
  },
  {
    type: 'job',
    name: '招聘',
    seg: 'job',
    icon: 'users',
    schema: [
      { k: 'spec_地点', label: '工作地点', t: 'text', list: 1 },
      { k: 'spec_经验', label: '经验要求', t: 'text', list: 1 },
      { k: 'spec_学历', label: '学历', t: 'text' },
      { k: 'spec_人数', label: '招聘人数', t: 'num' },
    ],
  },
  {
    type: 'download',
    name: '资料',
    seg: 'download',
    icon: 'download',
    schema: [
      { k: 'cover', label: '封面', t: 'image' },
      { k: 'file_url', label: '文件地址', t: 'file', list: 1 },
      { k: 'file_size', label: '文件大小', t: 'text', hint: '上传后自动填，也可以手写' },
    ],
  },
  {
    type: 'doc',
    name: '专页',
    seg: 'doc',
    icon: 'page',
    schema: [
      { k: 'cover', label: '封面', t: 'image' },
    ],
  },
  {
    type: 'post',
    name: '文章',
    seg: '',
    icon: 'post',
    schema: [
      { k: 'cover', label: '封面', t: 'image', list: 1 },
    ],
  },
  {
    type: 'page',
    name: '页面',
    seg: '',
    icon: 'page',
    schema: [
      { k: 'cover', label: '封面', t: 'image' },
    ],
  },
];

module.exports = { MODELS };
