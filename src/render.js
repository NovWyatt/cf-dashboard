// Dựng HTML cho dashboard. Không dùng thư viện ngoài: CSS, biểu đồ SVG và bộ lọc viết tay.

import { POLICIES } from './limits.js';

const TZ = 'Asia/Ho_Chi_Minh';
const nf = new Intl.NumberFormat('vi-VN');
const nf1 = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 });
const nf2 = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 });
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });
// Tự ghép ngày giờ theo giờ VN: định dạng vi-VN của ICU không thống nhất giữa các môi trường (09-10 / 09/10).
const partsFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
function vn(date) {
  return Object.fromEntries(partsFmt.formatToParts(date).map((x) => [x.type, x.value]));
}
const timeFmt = { format: (d) => { const p = vn(d); return `${p.hour}:${p.minute}`; } };
const fullFmt = { format: (d) => { const p = vn(d); return `${p.day}/${p.month}/${p.year}`; } };

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

function bytes(n) {
  if (!n) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  return `${nf1.format(n / 1024 ** i)} ${u[i]}`;
}

function qty(n, unit) {
  if (unit === 'bytes') return bytes(n);
  if (unit === 'GB-s') return `${nf2.format(n)} GB-s`;
  if (n >= 1e9) return `${nf1.format(n / 1e9)} tỷ`;
  if (n >= 1e6) return `${nf1.format(n / 1e6)} triệu`;
  return nf.format(Math.round(n));
}

const pct = (x) => (x == null ? '' : x < 0.001 && x > 0 ? '<0,1%' : `${nf1.format(x * 100)}%`);
// Ngày của số liệu Analytics là ngày UTC dạng YYYY-MM-DD: cắt chuỗi, không cần đổi múi giờ (nhanh hơn nhiều).
const dayOf = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const timeOf = (iso) => timeFmt.format(new Date(iso));
const dateOf = (iso) => (iso ? fullFmt.format(new Date(iso)) : '');

function ago(iso, now) {
  if (!iso) return '';
  const d = (now - Date.parse(iso)) / 86_400_000;
  if (d < 5 / 1440) return 'vừa xong';
  if (d < 1 / 24) return `${Math.round(d * 1440)} phút trước`;
  if (d < 1) return `${Math.round(d * 24)} giờ trước`;
  if (d < 60) return `${Math.round(d)} ngày trước`;
  return dateOf(iso);
}

function until(iso, now) {
  const mins = Math.max(0, Math.round((Date.parse(iso) - now) / 60000));
  const h = Math.floor(mins / 60);
  return h ? `${h} giờ ${mins % 60} phút` : `${mins} phút`;
}

const dashUrl = (acc, subpath = '') => (acc ? `https://dash.cloudflare.com/${encodeURIComponent(acc)}${subpath}` : null);
const extLink = (href, text, cls = 'dl') => (href
  ? `<a class="${cls}" href="${esc(href)}" target="_blank" rel="noopener">${text}</a>`
  : text);

const STATUS = {
  over: { label: 'Đã vượt', cls: 'over' },
  danger: { label: 'Sắp chạm', cls: 'danger' },
  warn: { label: 'Cần để ý', cls: 'warn' },
  ok: { label: 'An toàn', cls: 'ok' },
  idle: { label: 'Chưa dùng', cls: 'idle' },
  nodata: { label: 'Không có số liệu', cls: 'idle' },
};

const PERIOD = { day: 'hôm nay', month: 'tháng này', total: 'hiện có' };

// ---------- khung trang ----------

