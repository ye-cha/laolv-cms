# AI 爬虫放开 + 伪造蜘蛛治理（2026-12-03）

> 老吕两条指令：
> 1「robots.txt 可以放开 AI 爬虫，但要把 AI 访问单独统计」
> 2「伪造蜘蛛要处理」

## 一、为什么「改了 robots 也没用」—— 真正的开关在 CF 后台

2026-12-03 用 CF API 查清了。**先纠正我上一轮的判断**：
阻断不是「Block AI bots」（`ai_bots_protection` 一直是 `disabled`），
而是 **`ai_training: "disallow"` + `is_robots_txt_managed: true`** 这一对。

四域实测（同一账号下的对照）：

| 域名 | ai_training | is_robots_txt_managed | GPTBot 实测 |
|---|---|---|---|
| laolv.org | `disabled` | `false` | **200**（本来就通） |
| liulanqi.com | `disallow` | `true` | 403 `Your request was blocked.` |
| 51puer.com | `disallow` | `true` | 403 |
| houyue.com | `disallow` | `true` | 403（未改） |

★ **文档说 `disallow` 只写 robots.txt、不强制拦截**，但实测拿 GPTBot UA 打是 **403 硬拦**。
以实测为准：这个字段在本账号下是执行的。
★ 27 个真实 UA 复测：改前 9 个进不来，改后 **25/25 全部 200**。

## 二、CF API 怎么改（可复现）

凭据在 `D://AI//老吕//CF-DNS-Domain.txt`（一个 `cfut_` 用户 token，可管理 4 个域名）。
**不要把它写进代码或记忆**，用时从文件读。

```bash
TOK=$(cat "D:/AI/老吕/CF-DNS-Domain.txt" | tr -d '\r\n')
# 1) 先备份现状（四域都做，回滚就靠它）
curl -H "Authorization: Bearer $TOK" \
  "https://api.cloudflare.com/client/v4/zones/$ZONE/bot_management" -o before.json
# 2) 只传要改的字段
echo '{"ai_training":"disabled","ai_user":"disabled","is_robots_txt_managed":false}' > body.json
curl -X PUT -H "Authorization: Bearer $TOK" -H "Content-Type: application/json" \
  --data-binary @body.json \
  "https://api.cloudflare.com/client/v4/zones/$ZONE/bot_management"
```

两个坑（都踩过）：
1. **PUT 必须用最小 body**。把 `result` 整个回传会 `400 Bad Request`（里面含只读字段）。
2. **PATCH 不被这个 token 支持**（`405 Method not allowed for this authentication scheme`），只能 PUT。
   PUT 用最小 body **不会重置其他字段** —— 已逐字段对比确认。

字段取值（官方文档）：

| 字段 | 类型 | 取值 |
|---|---|---|
| `ai_training` | enum | `disabled` / `disallow` / `block` / `only_on_ad_pages` |
| `ai_search` | enum | `disabled` / `block` / `only_on_ad_pages` |
| `ai_user` | enum | `disabled` / `block` / `only_on_ad_pages` |
| `ai_bots_protection` | enum | `block` / `disabled` / `only_on_ad_pages` |
| `is_robots_txt_managed` | boolean | `true` / `false` |

## 三、改完的结果

| 项 | liulanqi.com | 51puer.com |
|---|---|---|
| AI 爬虫（26 个真 UA） | **25/25 200** | **25/25 200** |
| robots.txt | 4714B，GPTBot `Allow: /`，无 CF 段 | 168B（源站原版，`Allow: /`） |
| 原来被 403 的 | GPTBot / ClaudeBot / PerplexityBot / Perplexity-User / Bytespider / CCBot / Amazonbot / Diffbot / cohere-ai | 同上 |

★ 51puer 的 robots 落到源站原版（168B）：只挡 `/admin/` `/settings/` `/blog/manage`，
**没有任何 AI Disallow**，语义上完全放开；代价是没有 `Content-Signal` 声明。
要补声明得改源站文件（51puer 源码不在我能访问的机器上）或上 Worker，暂时不动。

★ liulanqi 源站那份 robots 是我上一轮写好的 4714B（含 `ai-train=yes,ai-input=yes,use=reference`），
CF 不再注入托管段后，它原样生效。

★ **houyue.com 仍是 `disallow`** —— 它不在这次讨论范围（这次查的是 liulanqi / 51puer）。
同一条 PUT 换 zone id 即可，等你点头。

## 三点五、验证工具的两处修正

`tools/check-ai-access.js` 在实战里暴露两个缺陷，已修：
1. **正文上限 4000 字符**：robots.txt 有 4714B，被截断后 `robotsRule()` 只看到前半段，
   会误报「robots 声明拒绝」。改成 64KB。
2. **报字符数当字节数**：中文注释 3 字节/字，打印 3736B 而文件实为 4714 字节，对不上会以为拿错内容。
   改成 `Buffer.byteLength()`。

## 四、统计侧：AI 访问单独统计（已完成）

### 4.1 蜘蛛统计从 3 类拆成 5 类

| 分类 | 含义 | 为什么单列 |
|---|---|---|
| **AI 引用爬虫** | OAI-SearchBot / PerplexityBot / Claude-SearchBot 等 | **唯一会把真人送过来的一类**，放开后要看的就是它 |
| **AI 训练爬虫** | GPTBot / Bytespider / CCBot 等 | 抓走训练，永不回访；允许它只是为了在模型里留痕迹 |
| 搜索引擎蜘蛛 | Googlebot / 百度 / 搜狗 / 神马 | 常规收录 |
| 其他爬虫 | HeadlessChrome / python-requests 等 | |
| **伪造蜘蛛** | 冒名顶替的（见下） | 量最大、最会污染报表 |

