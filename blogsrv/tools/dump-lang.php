<?php
/**
 * 把老站 9 个语言包 → 一个 JSON（{lang: {key: text}}）
 * 直接复用现成翻译，不重造。
 *
 * 用法：php dump-lang.php /tmp/lv-lang.json
 */
declare(strict_types=1);
$out = $argv[1] ?? '/tmp/lv-lang.json';
$dir = '/www/wwwroot/laolv.org/lang';

// 老站文件名 → 我们的语言码
$map = [
    'zh_CN.php' => 'zh', 'zh_TW.php' => 'tw', 'en_US.php' => 'en',
    'ja_JP.php' => 'ja', 'ko_KR.php' => 'ko', 'fr_FR.php' => 'fr',
    'es_ES.php' => 'es', 'ru_RU.php' => 'ru', 'ar_SA.php' => 'ar',
];

$all = [];
foreach ($map as $file => $code) {
    $p = $dir . '/' . $file;
    if (!is_file($p)) { fwrite(STDERR, "缺文件 $file\n"); continue; }
    $arr = require $p;
    if (!is_array($arr)) { fwrite(STDERR, "$file 返回值不是数组\n"); continue; }
    $all[$code] = $arr;
}

// 以中文为基准，报告哪些语言缺 key（缺了会回落中文，但要先知道）
$base = array_keys($all['zh'] ?? []);
$report = [];
foreach ($all as $code => $dict) {
    $miss = array_values(array_diff($base, array_keys($dict)));
    $report[$code] = count($miss);
    if ($miss) fwrite(STDERR, "$code 缺 " . count($miss) . " 条: " . implode(', ', array_slice($miss, 0, 8)) . "\n");
}

file_put_contents($out, json_encode($all, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT));
echo "语言包 " . count($all) . " 种，基准 " . count($base) . " 个 key → $out\n";
foreach ($report as $c => $n) echo "  $c: " . (count($base) - $n) . "/" . count($base) . "\n";