const CSS = `
:root{--bg:#f6f5f2;--panel:#fff;--ink:#1d1c1a;--muted:#6d6a63;--faint:#a19d94;--line:#e6e3dc;--track:#eeebe4;
--accent:#e8731a;--ok:#2f8f5b;--warn:#c98a0b;--danger:#d4561c;--over:#c22d2d;--idle:#b9b4aa;--chip:#f1efe9;
--shadow:0 1px 2px rgba(30,25,15,.05),0 4px 16px rgba(30,25,15,.04);color-scheme:light}
@media (prefers-color-scheme:dark){:root{--bg:#141413;--panel:#1c1b1a;--ink:#ecebe7;--muted:#a3a097;--faint:#6f6c66;--line:#2d2b29;--track:#2a2826;
--accent:#f08a3c;--ok:#4cb37d;--warn:#e0a83a;--danger:#ef7a45;--over:#ef5b5b;--idle:#57544f;--chip:#262422;--shadow:none;color-scheme:dark}}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.5 "Segoe UI Variable Text","Segoe UI",system-ui,-apple-system,Roboto,sans-serif;font-feature-settings:"tnum"}
a{color:inherit}
a.dl{text-decoration:none}a.dl:hover{text-decoration:underline;color:var(--accent)}
.wrap{max-width:1200px;margin:0 auto;padding:20px 16px 48px}
header.top{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:18px}
.brand{display:flex;align-items:center;gap:10px;font-weight:600;font-size:15px}
.brand .dot{width:10px;height:10px;border-radius:50%;background:var(--accent);box-shadow:0 0 0 4px color-mix(in srgb,var(--accent) 20%,transparent)}
.brand small{font-weight:400;color:var(--muted)}
.plan{font-size:12px;padding:2px 9px;border-radius:999px;background:var(--chip);color:var(--muted);border:1px solid var(--line)}
.spacer{flex:1}
.meta{color:var(--muted);font-size:13px}
.btn{font:inherit;font-size:13px;padding:6px 12px;border-radius:8px;border:1px solid var(--line);background:var(--panel);color:var(--ink);cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;gap:5px}
.btn:hover{border-color:var(--faint)}
.btn.primary{background:var(--ink);color:var(--bg);border-color:var(--ink)}
form.inline{display:inline}
.hero{background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:20px 22px;box-shadow:var(--shadow);margin-bottom:22px}
.hero h1{margin:0 0 4px;font-size:22px;font-weight:650;letter-spacing:-.01em;display:flex;align-items:center;gap:10px}
.hero p{margin:0;color:var(--muted)}
.hero .chips{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}
.hero .quick{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px;padding-top:12px;border-top:1px solid var(--line)}
.hero .quick a{font-size:12.5px;color:var(--muted);text-decoration:none;padding:3px 9px;border-radius:7px;background:var(--chip);border:1px solid var(--line)}
.hero .quick a:hover{color:var(--ink);border-color:var(--faint)}
.chip{display:inline-flex;align-items:center;gap:7px;padding:5px 10px;border-radius:999px;background:var(--chip);font-size:13px;border:1px solid var(--line)}
.chip b{font-weight:600}
.badge{display:inline-block;width:9px;height:9px;border-radius:50%;background:var(--ok);flex:none}
.badge.warn{background:var(--warn)}.badge.danger{background:var(--danger)}.badge.over{background:var(--over)}.badge.idle{background:var(--idle)}
.notice{margin-top:12px;padding:10px 12px;border-radius:10px;border:1px solid color-mix(in srgb,var(--warn) 45%,var(--line));background:color-mix(in srgb,var(--warn) 9%,var(--panel));font-size:13px}
.notice.bad{border-color:color-mix(in srgb,var(--over) 45%,var(--line));background:color-mix(in srgb,var(--over) 8%,var(--panel))}
.notice ul{margin:6px 0 0;padding-left:18px}
h2{font-size:13px;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);font-weight:600;margin:30px 0 10px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(360px,1fr));gap:14px}
.card{background:var(--panel);border:1px solid var(--line);border-radius:12px;box-shadow:var(--shadow);overflow:hidden}
.card>header{display:flex;align-items:baseline;gap:8px;padding:12px 16px 8px;flex-wrap:wrap}
.card>header h3{margin:0;font-size:15px;font-weight:600}
.card>header span{color:var(--faint);font-size:12px}
.card>header .hlink{margin-left:auto;font-size:12px;color:var(--muted);text-decoration:none}
.card>header .hlink:hover{color:var(--accent);text-decoration:underline}
.meter{padding:10px 16px 12px;border-top:1px solid var(--line)}
.meter .row1{display:flex;align-items:center;gap:8px}
.meter .name{flex:1;min-width:0;font-weight:500}
.meter .num{font-variant-numeric:tabular-nums;white-space:nowrap}
.meter .num small{color:var(--muted)}
.meter .p{width:58px;text-align:right;font-weight:600;font-variant-numeric:tabular-nums}
.bar{position:relative;height:7px;border-radius:99px;background:var(--track);margin:8px 0 6px;overflow:visible}
.bar i{position:absolute;left:0;top:0;bottom:0;border-radius:99px;background:var(--ok);min-width:2px}
.bar i.warn{background:var(--warn)}.bar i.danger{background:var(--danger)}.bar i.over{background:var(--over)}.bar i.idle{background:var(--idle)}
.bar u{position:absolute;top:-3px;bottom:-3px;width:2px;background:var(--ink);opacity:.45;border-radius:2px}
.meter .row2{display:flex;gap:12px;align-items:flex-end}
.meter .facts{flex:1;min-width:0;color:var(--muted);font-size:12.5px}
.meter .facts span+span:before{content:" · ";color:var(--faint)}
.meter .exceed{margin-top:4px;font-size:12.5px;color:var(--danger)}
.spark{flex:none;display:block}
.spark rect{fill:var(--faint);opacity:.55}.spark rect.t{fill:var(--accent);opacity:1}
.spark line{stroke:var(--over);stroke-width:1;stroke-dasharray:3 2;opacity:.7}
.meter.quiet{padding:8px 16px}
.meter.quiet .name{font-weight:400;color:var(--muted)}
.idle-line{padding:10px 16px;border-top:1px solid var(--line);color:var(--faint);font-size:12.5px}
.grid.inv{grid-template-columns:repeat(auto-fill,minmax(420px,1fr))}
table{width:100%;border-collapse:collapse;font-size:13px}
th{text-align:left;font-weight:500;color:var(--muted);font-size:12px;padding:8px 12px;border-bottom:1px solid var(--line);white-space:nowrap}
td{padding:9px 12px;border-bottom:1px solid var(--line);vertical-align:top}
tr:last-child td{border-bottom:0}
tr.hidden{display:none}
td.n,th.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
td .sub{color:var(--muted);font-size:12px}
.tag{display:inline-block;font-size:11.5px;padding:1px 7px;border-radius:6px;background:var(--chip);border:1px solid var(--line);color:var(--muted);margin:1px 3px 1px 0;white-space:nowrap;text-decoration:none}
a.tag:hover{border-color:var(--faint);color:var(--ink)}
.tag.obs{border-color:color-mix(in srgb,var(--accent) 45%,var(--line));color:var(--accent)}
.tag.warn{border-color:color-mix(in srgb,var(--warn) 50%,var(--line));color:var(--warn)}
.tag.bad{border-color:color-mix(in srgb,var(--over) 50%,var(--line));color:var(--over)}
.tag.dormant{opacity:.7}
.hot{color:var(--danger);font-weight:600}
.scroll{overflow-x:auto}
.counts{display:flex;flex-wrap:wrap;gap:8px;padding:14px 16px}
.cnt{padding:8px 12px;border-radius:10px;background:var(--chip);border:1px solid var(--line);min-width:110px}
.cnt.warn{border-color:color-mix(in srgb,var(--warn) 55%,var(--line))}
.cnt b{display:block;font-size:18px;font-weight:650}
.cnt span{color:var(--muted);font-size:12px}
.toolbar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:12px}
.toolbar input[type=search]{font:inherit;font-size:13px;padding:7px 12px;border-radius:8px;border:1px solid var(--line);background:var(--panel);color:var(--ink);min-width:220px;flex:1;max-width:340px}
.pills{display:flex;flex-wrap:wrap;gap:6px}
.pill{font:inherit;font-size:12.5px;padding:5px 10px;border-radius:999px;border:1px solid var(--line);background:var(--panel);color:var(--muted);cursor:pointer}
.pill:hover{border-color:var(--faint);color:var(--ink)}
.pill.on{background:var(--ink);color:var(--bg);border-color:var(--ink)}
details.policy{margin-top:26px}
details.policy>summary{list-style:none;cursor:pointer;padding:13px 16px;font-weight:600;display:flex;align-items:center;gap:8px;user-select:none}
details.policy>summary::-webkit-details-marker{display:none}
details.policy>summary small{font-weight:400;color:var(--muted);margin-left:auto}
.plist{border-top:1px solid var(--line)}
.pitem{padding:11px 16px;border-bottom:1px solid var(--line);font-size:13px}
.pitem:last-child{border-bottom:0}
.pitem .ptop{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:3px}
.pitem p{margin:0;color:var(--muted);font-size:12.5px}
footer{margin-top:28px;color:var(--faint);font-size:12px;line-height:1.7}
.center{min-height:100vh;display:grid;place-items:center;padding:16px}
.login{width:100%;max-width:360px}
.login h1{font-size:18px;margin:0 0 4px}
.login p{color:var(--muted);margin:0 0 16px;font-size:13px}
.login input{width:100%;font:inherit;padding:10px 12px;border-radius:9px;border:1px solid var(--line);background:var(--bg);color:var(--ink);margin-bottom:10px}
.login .err{color:var(--over);font-size:13px;margin-bottom:10px}
.setup{max-width:720px}
.setup code,.setup pre{font-family:ui-monospace,"Cascadia Code",Consolas,monospace;font-size:12.5px}
.setup pre{background:var(--chip);border:1px solid var(--line);border-radius:9px;padding:10px 12px;overflow-x:auto}
@media (max-width:640px){.grid,.grid.inv{grid-template-columns:1fr}.hero h1{font-size:19px}.wrap{padding-top:14px}th,td{padding:8px}}
`;

