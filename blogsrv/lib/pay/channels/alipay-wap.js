'use strict';
/* 支付宝手机网站支付：与电脑版的逻辑完全相同，只是 method 换成 QUICK_WAP_WAY。
   ★ 单独一个文件（而不是在注册表里映射到同一个模块）：
     这样"一个渠道一个文件"的约定不被破坏，将来手机版要加 quit_url 之类的差异
     不用改内核，直接改这个文件就行。 */
module.exports = require('./alipay-page').wap;
