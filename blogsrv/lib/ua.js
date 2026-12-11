
const BROWSERS = [
  [/MicroMessenger\/([\d.]+)/i, 'WeChat', 1],
  [/QQBrowser\/([\d.]+)/i, 'QQ浏览器', 1],
  [/UCBrowser\/([\d.]+)/i, 'UC', 1],
  [/Quark\/([\d.]+)/i, '夸克', 1],
  [/(?:HuaweiBrowser|HBPC)\/([\d.]+)/i, '华为浏览器', 1],
  [/MiuiBrowser\/([\d.]+)/i, '小米浏览器', 1],
  [/Edg(?:e|A|iOS)?\/([\d.]+)/i, 'Edge', 1],
  [/OPR\/([\d.]+)|Opera[ /]([\d.]+)/i, 'Opera', 1],
  [/Firefox\/([\d.]+)/i, 'Firefox', 1],
  [/CriOS\/([\d.]+)/i, 'Chrome', 1],
  [/FxiOS\/([\d.]+)/i, 'Firefox', 1],
  [/Chrome\/([\d.]+)/i, 'Chrome', 1],
  [/Version\/([\d.]+).*Safari\//i, 'Safari', 1],
  [/Safari\//i, 'Safari', 0],
  [/curl\/([\d.]+)/i, 'curl', 1],
  [/python-requests\/([\d.]+)/i, 'python', 1],
  [/node-fetch|undici/i, 'Node', 0],
];

const OSES = [
  [/Windows NT 10\.0/i, 'Windows 10/11'],
  [/Windows NT 6\.3/i, 'Windows 8.1'],
  [/Windows NT 6\.1/i, 'Windows 7'],
  [/Windows NT 6\.0/i, 'Windows Vista'],
  [/Windows NT 5\.1/i, 'Windows XP'],
  [/Windows Phone/i, 'Windows Phone'],
  [/Windows/i, 'Windows'],
  [/iPad/i, 'iPadOS'],
  [/iPhone|iPod/i, 'iOS'],
  [/HarmonyOS/i, 'HarmonyOS'],
  [/Android\s?([\d.]+)?/i, 'Android'],
  [/CrOS/i, 'ChromeOS'],
  [/Mac OS X\s?([\d_]+)?/i, 'macOS'],
  [/Ubuntu/i, 'Ubuntu'],
  [/Fedora/i, 'Fedora'],
  [/Linux/i, 'Linux'],
  [/FreeBSD/i, 'FreeBSD'],
];

function firstOf(list, ua) {
  for (const [re, name, verGroup] of list) {
    const m = re.exec(ua);
    if (m) {
      const raw = verGroup ? m[verGroup] || '' : '';
      const ver = raw ? String(raw).split('.')[0].slice(0, 3) : '';
      return { name, ver };
    }
  }
  return { name: '', ver: '' };
}

function parse(ua) {
  const s = String(ua || '');
  if (!s) return { browser: '', version: '', os: '', device: '' };

  const b = firstOf(BROWSERS, s);
  const o = firstOf(OSES, s);

  let device = 'desktop';
  if (/iPad|Tablet|PlayBook|Silk/i.test(s) || (/Android/i.test(s) && !/Mobile/i.test(s))) device = 'tablet';
  else if (/Mobi|iPhone|iPod|Android.*Mobile|Windows Phone/i.test(s)) device = 'phone';
  if (b.name === 'curl' || b.name === 'python' || b.name === 'Node') device = 'bot';

  return {
    browser: b.name || (s ? '未知' : ''),
    version: b.ver,
    os: o.name,
    device,
  };
}

function label(ua) {
  const p = parse(ua);
  if (!p.browser) return { browser: '', os: '' };
  const v = /^\d{1,3}$/.test(p.version) ? p.version : '';
  return { browser: v ? `${p.browser} ${v}` : p.browser, os: p.os };
}

module.exports = { parse, label };
