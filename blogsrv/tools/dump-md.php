<?php
/**
 * 用老站自己的 Markdown.php 渲染全部正文，结果存成 JSONL。
 * 目的：给 JS 版当"标准答案"，比对渲染是否逐字节一致。
 *
 * 用法：sudo php dump-md.php /tmp/md-php.jsonl
 */
declare(strict_types=1);
require '/www/wwwroot/laolv.org/core/Markdown.php';

$out = $argv[1] ?? '/tmp/md-php.jsonl';

require '/www/wwwroot/laolv.org/config.inc.php';
$pdo = new PDO(
    'mysql:host=' . DB_HOST . ';port=' . DB_PORT . ';dbname=' . DB_NAME . ';charset=utf8mb4',
    DB_USER, DB_PASS,
    [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]
);

function e(string $s): string {
    return htmlspecialchars($s, ENT_QUOTES, 'UTF-8');
}

$fh = fopen($out, 'w');
$n = 0;
// 只取有正文的：中文原文 + 译文都测（译文的标点/换行习惯不同，更容易暴露差异）
$sql = "SELECT CONCAT('c', id) AS k, content FROM ye_contents WHERE content IS NOT NULL AND content <> ''
        UNION ALL
        SELECT CONCAT('p', id) AS k, content FROM ye_poly_contents WHERE content IS NOT NULL AND content <> ''";
foreach ($pdo->query($sql) as $r) {
    $html = Markdown::render((string)$r['content']);
    fwrite($fh, json_encode(['k' => $r['k'], 'src' => $r['content'], 'html' => $html],
        JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE) . "\n");
    $n++;
}
fclose($fh);
echo "渲染 $n 条 → $out\n";