export function page(title, body) {
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>${esc(title)}</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Ccircle cx='8' cy='8' r='6' fill='%23e8731a'/%3E%3C/svg%3E">
<style>${CSS}</style></head><body>${body}</body></html>`;
}

// ---------- trang đăng nhập / cài đặt ----------

export function loginPage(error) {
  return page('Đăng nhập · Cloudflare', `<div class="center"><form class="card login" method="post" action="/login" style="padding:22px">
<h1>Bảng theo dõi Cloudflare</h1><p>Nhập mật khẩu để xem.</p>
${error ? `<div class="err">${esc(error)}</div>` : ''}
<input type="password" name="password" autocomplete="current-password" autofocus required placeholder="Mật khẩu">
<button class="btn primary" style="width:100%;padding:10px">Vào</button></form></div>`);
}

export function setupPage({ needPassword, needToken, permissions }) {
  const perms = permissions.map((p) => `<li><code>${esc(p)}</code></li>`).join('');
  return page('Cài đặt · Cloudflare', `<div class="wrap setup"><div class="hero">
<h1><span class="badge warn"></span>Cần cài đặt thêm</h1>
<p>Worker đã chạy nhưng chưa có ${[needPassword && 'mật khẩu', needToken && 'API token'].filter(Boolean).join(' và ')}.</p></div>
${needToken ? `<h2>1. Tạo API token (chỉ đọc)</h2><div class="card" style="padding:16px">
<p>Vào <a href="https://dash.cloudflare.com/profile/api-tokens" target="_blank" rel="noopener">My Profile → API Tokens</a> → <b>Create Token</b> → <b>Create Custom Token</b>. Cấp các quyền <b>Read</b> sau:</p>
<ul>${perms}</ul>
<p>Account Resources: chọn đúng tài khoản này. Zone Resources: <i>All zones from an account</i>.</p>
<p>Rồi đặt token vào Worker (chạy trong thư mục <code>cf-dashboard</code>, dán token khi được hỏi):</p>
<pre>wm w secret put CF_API_TOKEN</pre></div>` : ''}
${needPassword ? `<h2>${needToken ? '2' : '1'}. Đặt mật khẩu xem dashboard</h2><div class="card" style="padding:16px">
<pre>wm w secret put DASH_PASSWORD</pre><p>Nên dùng mật khẩu dài (từ 16 ký tự).</p></div>` : ''}
<footer>Sau khi đặt xong, tải lại trang này.</footer></div>`);
}

export function errorPage(message) {
  return page('Lỗi · Cloudflare', `<div class="wrap"><div class="hero"><h1><span class="badge over"></span>Không lấy được số liệu</h1>
<p>${esc(message)}</p><div class="chips"><a class="btn" href="/">Thử lại</a></div></div></div>`);
}

// ---------- dashboard ----------

function spark(points, limit, w = 124, h = 28) {
  if (!points?.length) return '';
  const max = Math.max(...points.map((p) => p.value), 0);
  const showLimit = limit && max >= limit * 0.3;
  const top = Math.max(max, showLimit ? limit : 0) || 1;
  const bw = w / points.length;
  const bars = points.map((p, i) => {
    const bh = p.value > 0 ? Math.max(1.5, (p.value / top) * (h - 2)) : 0;
    const last = i === points.length - 1;
    return `<rect${last ? ' class="t"' : ''} x="${(i * bw + 0.5).toFixed(1)}" y="${(h - bh).toFixed(1)}" width="${Math.max(1, bw - 1).toFixed(1)}" height="${bh.toFixed(1)}"><title>${dayOf(p.date)}: ${nf.format(Math.round(p.value))}</title></rect>`;
  }).join('');
  const line = showLimit ? `<line x1="0" x2="${w}" y1="${(h - (limit / top) * (h - 2)).toFixed(1)}" y2="${(h - (limit / top) * (h - 2)).toFixed(1)}"/>` : '';
  return `<svg class="spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true">${bars}${line}</svg>`;
}

function meterRow(m) {
  const st = STATUS[m.status] || STATUS.ok;
  const fill = Math.min(100, (m.pct || 0) * 100);
  const proj = m.projected && m.projectedPct < 3 ? `<u style="left:calc(${Math.min(100, m.projectedPct * 100).toFixed(2)}% - 1px)" title="Dự kiến"></u>` : '';
  const facts = [];
  if (m.status === 'nodata') facts.push('<span>Token chưa có quyền đọc số liệu này</span>');
  if (m.projected && m.period !== 'total') facts.push(`<span>Dự kiến ${m.period === 'day' ? 'cuối ngày' : 'cuối kỳ'}: ${qty(m.projected, m.unit)}</span>`);
  if (m.eta) {
    facts.push(m.period === 'day' ? `<span class="hot">Chạm hạn mức khoảng ${timeOf(m.eta)}</span>`
      : `<span class="${m.period === 'month' ? 'hot' : ''}">Chạm hạn mức khoảng ${dateOf(m.eta)}</span>`);
  }
  if (m.period === 'total' && m.growthPerDay > 0) facts.push(`<span>Tăng ~${qty(m.growthPerDay, m.unit)}/ngày</span>`);
  if (m.peak) facts.push(`<span>Cao nhất 30 ngày: ${qty(m.peak.value, m.unit)} (${dayOf(m.peak.date)}, ${pct(m.peakPct)})</span>`);
  if (m.breakdown?.length) facts.push(`<span>Dùng nhiều: ${m.breakdown.slice(0, 3).map((b) => `${esc(b.name)} ${qty(b.value, m.unit)}`).join(', ')}</span>`);
  if (m.cost) facts.push(`<span class="hot">Ước tính phí: ${usd.format(m.cost)}</span>`);
  if (m.note) facts.push(`<span>${esc(m.note)}</span>`);
  const name = esc(m.label.replace(/^[^—]+— /, ''));
  const sparkline = m.period === 'total' ? '' : spark(m.spark, m.period === 'day' ? m.limit : null);

  // Mục còn xa hạn mức (kể cả lúc cao nhất 30 ngày): một dòng gọn, chi tiết để trong tooltip.
  const quiet = m.status === 'ok' && !m.eta && !m.cost && Math.max(m.pct || 0, m.projectedPct || 0, m.peakPct || 0) < 0.25;
  if (quiet) {
    const tip = [m.onExceed, ...facts.map((f) => f.replace(/<[^>]+>/g, ''))].join('\n');
    return `<div class="meter quiet" title="${esc(tip)}"><div class="row1"><span class="badge ok"></span><span class="name">${name}</span>
<span class="num">${qty(m.used, m.unit)} <small>/ ${qty(m.limit, m.unit)} ${PERIOD[m.period]}</small></span><span class="p">${pct(m.pct)}</span></div></div>`;
  }

  const exceed = ['warn', 'danger', 'over'].includes(m.status) ? `<div class="exceed">${esc(m.onExceed)}</div>` : '';
  return `<div class="meter" title="${esc(m.onExceed)}">
<div class="row1"><span class="badge ${st.cls}" title="${st.label}"></span><span class="name">${name}</span>
<span class="num">${qty(m.used, m.unit)} <small>/ ${qty(m.limit, m.unit)} ${PERIOD[m.period]}</small></span><span class="p">${pct(m.pct)}</span></div>
<div class="bar"><i class="${st.cls}" style="width:${fill.toFixed(2)}%"></i>${proj}</div>
<div class="row2"><div class="facts">${facts.join('')}</div>${sparkline}</div>${exceed}</div>`;
}

const GROUP_NOTE = {
  Workers: 'gồm cả Pages Functions',
  KV: '',
  D1: '',
  'Durable Objects': '',
  Queues: 'mỗi gói 64 KB = 1 thao tác',
  'Workers AI': '',
  R2: 'tính tiền phần vượt',
  Pages: '',
  Observability: 'log & trace · ước tính',
};

const GROUP_LINK = {
  Workers: '/workers-and-pages',
  KV: '/workers/kv/namespaces',
  D1: '/workers/d1',
  'Durable Objects': '/workers-and-pages',
  Queues: '/workers/queues',
  'Workers AI': '/ai/workers-ai',
  R2: '/r2/overview',
  Pages: '/workers-and-pages',
  Observability: '/workers/observability',
};

function meterCards(meters, plan, acc, observedCount) {
  const groups = new Map();
  for (const m of meters) {
    if (!groups.has(m.group)) groups.set(m.group, []);
    groups.get(m.group).push(m);
  }
  const resetNote = (list) => {
    const periods = new Set(list.map((m) => m.period));
    const parts = [];
    if (periods.has('day')) parts.push('đặt lại 07:00 mỗi ngày');
    if (periods.has('month')) parts.push(plan.kind === 'paid' ? 'theo kỳ hoá đơn' : 'theo tháng');
    return parts.join(' · ');
  };
  const cards = [...groups.entries()].map(([name, list]) => {
    const active = list.filter((m) => m.status !== 'idle');
    const idle = list.filter((m) => m.status === 'idle');
    if (!active.length) return { idleOnly: true, html: `${esc(name)}` };
    const extra = name === 'Observability' && observedCount > 0 ? `${observedCount} Worker bật` : '';
    const note = [GROUP_NOTE[name], extra, resetNote(list)].filter(Boolean).join(' · ');
    const link = GROUP_LINK[name] ? dashUrl(acc, GROUP_LINK[name]) : null;
    return {
      idleOnly: false,
      worst: Math.min(...active.map((m) => ({ over: 0, danger: 1, warn: 2 }[m.status] ?? 3))),
      html: `<section class="card"><header><h3>${esc(name)}</h3><span>${esc(note)}</span>${link ? `<a class="hlink" href="${esc(link)}" target="_blank" rel="noopener">Mở CF ↗</a>` : ''}</header>
${active.map((m) => meterRow(m)).join('')}
${idle.length ? `<div class="idle-line">Chưa dùng: ${idle.map((m) => esc(m.label.replace(/^[^—]+— /, ''))).join(', ')}</div>` : ''}</section>`,
    };
  });
  const shown = cards.filter((c) => !c.idleOnly).sort((a, b) => a.worst - b.worst);
  const unused = cards.filter((c) => c.idleOnly).map((c) => c.html);
  return `<div class="grid">${shown.map((c) => c.html).join('')}</div>
${unused.length ? `<p class="meta" style="margin-top:10px">Chưa dùng dịch vụ: ${unused.join(', ')}.</p>` : ''}`;
}

function obsBadges(obs) {
  if (!obs?.enabled) return '';
  const tags = [];
  if (obs.logs) {
    const r = obs.logRate < 1 ? ` ${Math.round(obs.logRate * 100)}%` : '';
    tags.push(`<span class="tag obs" title="Workers Logs đang bật">Log${r}</span>`);
  }
  if (obs.traces) {
    const r = obs.traceRate < 1 ? ` ${Math.round(obs.traceRate * 100)}%` : '';
    tags.push(`<span class="tag obs" title="Workers Traces đang bật">Trace${r}</span>`);
  }
  return tags.join('');
}

function workersTable(inv, now, plan, acc) {
  const rows = inv.workers.map((w) => {
    const wHref = dashUrl(acc, `/workers/services/view/${encodeURIComponent(w.name)}/production`);
    const search = [w.name, ...w.domains, ...(w.crons || []), ...w.durableObjects].join(' ').toLowerCase();
    const flags = [
      w.errorsToday > 0 ? 'err' : '',
      w.requestsWeek > 0 ? 'active' : '',
      w.dormant ? 'dormant' : '',
      w.observability?.enabled ? 'obs' : '',
      w.crons?.length ? 'cron' : '',
    ].filter(Boolean).join(' ');
    const badges = [
      obsBadges(w.observability),
      w.dormant ? '<span class="tag dormant" title="Không có request trong 30 ngày và không có Cron">Ngủ</span>' : '',
      w.subrequestWarn ? `<span class="tag warn" title="Trung bình ${nf1.format(w.avgSubrequestsToday)} subrequest/request (Free tối đa 50)">Subreq cao</span>` : '',
    ].filter(Boolean).join('');
    const errTitle = w.requestsToday > 0 && w.errorsToday > 0 ? ` title="Tỷ lệ lỗi hôm nay: ${pct(w.errorRateToday)}"` : '';
    return `<tr data-search="${esc(search)}" data-flags="${flags}">
<td><b>${extLink(wHref, esc(w.name))}</b>${badges ? ` ${badges}` : ''}${w.durableObjects.length ? `<div class="sub">Durable Object: ${w.durableObjects.map(esc).join(', ')}</div>` : ''}</td>
<td>${w.domains.length ? w.domains.map((d) => `<a class="tag" href="https://${esc(d)}" target="_blank" rel="noopener">${esc(d)}</a>`).join('') : '<span class="sub">—</span>'}</td>
<td>${w.crons === null ? '<span class="sub">?</span>' : w.crons.length ? w.crons.map((c) => `<span class="tag">${esc(c)}</span>`).join('') : '<span class="sub">—</span>'}</td>
<td class="n">${nf.format(w.requestsToday)}</td><td class="n">${nf.format(w.requestsWeek)}</td>
<td class="n${w.errorsToday ? ' hot' : ''}"${errTitle}>${nf.format(w.errorsToday)}${w.errorsToday && w.requestsToday ? `<div class="sub">${pct(w.errorRateToday)}</div>` : ''}</td>
<td class="n${plan.kind !== 'paid' && w.cpuWarn ? ' hot' : ''}">${w.cpuP99 == null ? '—' : `${nf1.format(w.cpuP99)} ms`}</td>
<td class="n"><span class="sub">${ago(w.modified, now)}</span></td></tr>`;
  }).join('');
  const orphans = inv.orphans.length
    ? `<div class="idle-line">Có request nhưng không còn trong danh sách Worker (đã xoá hoặc chuyển tài khoản): ${inv.orphans.map((o) => `<b>${esc(o.name)}</b> (${nf.format(o.requestsWeek)} request/7 ngày)`).join(', ')}</div>` : '';
  const cfLink = dashUrl(acc, '/workers-and-pages');
  return `<section class="card" data-inv="workers"><header><h3>Workers</h3><span>${inv.workers.length} Worker${inv.subdomain ? ` · ${esc(inv.subdomain)}.workers.dev` : ''}</span>${cfLink ? `<a class="hlink" href="${esc(cfLink)}" target="_blank" rel="noopener">Quản lý trên CF ↗</a>` : ''}</header>
<div class="scroll"><table><thead><tr><th>Tên</th><th>Tên miền</th><th>Cron</th><th class="n">Request hôm nay</th><th class="n">7 ngày</th><th class="n">Lỗi hôm nay</th><th class="n" title="CPU p99 ngày gần nhất có request">CPU p99</th><th class="n">Sửa lần cuối</th></tr></thead>
<tbody>${rows || '<tr><td colspan="8" class="sub">Không có Worker nào</td></tr>'}</tbody></table></div>${orphans}</section>`;
}

function simpleTable(title, note, head, rows, empty, cfLink = null) {
  if (!rows.length) return '';
  return `<section class="card" data-inv="other"><header><h3>${esc(title)}</h3><span>${esc(note)}</span>${cfLink ? `<a class="hlink" href="${esc(cfLink)}" target="_blank" rel="noopener">Mở CF ↗</a>` : ''}</header><div class="scroll"><table><thead><tr>${head.map((h) => `<th${h.n ? ' class="n"' : ''}>${esc(h.t)}</th>`).join('')}</tr></thead>
<tbody>${rows.join('') || `<tr><td colspan="${head.length}" class="sub">${esc(empty)}</td></tr>`}</tbody></table></div></section>`;
}

function policiesSection(checkedOn) {
  const items = POLICIES.map((p) => `<div class="pitem"><div class="ptop"><span class="tag ${p.severity === 'warn' ? 'warn' : ''}">${esc(p.tag)}</span><b>${esc(p.title)}</b><a class="hlink" style="margin-left:auto;font-size:12px" href="${esc(p.url)}" target="_blank" rel="noopener">Tài liệu CF ↗</a></div><p>${esc(p.detail)}</p></div>`).join('');
  return `<details class="card policy"><summary><span>Chính sách & hạn mức Cloudflare cần chú ý</span><small>Đối chiếu ${esc(checkedOn.split('-').reverse().join('/'))} · bấm để mở</small></summary><div class="plist">${items}</div></details>`;
}

const FILTER_SCRIPT = `
(() => {
  const q = document.getElementById('q');
  const pills = [...document.querySelectorAll('.pill')];
  let mode = 'all';
  const apply = () => {
    const term = (q?.value || '').trim().toLowerCase();
    for (const tr of document.querySelectorAll('section[data-inv="workers"] tbody tr[data-search]')) {
      const okText = !term || tr.dataset.search.includes(term);
      const flags = (tr.dataset.flags || '').split(' ');
      const okMode = mode === 'all' || flags.includes(mode);
      tr.classList.toggle('hidden', !(okText && okMode));
    }
    for (const tr of document.querySelectorAll('section[data-inv="other"] tbody tr[data-search]')) {
      const okText = !term || tr.dataset.search.includes(term);
      tr.classList.toggle('hidden', !okText);
    }
  };
  q?.addEventListener('input', apply);
  for (const b of pills) {
    b.addEventListener('click', () => {
      mode = b.dataset.mode;
      for (const x of pills) x.classList.toggle('on', x === b);
      apply();
    });
  }
})();
`;

export function dashboard(s, { cachedAt, fromCache, accountId, nonce }) {
  const now = Date.parse(s.generatedAt);
  const acc = s.account?.id || accountId || '';
  const inv = s.inventory;
  const attention = s.attention;
  const alerts = s.alerts || { cpuHot: s.cpuHot || [], errorHot: [], subrequestHot: [], d1Hot: [], failedPages: [], dormantCount: 0, observedWorkersCount: 0 };
  const worst = attention[0]?.status;
  const hasHealthIssue = alerts.errorHot.length || alerts.d1Hot.length || alerts.failedPages.length || alerts.subrequestHot.length;

  const headline = !attention.length && !hasHealthIssue ? 'Mọi hạn mức & dịch vụ đang an toàn'
    : worst === 'over' ? `${attention.filter((m) => m.status === 'over').length} mục đã vượt hạn mức`
      : attention.length ? `${attention.length} hạn mức cần chú ý`
        : 'Hạn mức an toàn, có cảnh báo vận hành';
  const badge = !attention.length && !hasHealthIssue ? 'ok'
    : worst ? (STATUS[worst] || STATUS.warn).cls
      : alerts.errorHot.length || alerts.failedPages.length ? 'danger' : 'warn';

  const sub = [`Hạn mức theo ngày đặt lại lúc ${timeOf(s.resetAt)} (còn ${until(s.resetAt, now)})`];
  if (s.billing?.baseFeeUsd > 0) {
    sub.push(s.billing.overageUsd > 0
      ? `ước tính hoá đơn: ${usd.format(s.billing.totalEstimatedUsd)} (${usd.format(s.billing.baseFeeUsd)} nền + ${usd.format(s.billing.overageUsd)} vượt)`
      : `phí nền: ${usd.format(s.billing.baseFeeUsd)}/tháng · chưa phát sinh vượt`);
  } else if (s.estimatedCost > 0) {
    sub.push(`ước tính phí phát sinh (R2): ${usd.format(s.estimatedCost)}`);
  }

  const chips = attention.map((m) => `<span class="chip"><span class="badge ${STATUS[m.status].cls}"></span><b>${esc(m.label)}</b> ${pct(Math.max(m.pct, m.projectedPct || 0))}${m.projected && m.projected > m.used ? ' (dự kiến)' : ''}</span>`);

  const notices = [];
  if (s.plan.note) notices.push(`<div class="notice">${esc(s.plan.note)}</div>`);
  if (alerts.errorHot.length) {
    notices.push(`<div class="notice bad"><b>Worker đang có lỗi hôm nay:</b> ${alerts.errorHot.map((w) => `<b>${esc(w.name)}</b> (${nf.format(w.errorsToday)} lỗi / ${nf.format(w.requestsToday)} req, ${pct(w.errorRateToday)})`).join(', ')}.</div>`);
  }
  if (alerts.failedPages.length) {
    notices.push(`<div class="notice bad"><b>Pages deploy gần nhất thất bại:</b> ${alerts.failedPages.map((p) => `<b>${esc(p.name)}</b> (${ago(p.lastDeploy, now)})`).join(', ')}.</div>`);
  }
  if (alerts.d1Hot.length) {
    notices.push(`<div class="notice"><b>Database D1 sắp chạm trần dung lượng mỗi DB (${bytes(alerts.d1Hot[0].maxDbBytes)}):</b> ${alerts.d1Hot.map((d) => `<b>${esc(d.name)}</b> ${bytes(d.size)} (${pct(d.dbPct)})`).join(', ')}.</div>`);
  }
  if (alerts.cpuHot.length) {
    notices.push(`<div class="notice">Gói Free cho mỗi request tối đa 10 ms CPU. Vượt thường xuyên sẽ bị ngắt (lỗi 1102). CPU p99 đang trên 7 ms: ${alerts.cpuHot.map((w) => `<b>${esc(w.name)}</b> ${nf1.format(w.cpuP99)} ms`).join(', ')}.</div>`);
  }
  if (alerts.subrequestHot.length) {
    notices.push(`<div class="notice">Gói Free giới hạn 50 external subrequests/request. Đang cao: ${alerts.subrequestHot.map((w) => `<b>${esc(w.name)}</b> (~${nf1.format(w.avgSubrequestsToday)}/req)`).join(', ')}.</div>`);
  }
  if (s.missingPermissions.length) notices.push(`<div class="notice bad">Token thiếu quyền, một số phần sẽ trống:<ul>${s.missingPermissions.map((p) => `<li><code>${esc(p)}</code></li>`).join('')}</ul></div>`);
  if (s.problems.length) notices.push(`<div class="notice bad">Một số lệnh gọi API lỗi:<ul>${s.problems.map((p) => `<li>${esc(p)}</li>`).join('')}</ul></div>`);

  const quickLinks = acc ? `<div class="quick">
<a href="${esc(dashUrl(acc))}" target="_blank" rel="noopener">Tổng quan CF ↗</a>
<a href="${esc(dashUrl(acc, '/workers-and-pages'))}" target="_blank" rel="noopener">Workers & Pages ↗</a>
<a href="${esc(dashUrl(acc, '/workers/observability'))}" target="_blank" rel="noopener">Observability ↗</a>
<a href="${esc(dashUrl(acc, '/billing'))}" target="_blank" rel="noopener">Billing & Usage ↗</a>
<a href="/api/alerts" target="_blank" rel="noopener">API Alerts (JSON)</a>
<a href="/api/summary?download=1">Tải JSON</a>
</div>` : '';

  const d1Rows = inv.d1.map((d) => {
    const href = dashUrl(acc, `/workers/d1/databases/${encodeURIComponent(d.id)}`);
    return `<tr data-search="${esc(d.name.toLowerCase())}"><td><b>${extLink(href, esc(d.name))}</b></td><td class="n${d.sizeWarn ? ' hot' : ''}">${bytes(d.size)}<div class="sub">${pct(d.dbPct)} / ${bytes(d.maxDbBytes)}</div></td><td class="n">${nf.format(d.rowsReadToday)}</td><td class="n">${nf.format(d.rowsWrittenToday)}</td></tr>`;
  });
  const kvRows = inv.kv.map((k) => {
    const href = dashUrl(acc, `/workers/kv/namespaces/${encodeURIComponent(k.id)}`);
    return `<tr data-search="${esc(k.name.toLowerCase())}"><td><b>${extLink(href, esc(k.name))}</b></td><td class="n">${bytes(k.size)}</td><td class="n">${k.keys == null ? '—' : nf.format(k.keys)}</td><td class="n">${nf.format(k.readsToday)}</td><td class="n">${nf.format(k.writesToday)}</td></tr>`;
  });
  const r2Rows = inv.r2.map((b) => {
    const href = dashUrl(acc, `/r2/default/buckets/${encodeURIComponent(b.name)}`);
    const ia = b.storageClass && /infrequent/i.test(b.storageClass) ? ' <span class="tag">IA</span>' : '';
    return `<tr data-search="${esc(b.name.toLowerCase())}"><td><b>${extLink(href, esc(b.name))}</b>${ia}${b.location ? `<div class="sub">${esc(b.location)}</div>` : ''}</td><td class="n">${bytes(b.size)}</td><td class="n">${b.objects == null ? '—' : nf.format(b.objects)}</td><td class="n">${nf.format(b.classA)}</td><td class="n">${nf.format(b.classB)}</td></tr>`;
  });
  const doRows = inv.durableObjects.map((d) => `<tr data-search="${esc(`${d.className} ${d.script}`.toLowerCase())}"><td><b>${esc(d.className)}</b><div class="sub">${esc(d.script)}${d.sqlite ? ' · SQLite' : ''}</div></td><td class="n">${nf.format(d.requestsToday)}</td><td class="n">${bytes(d.size)}</td></tr>`);
  const queueRows = (inv.queues || []).map((q) => {
    const href = dashUrl(acc, '/workers/queues');
    const detail = (q.writesToday || q.readsToday || q.deletesToday)
      ? `<div class="sub">Ghi ${nf.format(q.writesToday)} · Đọc ${nf.format(q.readsToday)} · Xoá ${nf.format(q.deletesToday)}</div>`
      : '';
    return `<tr data-search="${esc(q.name.toLowerCase())}"><td><b>${extLink(href, esc(q.name))}</b><div class="sub">${q.producers} producer · ${q.consumers} consumer</div></td><td class="n">${nf.format(q.opsToday)}${detail}</td><td class="n">${nf.format(q.opsPeriod)}</td></tr>`;
  });
  const pageRows = inv.pages.map((p) => {
    const href = dashUrl(acc, `/pages/view/${encodeURIComponent(p.name)}`);
    const search = [p.name, ...p.domains, p.branch || ''].join(' ').toLowerCase();
    return `<tr data-search="${esc(search)}"><td><b>${extLink(href, esc(p.name))}</b><div class="sub">nhánh ${esc(p.branch || '?')}</div></td>
<td>${p.domains.map((d) => `<a class="tag" href="https://${esc(d)}" target="_blank" rel="noopener">${esc(d)}</a>`).join('')}</td>
<td class="n">${nf.format(p.buildsMonth)}</td><td class="n"><span class="${p.deployFailed ? 'hot' : 'sub'}">${ago(p.lastDeploy, now)}${p.lastStatus && p.lastStatus !== 'success' ? ` · ${esc(p.lastStatus)}` : ''}</span></td></tr>`;
  });
  const zoneRows = inv.zones.map((z) => {
    const href = dashUrl(acc, `/${encodeURIComponent(z.name)}`);
    const search = [z.name, ...z.hostnames.map((h) => `${h.host} ${h.service}`)].join(' ').toLowerCase();
    return `<tr data-search="${esc(search)}"><td><b>${extLink(href, esc(z.name))}</b><div class="sub">${esc(z.plan)} · ${esc(z.status)}</div></td>
<td>${z.hostnames.length ? z.hostnames.map((h) => `<span class="tag">${esc(h.host)} → ${esc(h.service)}</span>`).join('') : '<span class="sub">chưa gắn Worker nào</span>'}</td></tr>`;
  });

  const counts = inv.counts.map((c) => {
    const warn = c.limit && c.used / c.limit >= 0.7;
    return `<div class="cnt${warn ? ' warn' : ''}"><b>${nf.format(c.used)}${c.limit ? `<small style="font-size:12px;color:var(--muted);font-weight:500"> / ${nf.format(c.limit)}</small>` : ''}</b><span>${esc(c.label)}${c.note ? ` (${esc(c.note)})` : ''}</span></div>`;
  }).join('');

  const errWorkersCount = inv.workers.filter((w) => w.errorsToday > 0).length;
  const activeWorkersCount = inv.workers.filter((w) => w.requestsWeek > 0).length;
  const cronWorkersCount = inv.workers.filter((w) => w.crons?.length).length;

  const filterBar = `<div class="toolbar">
<input id="q" type="search" placeholder="Tìm nhanh Worker, tên miền, D1, KV, R2, Queue..." aria-label="Tìm tài nguyên">
<div class="pills" role="group" aria-label="Lọc Worker">
<button type="button" class="pill on" data-mode="all">Tất cả (${inv.workers.length})</button>
<button type="button" class="pill" data-mode="active">Đang chạy (${activeWorkersCount})</button>
${errWorkersCount ? `<button type="button" class="pill" data-mode="err">Có lỗi (${errWorkersCount})</button>` : ''}
${alerts.observedWorkersCount ? `<button type="button" class="pill" data-mode="obs">Bật Log/Trace (${alerts.observedWorkersCount})</button>` : ''}
${cronWorkersCount ? `<button type="button" class="pill" data-mode="cron">Có Cron (${cronWorkersCount})</button>` : ''}
${alerts.dormantCount ? `<button type="button" class="pill" data-mode="dormant">Ngủ (${alerts.dormantCount})</button>` : ''}
</div></div>`;

  const title = s.account?.name || 'Tài khoản Cloudflare';
  return page(`Cloudflare · ${title}`, `<div class="wrap">
<header class="top"><div class="brand"><span class="dot"></span><span>${esc(title)}</span></div><span class="plan">${esc(s.plan.label)}</span>
<span class="spacer"></span><span class="meta" title="${fromCache ? 'Lấy từ bộ đệm' : 'Vừa lấy mới'}">Cập nhật ${timeOf(cachedAt)}</span>
<form class="inline" method="post" action="/refresh"><button class="btn">Làm mới</button></form><a class="btn" href="/logout">Thoát</a></header>

<section class="hero"><h1><span class="badge ${badge}"></span>${esc(headline)}</h1><p>${sub.map(esc).join(' · ')}</p>
${chips.length ? `<div class="chips">${chips.join('')}</div>` : ''}${notices.join('')}${quickLinks}</section>

<h2>Hạn mức ${s.plan.kind === 'paid' ? 'gói Workers Paid' : 'gói Free'}</h2>
${meterCards(s.meters, s.plan, acc, alerts.observedWorkersCount)}

<h2>Đang chạy</h2>
<section class="card" style="margin-bottom:14px"><div class="counts">${counts}</div></section>
${filterBar}
${workersTable(inv, now, s.plan, acc)}
<div class="grid inv" style="margin-top:14px">
${simpleTable('Pages', `${inv.pages.length} dự án`, [{ t: 'Dự án' }, { t: 'Tên miền' }, { t: 'Build tháng này', n: 1 }, { t: 'Deploy gần nhất', n: 1 }], pageRows, '', dashUrl(acc, '/workers-and-pages'))}
${simpleTable('D1', `${inv.d1.length} database`, [{ t: 'Database' }, { t: 'Dung lượng', n: 1 }, { t: 'Dòng đọc hôm nay', n: 1 }, { t: 'Dòng ghi', n: 1 }], d1Rows, '', dashUrl(acc, '/workers/d1'))}
${simpleTable('KV', `${inv.kv.length} namespace`, [{ t: 'Namespace' }, { t: 'Dung lượng', n: 1 }, { t: 'Khoá', n: 1 }, { t: 'Đọc hôm nay', n: 1 }, { t: 'Ghi', n: 1 }], kvRows, '', dashUrl(acc, '/workers/kv/namespaces'))}
${simpleTable('R2', `${inv.r2.length} bucket`, [{ t: 'Bucket' }, { t: 'Dung lượng', n: 1 }, { t: 'Object', n: 1 }, { t: 'Loại A tháng này', n: 1 }, { t: 'Loại B', n: 1 }], r2Rows, '', dashUrl(acc, '/r2/overview'))}
${simpleTable('Queues', `${(inv.queues || []).length} queue`, [{ t: 'Queue' }, { t: 'Thao tác hôm nay', n: 1 }, { t: 'Trong kỳ', n: 1 }], queueRows, '', dashUrl(acc, '/workers/queues'))}
${simpleTable('Durable Objects', `${inv.durableObjects.length} class`, [{ t: 'Class' }, { t: 'Request hôm nay', n: 1 }, { t: 'Dung lượng', n: 1 }], doRows, '', dashUrl(acc, '/workers-and-pages'))}
${simpleTable('Tên miền', `${inv.zones.length} zone`, [{ t: 'Zone' }, { t: 'Tên miền gắn Worker' }], zoneRows, '', dashUrl(acc))}
</div>

${policiesSection(s.checkedOn)}

<footer>Hạn mức & chính sách đối chiếu theo tài liệu Cloudflare (kiểm tra ${esc(s.checkedOn.split('-').reverse().join('/'))}). Số liệu Analytics có thể trễ vài phút.
Hạn mức ngày tính theo giờ UTC (07:00 giờ Việt Nam). Kỳ tháng ${s.plan.kind === 'paid' ? `tính từ ${esc(dayOf(s.periodStart))} theo kỳ hoá đơn` : 'tính theo tháng dương lịch, gần đúng với kỳ hoá đơn'}.
Dung lượng dự báo theo tốc độ tăng 30 ngày qua. Observability là số ước tính (~1,5 KB/log + trace) vì Cloudflare chưa có API báo dung lượng log thật; số thật xem tại mục Observability trên dash.cloudflare.com.
Bộ đệm làm mới mỗi 5 phút${s.subrequestsUsed != null ? ` · lần lấy này dùng ${s.subrequestsUsed} subrequest` : ''}.</footer>
</div>${nonce ? `<script nonce="${esc(nonce)}">${FILTER_SCRIPT}</script>` : ''}`);
}