`kind`（training / search）写在 `lib/sources.json` 的 `aiBots` 里，**不在代码里写死名单**。

### 4.1.1 端到端验证：AI 爬虫进来后真的被单独记下了

用 Playwright 带 AI 爬虫 UA 真跑一次页面（页面里的 s.js 会发 `/collect`），实测：

```
GPTBot          上报 1 次 | site=cd4df9c5 u=https://laolv.org/
OAI-SearchBot   上报 1 次 | site=cd4df9c5
ClaudeBot       上报 1 次 | site=cd4df9c5
PerplexityBot   上报 1 次 | site=cd4df9c5
```

入库后分类正确：`bot_ai` + 对应 `kind`，蜘蛛面板显示
`{"AI 引用爬虫":2,"AI 训练爬虫":4,...}`。
**验证完把造出来的 8 行测试数据删掉并重建聚合** —— 不能让自己造的假数据留在生产库里冒充真实抓取。

★★ **两个必须知道的点**：
1. `/collect` 有 **Origin 校验**：站点 `cd4df9c5` 只接受来自 laolv.org 域名的上报，
   拿 liulanqi 页面发 `site=cd4df9c5` 会 403。这是正确的，验的时候别误判成"上报坏了"。
2. 统计脚本必须**在浏览器里执行**才会发 `/collect`。`curl` 只拿 HTML，不会上报 ——
   验"能不能抓"用 curl，验"能不能统计"必须用浏览器。

### 4.1.2 副作用：归档站的页面还在发旧 site_id（会 403）

`laolv.org` 合并后，liulanqi.com 的页面仍嵌着旧 `site=eb92d72f`，而该站已归档
（`enabled=0`）→ `/collect` 返回 403，控制台有一条红字。**数据不写库，符合归档语义**，
但如果哪天要恢复 liulanqi 的统计，记得它是从"恢复那一刻"重新开始，中间这段是空的。


### 4.2 与「AI 引荐」的分工（两者都要看）

- **AI 引荐**（已有面板）：人从 ChatGPT/Kimi 点进来 → 需要 referrer 或 utm 才看得见，量天然少
- **AI 引用爬虫**：AI 来抓 → 放开 robots 后才有数据，是「上架」而不是「成交」

## 五、伪造蜘蛛：判定、迁移、结果

### 5.1 判定（只放硬判据，宁可漏判不可误伤）

```js
// lib/attr.js  isFakeBot(ua, engineName)
① UA 去掉空白后恰好等于引擎名（引擎名先去掉括注）→ 伪造
② UA < 25 字且不含 "Mozilla"                        → 伪造
```

**只对 `searchBots` / `aiBots` 判**：`python-requests` / `curl` / `okhttp` 这类**自报家门**的工具
没有冒充任何人，按长度判会全部误伤（测试抓到过）。
IP 段与频率只作线索，**不进分类** —— IP 库会误判家宽为 IDC，拿它判死会伤到真人。

### 5.2 实测证据

```
伪造样本：UA 就是纯字符串 "YisouSpider"（11 字符，真蜘蛛从不这样写自己）
        51puer 7 天 294,023 次 ≈ 每天 4.2 万次
        IP 4,273 个，全在中国移动段 124.239.12 / 106.8.136-139 / 116.132.252
对照：真神马蜘蛛 UA 带完整 Mozilla 头 + 版本号 + 说明链接，从 IDC 出口，量受站长平台配额约束
```

顺带抓到：`Sogou web spider/4.0`（21 字，缺说明链接）来自**腾讯云**（101.32.239 / 43.134.x / 43.156.x），
不是搜狗机房 —— 也是伪造。真搜狗一律带 `(+http://www.sogou.com/docs/... )`。

### 5.3 迁移结果

| 站 | 改前 bot_search | 改后真蜘蛛 | 伪造（bot_fake） |
|---|---|---|---|
| 51puer 近 7 天 | 293,262（98.9%） | 1,506 | **293,305（98.6%）** |
| liulanqi 近 7 天 | 16,301（58.9%） | 881 | **15,194（94.6%）** |

明细表 `src_category` 改为 `bot_fake` 共 **326,462 行**（11 月 24,292 / 12 月 302,170），
然后 `tools/reagg.js --apply` 重建聚合。聚合键加 `FAKE:` 前缀（见 `lib/agg.js`），
否则伪造的神马与真神马同名会合并成一行。

★ **迁移用代码判定，不要用 SQL 再抄一遍逻辑**：先用 SQL 写了 `length(trim(ua))<25` 的条件，
  和 `isFakeBot()` 必然有出入 —— 同一个判定在两处写死一定不一致。后来用代码重判校准。

## 六、工具

```
tools/check-ai-access.js   # 26 个 AI 爬虫真 UA 打站，分层报「CF 拦 / robots 拒 / 正常」
                           # 放开前后都用它复测，别只看配置文件
tools/ai-audit.js          # 单站来路体检：明确 AI / direct 深页上限 / 伪造占比 / 搜索明细
```

## 七、风险提示

**Bytespider（字节）放开后会非常凶**。robots 里已写 `Crawl-delay: 10`，但多数爬虫不认。
如果放开后它把带宽吃满，在 nginx 层对它单独限速（`limit_req_zone` 按 UA 判定），
而不是重新 Disallow（那等于又退回看不见）。
