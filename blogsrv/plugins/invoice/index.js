'use strict';
/* 插件 · 发票助手：把「需要开票」的订单列出来，给一个导出。
   ★ 开票本身是财务流程，我们只整理数据，不接任何开票系统。 */
const esc=s=>String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
function pending(){
  const S=require('../../lib/shop');
  S.ensureSchema();
  try{
    return require('../../lib/admin-db').open().prepare(
      "SELECT * FROM orders WHERE status IN ('paid','shipped','done') ORDER BY id DESC LIMIT 50").all();
  }catch(e){return [];}
}
function render(p){
  const st=(p&&p.settings)||{};
  const rows=pending();
  if(!rows.length) return '';
  const sum=rows.reduce((a,x)=>a+Number(x.amount_paid||x.amount_total||0),0);
  return `<section class="acard pl-inv">
  <div class="acard-h"><h2>开票清单</h2><span class="amuted">最近 ${rows.length} 单</span></div>
  <div class="acard-b">
    <p class="amuted" style="margin:0 0 12px;font-size:13.5px">
      已付款订单合计 <b>¥${(sum/100).toFixed(2)}</b>。
      导出的表可以直接给财务，含纳税人识别号。
    </p>
    <a class="abtn abtn-sm" href="/admin/corp/orders/export?status=paid">导出 CSV</a>
  </div>
</section>`;
}
module.exports={render};
