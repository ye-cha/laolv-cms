'use strict';

/**
 * 新人第一屏引导卡（P0-8，2026-11-25）
 *
 * ★ 三条都要，少一条就别显示：
 *   ① 规则（/rules 一定存在）
 *   ② 自我介绍帖（它必须真的存在 —— 站长没指定就不出这一项，
 *      不做"点了 404"的按钮。产品观：用户拿到的东西必须能直接用）
 *   ③ 版块入口（有版块就出）
 *   如果只剩①③，卡片照样显示 —— 两个真能点的入口，好过一张整齐但有一半点不通的卡。
 *
 * ★ 关闭用 form POST 而不是纯 JS：POST 才能写服务端标记（换设备也不再出现）。
 *   JS 只在同一个动作里顺手写一次 localStorage，作用是"万一请求失败，本机也不再烦他"。
 */

const { esc } = require('../lib/md');

function card(o) {
  const lang = o.lang || 'zh';
  const intro = Number(o.introTopicId) || 0;
  const cats = Array.isArray(o.cats) ? o.cats.slice(0, 5) : [];

  const steps = [
    `<li>
      <a class="guide-go" href="/rules">读 3 条社区规则</a>
      <span class="guide-why">30 秒，省掉后面所有的误会</span>
    </li>`,
  ];
  if (intro) {
    steps.push(`<li>
      <a class="guide-go" href="/topic/${intro}#reply">去「自我介绍」回一句</a>
      <span class="guide-why">有人应你，比什么都管用</span>
    </li>`);
  }
  if (cats.length) {
    steps.push(`<li>
      <span class="guide-go guide-go-flat">挑一个你关心的版块</span>
      <span class="guide-cats">${cats.map(c =>
        `<a href="/category/${esc(c.slug)}">${esc(c.name)}<i>${Number(c.topic_count) || 0}</i></a>`).join('')}</span>
    </li>`);
  }

  return `<section class="guide" id="guide" aria-label="新手引导">
  <form class="guide-x-form" method="post" action="/guide/off">
    <button class="guide-x" type="submit" title="不再显示" aria-label="不再显示这个引导">×</button>
  </form>
  <h2 class="guide-h">第一次来，从这里开始</h2>
  <ol class="guide-steps">${steps.join('')}</ol>
  <p class="guide-ft">关掉之后不会再出现。你也可以随时从顶部「社区规则」找回这些。</p>
</section>
<script>
/* 与服务端标记双写：POST 万一失败，本机也不再显示。
   读的时候只看"关过了"这一个键，不做版本号 —— 卡片改版时再弹一次只会让人烦。 */
(function () {
  try {
    if (localStorage.getItem('lv_guide_off') === '1') {
      var el = document.getElementById('guide');
      if (el) el.remove();
      return;
    }
    var f = document.querySelector('.guide-x-form');
    if (f) f.addEventListener('submit', function () {
      try { localStorage.setItem('lv_guide_off', '1'); } catch (e) {}
    });
  } catch (e) {}
})();
</script>`;
}

module.exports = { card };
