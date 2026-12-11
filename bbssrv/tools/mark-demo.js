'use strict';
/**
 * 【已废弃 · 2026-11-25 当天就被推翻】请用 tools/bbs-seed-users.js
 *
 *   node tools/bbs-seed-users.js --apply
 *
 * ── 这个脚本原来做什么，为什么不做 ──────────────────────────
 * 它当时解决的是「论坛 17 个发言人、账号中心只有 5 个」的**症状**：
 * 把种子署名标成 `is_demo=1`，让统计能分两组报（真实 x 帖 / 演示 y 帖）。
 *
 * 老吕看到的分组报数，直接给了根治方案：
 *   「论坛演示贴不要撤，把这些用户做成真正的用户，那些贴做成真实的用户发帖。」
 *
 * 也就是说：不该"分清"两套，该"合并成一套"。`bbs-seed-users.js` 做的是后者 ——
 * 在 accountd 里给每个署名建真账号，回填帖子 user_id，is_demo 归 0。
 *
 * 留着这个文件而不是删掉，是因为它可能被旧文档、旧的习惯命令引用；
 * 直接删掉会让人以为"命令写错了"，改成一个明确的指路牌更好。
 */

console.log('这个脚本已废弃（2026-11-25）。');
console.log('');
console.log('现在要做的不是"标记演示数据"，而是"把署名变成真账号"：');
console.log('');
console.log('    node tools/bbs-seed-users.js            # 先演练，只报告');
console.log('    node tools/bbs-seed-users.js --apply    # 真改：建账号 + 回填 user_id');
console.log('');
console.log('理由见 bbs-seed-users.js 文件头：老吕要的是一套用户系统，不是两套口径。');
process.exit(2);
