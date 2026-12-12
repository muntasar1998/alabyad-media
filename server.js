// الأبيض ميديا — منصة أخبار تجمع الأخبار تلقائياً من مصادر RSS و API
const express = require('express');
const Parser = require('rss-parser');
const cron = require('node-cron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// قراءة ملف .env إن وجد (للتشغيل على الجهاز)
try {
  for (const line of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
} catch {}

const API_EVERY_MIN = parseInt(process.env.API_EVERY_MIN || '60', 10); // مصادر API تُجلب كل ساعة لتوفير الحصة اليومية
const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'alabyad123';
const IS_VERCEL = !!process.env.VERCEL; // على Vercel: لا يوجد خادم دائم ولا قرص دائم
const DATA_DIR = process.env.DATA_DIR || (IS_VERCEL ? '/tmp/alabyad-data' : path.join(__dirname, 'data'));
const FETCH_EVERY_MIN = parseInt(process.env.FETCH_EVERY_MIN || '15', 10);
const MAX_ARTICLES = 2000;
const DB_FILE = path.join(DATA_DIR, 'db.json');

const CATEGORIES = [
  { id: 'local', name: 'محليات' },
  { id: 'arab', name: 'عربي' },
  { id: 'world', name: 'دولي' },
  { id: 'economy', name: 'اقتصاد' },
  { id: 'sports', name: 'رياضة' },
  { id: 'tech', name: 'تقنية' },
];

const gnews = (q) =>
  `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=ar&gl=OM&ceid=OM:ar`;

// المصادر الافتراضية — يمكن تعديلها من لوحة التحكم
const DEFAULT_SOURCES = [
  { name: 'أخبار سلطنة عُمان', url: gnews('سلطنة عمان'), category: 'local' },
  { name: 'محافظة جنوب الباطنة ونخل', url: gnews('نخل OR "جنوب الباطنة"'), category: 'local' },
  { name: 'أثير', url: 'https://www.atheer.om/feed/', category: 'local' },
  { name: 'بي بي سي عربي', url: 'https://feeds.bbci.co.uk/arabic/rss.xml', category: 'arab' },
  { name: 'فرانس 24', url: 'https://www.france24.com/ar/rss', category: 'world' },
  { name: 'DW عربية', url: 'https://rss.dw.com/rdf/rss-ar-all', category: 'world' },
  { name: 'سي إن إن بالعربية', url: 'https://arabic.cnn.com/api/v1/rss/rss.xml', category: 'world' },
  { name: 'اقتصاد عُمان', url: gnews('اقتصاد عمان'), category: 'economy' },
  { name: 'الرياضة العمانية', url: gnews('الرياضة العمانية'), category: 'sports' },
  { name: 'البوابة العربية للأخبار التقنية', url: 'https://aitnews.com/feed/', category: 'tech' },
];

// ---------- قاعدة البيانات (ملف JSON بسيط) ----------
const newId = () => crypto.randomBytes(6).toString('hex');
let db;
function loadDb() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (fs.existsSync(DB_FILE)) {
    try { db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); } catch { db = null; }
  }
  if (!db) {
    db = {
      sources: DEFAULT_SOURCES.map((s) => ({ id: newId(), active: true, lastFetch: null, lastError: null, lastCount: 0, ...s })),
      articles: [],
    };
  }
  db.settings = db.settings || { apiKey: '', apiProvider: 'auto' };
  db.settings.telegram = db.settings.telegram || { token: '', chatId: '', enabled: false, since: null };
  db.settings.webhook = db.settings.webhook || { url: '', enabled: false, since: null };
  db.sources.forEach((s) => { s.type = s.type || 'rss'; });
  if (getApiKey()) ensureApiSources();
  saveDb();
}
let saveTimer = null;

// ---------- إعدادات API الأخبار ----------
const getApiKey = () => process.env.NEWS_API_KEY || (db.settings && db.settings.apiKey) || '';
const DEFAULT_API_SOURCES = [
  { name: 'عُمان (API)', url: 'عمان', category: 'local' },
  { name: 'الخليج والعرب (API)', url: 'السعودية OR الإمارات OR قطر OR الكويت', category: 'arab' },
  { name: 'الاقتصاد (API)', url: 'اقتصاد OR النفط OR البورصة', category: 'economy' },
  { name: 'كرة القدم (API)', url: 'كرة القدم', category: 'sports' },
];
function ensureApiSources() {
  if (db.sources.some((s) => s.type === 'api')) return;
  for (const s of DEFAULT_API_SOURCES) db.sources.push({ id: newId(), type: 'api', active: true, lastFetch: null, lastError: null, lastCount: 0, ...s });
}

// يجرب NewsAPI.org ثم GNews.io ويحفظ الخدمة التي نجحت
async function apiRequest(provider, query, key) {
  const q = encodeURIComponent(query);
  const url = provider === 'newsapi'
    ? `https://newsapi.org/v2/everything?q=${q}&language=ar&sortBy=publishedAt&pageSize=40&apiKey=${key}`
    : `https://gnews.io/api/v4/search?q=${q}&lang=ar&sortby=publishedAt&max=25&apikey=${key}`;
  const r = await fetch(url, { headers: { 'User-Agent': 'AlAbyadMedia/1.0' }, signal: AbortSignal.timeout(15000) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || data.status === 'error' || data.errors) {
    const msg = data.message || (Array.isArray(data.errors) ? data.errors.join(' ') : JSON.stringify(data.errors || '')) || `HTTP ${r.status}`;
    const err = new Error(`${provider}: ${msg}`);
    err.auth = r.status === 401 || r.status === 403 || /apiKey|key/i.test(msg);
    throw err;
  }
  return (data.articles || []).map((a) => ({
    title: a.title, summary: a.description || '', link: a.url,
    image: a.urlToImage || a.image || null, source: a.source && a.source.name, published: a.publishedAt,
  }));
}
async function fetchApi(query) {
  const key = getApiKey();
  if (!key) throw new Error('لم يتم إدخال مفتاح API');
  const pref = db.settings.apiProvider;
  const order = pref === 'newsapi' || pref === 'gnews' ? [pref] : ['newsapi', 'gnews'];
  let lastErr;
  for (const p of order) {
    try {
      const items = await apiRequest(p, query, key);
      if (pref === 'auto') { db.settings.apiProvider = p; saveDb(); }
      return items;
    } catch (e) { lastErr = e; if (!e.auth) break; }
  }
  throw lastErr;
}
function saveDb() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const tmp = DB_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db));
    fs.renameSync(tmp, DB_FILE);
  }, 200);
}

// ---------- جلب الأخبار ----------
const parser = new Parser({
  timeout: 15000,
  headers: { 'User-Agent': 'Mozilla/5.0 (AlAbyadMedia RSS Reader)' },
  customFields: { item: [['media:content', 'mediaContent', { keepArray: true }], ['media:thumbnail', 'mediaThumb'], 'source'] },
});

const stripHtml = (s = '') => String(s).replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
const cut = (s, n) => (s.length > n ? s.slice(0, n).replace(/\s+\S*$/, '') + '…' : s);

function findImage(item) {
  if (item.enclosure && item.enclosure.url && /image|jpe?g|png|webp/i.test(item.enclosure.type || item.enclosure.url)) return item.enclosure.url;
  const mc = item.mediaContent;
  if (Array.isArray(mc)) for (const m of mc) if (m && m.$ && m.$.url) return m.$.url;
  if (item.mediaThumb && item.mediaThumb.$ && item.mediaThumb.$.url) return item.mediaThumb.$.url;
  const html = item['content:encoded'] || item.content || '';
  const m = /<img[^>]+src=["']([^"']+)["']/i.exec(html);
  return m ? m[1] : null;
}

async function rssItems(src) {
  const feed = await parser.parseURL(src.url);
  return (feed.items || []).slice(0, 40).map((item) => {
    let title = stripHtml(item.title || '');
    // Google News يضع اسم الموقع في نهاية العنوان
    const isGoogle = src.url.includes('news.google.com');
    let origin = isGoogle ? (typeof item.source === 'string' ? item.source : (item.source && item.source._) || null) : null;
    const dash = title.lastIndexOf(' - ');
    if (isGoogle && dash > 0) { origin = origin || title.slice(dash + 3); title = title.slice(0, dash); }
    return { title, summary: item.contentSnippet || item.summary || item.content || '', link: item.link || item.guid, image: findImage(item), source: origin, published: item.isoDate || item.pubDate };
  });
}

async function fetchSource(src) {
  const items = src.type === 'api' ? await fetchApi(src.url) : await rssItems(src);
  const known = new Set(db.articles.map((a) => a.link));
  const knownTitles = new Set(db.articles.map((a) => a.title));
  let added = 0;
  for (const it of items) {
    const title = stripHtml(it.title || '').replace(/\s+-\s+[^-]{2,40}$/, src.type === 'api' ? '' : '$&');
    if (!it.link || !title || title === '[Removed]' || known.has(it.link) || knownTitles.has(title)) continue;
    let summary = stripHtml(it.summary || '');
    if (summary.startsWith(title)) summary = '';
    const d = new Date(it.published || Date.now());
    db.articles.push({
      id: newId(), title, summary: cut(summary, 280), link: it.link,
      image: it.image && /^https?:\/\//.test(it.image) ? it.image : null,
      sourceId: src.id, source: it.source || src.name, category: src.category,
      published: (isNaN(d) ? new Date() : d).toISOString(), fetchedAt: new Date().toISOString(),
      pinned: false, hidden: false,
    });
    known.add(it.link); knownTitles.add(title);
    added++;
  }
  return added;
}

let fetching = false;
async function fetchAll(force = false) {
  if (fetching) return { busy: true };
  fetching = true;
  let total = 0;
  try {
    const now = Date.now();
    const active = db.sources.filter((s) => s.active && (s.type !== 'api' || force || !s.lastFetch || now - new Date(s.lastFetch) >= API_EVERY_MIN * 60000 - 30000));
    await Promise.all(active.map(async (src) => {
      try {
        const n = await fetchSource(src);
        src.lastCount = n; src.lastError = null; total += n;
      } catch (e) {
        src.lastError = String(e.message || e).slice(0, 200);
      }
      src.lastFetch = new Date().toISOString();
    }));
    db.articles.sort((a, b) => new Date(b.published) - new Date(a.published));
    if (db.articles.length > MAX_ARTICLES) {
      const keep = db.articles.filter((a) => a.pinned);
      const rest = db.articles.filter((a) => !a.pinned).slice(0, MAX_ARTICLES - keep.length);
      db.articles = [...keep, ...rest].sort((a, b) => new Date(b.published) - new Date(a.published));
    }
    saveDb();
    console.log(`[${new Date().toISOString()}] تم جلب ${total} خبر جديد`);
    postToSocial().catch((e) => console.log('Social:', e.message));
  } finally { fetching = false; }
  return { added: total };
}

// ---------- النشر التلقائي في قناة تيليجرام ----------
const SITE_URL = process.env.SITE_URL || 'https://alabyadmedia.com';
const MAX_AGE_HOURS = 6; // لا يُنشر خبر أقدم من 6 ساعات
const tgCfg = () => {
  const t = db.settings.telegram;
  return { token: process.env.TELEGRAM_BOT_TOKEN || t.token, chatId: process.env.TELEGRAM_CHAT_ID || t.chatId, enabled: t.enabled };
};
const tgReady = () => { const c = tgCfg(); return !IS_VERCEL && c.enabled && c.token && c.chatId; };
const escTg = (s) => String(s || '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const CAT_TAG = { local: '#محليات', arab: '#عربي', world: '#دولي', economy: '#اقتصاد', sports: '#رياضة', tech: '#تقنية' };

async function tgCall(method, body) {
  const { token } = tgCfg();
  const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000),
  });
  const data = await r.json().catch(() => ({}));
  if (!data.ok) throw new Error(data.description || `HTTP ${r.status}`);
  return data.result;
}

async function sendArticle(a) {
  const { chatId } = tgCfg();
  const text = `${a.pinned ? '🔴 <b>عاجل</b>\n' : ''}<b>${escTg(a.title)}</b>\n\n${a.summary ? escTg(a.summary) + '\n\n' : ''}📰 ${escTg(a.source)} · ${CAT_TAG[a.category] || ''}`;
  const reply_markup = { inline_keyboard: [[{ text: 'اقرأ الخبر كاملاً', url: a.link }, { text: 'الأبيض ميديا', url: SITE_URL }]] };
  if (a.image) {
    try { return await tgCall('sendPhoto', { chat_id: chatId, photo: a.image, caption: text.slice(0, 1024), parse_mode: 'HTML', reply_markup }); }
    catch { /* إذا فشلت الصورة نرسل نصاً */ }
  }
  return tgCall('sendMessage', { chat_id: chatId, text, parse_mode: 'HTML', reply_markup, link_preview_options: { is_disabled: true } });
}

// ---------- الإرسال إلى Make (قناة واتساب) عبر Webhook ----------
const whCfg = () => { const w = db.settings.webhook; return { url: process.env.MAKE_WEBHOOK_URL || w.url, enabled: w.enabled }; };
function waText(a) {
  return `${a.pinned ? '🔴 *عاجل*\n' : ''}*${a.title}*\n\n${a.summary ? a.summary + '\n\n' : ''}📰 ${a.source}\n🔗 ${a.link}\n\n🌐 الأبيض ميديا: ${SITE_URL}`;
}
async function sendWebhook(a, test = false) {
  const { url } = whCfg();
  const r = await fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(15000),
    body: JSON.stringify({ test, title: a.title, summary: a.summary || '', link: a.link, image: a.image || '', hasImage: !!a.image,
      source: a.source, category: a.category, pinned: !!a.pinned, text: waText(a), site: SITE_URL, published: a.published }),
  });
  if (!r.ok) throw new Error(`HTTP ${r.status} ${(await r.text()).slice(0, 100)}`);
}

// ---------- محرك النشر في المنصات ----------
const CHANNELS = [
  { key: 'telegram', flag: 'tgPosted', ready: () => tgReady(), send: (a) => sendArticle(a) },
  { key: 'webhook', flag: 'whPosted', ready: () => { const c = whCfg(); return !IS_VERCEL && c.enabled && c.url; }, send: (a) => sendWebhook(a) },
];
let socialBusy = false;
async function postToSocial() {
  if (socialBusy) return;
  socialBusy = true;
  try {
    let changed = false;
    for (const ch of CHANNELS) {
      if (!ch.ready()) continue;
      const st = db.settings[ch.key];
      const since = new Date(st.since || 0), cutoff = Date.now() - MAX_AGE_HOURS * 3600000;
      const open = (a) => !a.hidden && !a[ch.flag] && new Date(a.fetchedAt) >= since;
      // الأخبار المثبتة الجديدة (حتى 3) + خبر محلي واحد أحدث من 6 ساعات في كل دورة
      const queue = [
        ...db.articles.filter((a) => a.pinned && open(a)).slice(0, 3),
        ...db.articles.filter((a) => !a.pinned && a.category === 'local' && open(a) && new Date(a.published) >= cutoff).slice(0, 1),
      ];
      for (const a of queue) {
        try { await ch.send(a); a[ch.flag] = true; st.lastPost = new Date().toISOString(); st.lastError = null; changed = true; }
        catch (e) { st.lastError = String(e.message).slice(0, 200); changed = true; break; }
      }
    }
    if (changed) saveDb();
  } finally { socialBusy = false; }
}

// ---------- الخادم ----------
const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '100kb' }));
app.use(express.static(path.join(__dirname, 'public')));

const publicArticle = ({ hidden, fetchedAt, tgPosted, whPosted, ...a }) => a;

// على Vercel: تُجلب الأخبار عند الزيارة إذا مر وقت التحديث (بدل المؤقت الدائم)
let lastRun = 0;
async function ensureFresh(req, res, next) {
  if (!IS_VERCEL) return next();
  const stale = Date.now() - lastRun > FETCH_EVERY_MIN * 60000;
  if (stale && !fetching) {
    lastRun = Date.now();
    const job = fetchAll();
    if (!db.articles.length) await job.catch(() => {});
    else { try { require('@vercel/functions').waitUntil(job); } catch { job.catch(() => {}); } }
  }
  next();
}
app.use(['/api/home', '/api/articles', '/rss.xml'], ensureFresh);

app.get('/api/categories', (req, res) => res.json(CATEGORIES));

app.get('/api/articles', (req, res) => {
  const { category, q, source } = req.query;
  const page = Math.max(1, parseInt(req.query.page || '1', 10));
  const limit = Math.min(60, Math.max(1, parseInt(req.query.limit || '24', 10)));
  let list = db.articles.filter((a) => !a.hidden);
  if (category) list = list.filter((a) => a.category === category);
  if (source) list = list.filter((a) => a.source === source);
  if (q) {
    const t = String(q).trim().toLowerCase();
    list = list.filter((a) => a.title.toLowerCase().includes(t) || a.summary.toLowerCase().includes(t));
  }
  res.json({ total: list.length, page, items: list.slice((page - 1) * limit, page * limit).map(publicArticle) });
});

app.get('/api/home', (req, res) => {
  const visible = db.articles.filter((a) => !a.hidden);
  const pinned = visible.filter((a) => a.pinned);
  const withImg = visible.filter((a) => a.image && !a.pinned);
  const featured = [...pinned, ...withImg, ...visible].filter((a, i, arr) => arr.indexOf(a) === i).slice(0, 5);
  const ticker = [...pinned, ...visible].filter((a, i, arr) => arr.indexOf(a) === i).slice(0, 12);
  const sections = CATEGORIES.map((c) => ({ ...c, items: visible.filter((a) => a.category === c.id).slice(0, 6).map(publicArticle) }));
  res.json({ featured: featured.map(publicArticle), ticker: ticker.map((a) => ({ id: a.id, title: a.title, link: a.link })), sections, lastUpdate: db.sources.reduce((m, s) => (s.lastFetch && s.lastFetch > m ? s.lastFetch : m), '') });
});

// صفحة خلاصة RSS خاصة بالمنصة
app.get('/rss.xml', (req, res) => {
  const esc = (s) => String(s).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
  const items = db.articles.filter((a) => !a.hidden).slice(0, 50).map((a) =>
    `<item><title>${esc(a.title)}</title><link>${esc(a.link)}</link><description>${esc(a.summary)}</description><pubDate>${new Date(a.published).toUTCString()}</pubDate><source>${esc(a.source)}</source></item>`).join('');
  res.type('application/rss+xml').send(`<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>الأبيض ميديا</title><link>${esc(req.protocol + '://' + req.get('host'))}</link><description>آخر الأخبار</description>${items}</channel></rss>`);
});

app.get('/health', (req, res) => res.json({ ok: true, articles: db.articles.length }));

// ---------- لوحة التحكم ----------
// رمز دخول موقّع (يعمل حتى مع عدة نسخ من الخادم)
const sign = (exp) => crypto.createHmac('sha256', 'am:' + ADMIN_PASSWORD).update(String(exp)).digest('hex');
const makeToken = () => { const exp = Date.now() + 7 * 24 * 3600 * 1000; return `${exp}.${sign(exp)}`; };
function validToken(t) {
  const [exp, sig] = String(t || '').split('.');
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  const a = Buffer.from(sig), b = Buffer.from(sign(exp));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function getCookie(req, name) {
  const m = (req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).find(([k]) => k === name);
  return m ? decodeURIComponent(m[1]) : null;
}
function requireAdmin(req, res, next) {
  const t = getCookie(req, 'am_admin');
  if (validToken(t)) return next();
  res.status(401).json({ error: 'غير مصرح' });
}
app.post('/api/admin/login', (req, res) => {
  const pw = String((req.body && req.body.password) || '');
  const a = Buffer.from(pw), b = Buffer.from(ADMIN_PASSWORD);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.status(401).json({ error: 'كلمة المرور غير صحيحة' });
  const token = makeToken();
  res.setHeader('Set-Cookie', `am_admin=${token}; HttpOnly; Path=/; Max-Age=604800; SameSite=Lax${req.secure || req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}`);
  res.json({ ok: true });
});
app.post('/api/admin/logout', (req, res) => {
  res.setHeader('Set-Cookie', 'am_admin=; Path=/; Max-Age=0');
  res.json({ ok: true });
});
app.get('/api/admin/me', requireAdmin, (req, res) => res.json({ ok: true }));

app.get('/api/admin/stats', requireAdmin, (req, res) => {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  res.json({
    articles: db.articles.length,
    today: db.articles.filter((a) => new Date(a.fetchedAt) >= today).length,
    sources: db.sources.length,
    activeSources: db.sources.filter((s) => s.active).length,
    failing: db.sources.filter((s) => s.active && s.lastError).length,
    everyMin: FETCH_EVERY_MIN,
    fetching,
  });
});

app.get('/api/admin/sources', requireAdmin, (req, res) => res.json(db.sources));
app.post('/api/admin/sources', requireAdmin, async (req, res) => {
  const { name, url, category } = req.body || {};
  const type = req.body.type === 'api' ? 'api' : 'rss';
  if (!name || !url || (type === 'rss' && !/^https?:\/\//.test(url)) || !CATEGORIES.some((c) => c.id === category)) return res.status(400).json({ error: 'تأكد من الاسم والرابط والقسم' });
  const src = { id: newId(), type, name: String(name).slice(0, 80), url: String(url).slice(0, 300), category, active: true, lastFetch: null, lastError: null, lastCount: 0 };
  db.sources.push(src);
  saveDb();
  try { src.lastCount = await fetchSource(src); src.lastError = null; } catch (e) { src.lastError = String(e.message || e).slice(0, 200); }
  src.lastFetch = new Date().toISOString();
  db.articles.sort((a, b) => new Date(b.published) - new Date(a.published));
  saveDb();
  res.json(src);
});
app.patch('/api/admin/sources/:id', requireAdmin, (req, res) => {
  const s = db.sources.find((x) => x.id === req.params.id);
  if (!s) return res.status(404).json({ error: 'غير موجود' });
  const { name, url, category, active } = req.body || {};
  if (name) s.name = String(name).slice(0, 80);
  if (url && (s.type === 'api' || /^https?:\/\//.test(url))) s.url = String(url).slice(0, 300);
  if (category && CATEGORIES.some((c) => c.id === category)) s.category = category;
  if (typeof active === 'boolean') s.active = active;
  saveDb();
  res.json(s);
});
app.delete('/api/admin/sources/:id', requireAdmin, (req, res) => {
  db.sources = db.sources.filter((x) => x.id !== req.params.id);
  if (req.query.withArticles === '1') db.articles = db.articles.filter((a) => a.sourceId !== req.params.id);
  saveDb();
  res.json({ ok: true });
});
app.post('/api/admin/test-source', requireAdmin, async (req, res) => {
  try {
    const feed = await parser.parseURL(String((req.body && req.body.url) || ''));
    res.json({ ok: true, title: feed.title, count: (feed.items || []).length, sample: (feed.items || []).slice(0, 3).map((i) => stripHtml(i.title)) });
  } catch (e) { res.json({ ok: false, error: String(e.message || e).slice(0, 200) }); }
});
app.post('/api/admin/fetch', requireAdmin, async (req, res) => res.json(await fetchAll(true)));

const maskKey = (k) => (k ? k.slice(0, 4) + '••••••••' + k.slice(-4) : '');
app.get('/api/admin/settings', requireAdmin, (req, res) => res.json({
  apiKey: maskKey(getApiKey()), fromEnv: !!process.env.NEWS_API_KEY, apiProvider: db.settings.apiProvider, apiEveryMin: API_EVERY_MIN,
}));
app.post('/api/admin/settings', requireAdmin, async (req, res) => {
  const { apiKey, apiProvider } = req.body || {};
  if (typeof apiKey === 'string' && apiKey.trim() && !apiKey.includes('•')) db.settings.apiKey = apiKey.trim();
  if (apiKey === '') db.settings.apiKey = '';
  if (['auto', 'newsapi', 'gnews'].includes(apiProvider)) db.settings.apiProvider = apiProvider;
  if (getApiKey()) ensureApiSources();
  saveDb();
  res.json({ ok: true });
});
app.get('/api/admin/telegram', requireAdmin, (req, res) => {
  const c = tgCfg(), t = db.settings.telegram;
  res.json({ token: c.token ? c.token.slice(0, 6) + '••••••' + c.token.slice(-4) : '', chatId: c.chatId || '', enabled: !!t.enabled,
    lastPost: t.lastPost || null, lastError: t.lastError || null, posted: db.articles.filter((a) => a.tgPosted).length, vercel: IS_VERCEL });
});
app.post('/api/admin/telegram', requireAdmin, (req, res) => {
  const t = db.settings.telegram, { token, chatId, enabled } = req.body || {};
  if (typeof token === 'string' && token.trim() && !token.includes('•')) t.token = token.trim();
  if (typeof chatId === 'string') t.chatId = chatId.trim();
  if (typeof enabled === 'boolean') { if (enabled && !t.enabled) t.since = new Date().toISOString(); t.enabled = enabled; }
  saveDb();
  res.json({ ok: true });
});
app.post('/api/admin/telegram/test', requireAdmin, async (req, res) => {
  try {
    const c = tgCfg();
    if (!c.token || !c.chatId) throw new Error('أدخل رمز البوت ومعرّف القناة أولاً');
    await tgCall('sendMessage', { chat_id: c.chatId, text: '✅ تم ربط قناة <b>الأبيض ميديا</b> بنجاح — ستصل الأخبار هنا تلقائياً.', parse_mode: 'HTML' });
    res.json({ ok: true });
  } catch (e) { res.json({ ok: false, error: String(e.message).slice(0, 200) }); }
});
app.post('/api/admin/telegram/post/:id', requireAdmin, async (req, res) => {
  const a = db.articles.find((x) => x.id === req.params.id);
  if (!a) return res.status(404).json({ error: 'غير موجود' });
  try { if (!tgCfg().token || !tgCfg().chatId) throw new Error('تيليجرام غير مضبوط'); await sendArticle(a); a.tgPosted = true; saveDb(); res.json({ ok: true }); }
  catch (e) { res.json({ ok: false, error: String(e.message).slice(0, 200) }); }
});

app.get('/api/admin/webhook', requireAdmin, (req, res) => {
  const c = whCfg(), w = db.settings.webhook;
  res.json({ url: c.url ? c.url.replace(/(.{28}).+(.{4})$/, '$1••••$2') : '', enabled: !!w.enabled, fromEnv: !!process.env.MAKE_WEBHOOK_URL,
    lastPost: w.lastPost || null, lastError: w.lastError || null, posted: db.articles.filter((a) => a.whPosted).length, vercel: IS_VERCEL });
});
app.post('/api/admin/webhook', requireAdmin, (req, res) => {
  const w = db.settings.webhook, { url, enabled } = req.body || {};
  if (typeof url === 'string' && /^https:\/\//.test(url.trim()) && !url.includes('•')) w.url = url.trim();
  if (url === '') w.url = '';
  if (typeof enabled === 'boolean') { if (enabled && !w.enabled) w.since = new Date().toISOString(); w.enabled = enabled; }
  saveDb();
  res.json({ ok: true });
});
app.post('/api/admin/webhook/test', requireAdmin, async (req, res) => {
  try {
    if (!whCfg().url) throw new Error('أدخل رابط Webhook من Make أولاً');
    const a = db.articles.find((x) => x.image && !x.hidden) || db.articles[0];
    if (!a) throw new Error('لا توجد أخبار للتجربة');
    await sendWebhook(a, true);
    res.json({ ok: true, title: a.title });
  } catch (e) { res.json({ ok: false, error: String(e.message).slice(0, 200) }); }
});
app.post('/api/admin/webhook/post/:id', requireAdmin, async (req, res) => {
  const a = db.articles.find((x) => x.id === req.params.id);
  if (!a) return res.status(404).json({ error: 'غير موجود' });
  try { if (!whCfg().url) throw new Error('Make غير مضبوط'); await sendWebhook(a); a.whPosted = true; saveDb(); res.json({ ok: true }); }
  catch (e) { res.json({ ok: false, error: String(e.message).slice(0, 200) }); }
});

app.post('/api/admin/test-api', requireAdmin, async (req, res) => {
  try {
    const items = await fetchApi(String((req.body && req.body.query) || 'عمان'));
    res.json({ ok: true, provider: db.settings.apiProvider, count: items.length, sample: items.slice(0, 3).map((i) => i.title) });
  } catch (e) { res.json({ ok: false, error: String(e.message || e).slice(0, 250) }); }
});

app.get('/api/admin/articles', requireAdmin, (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  let list = db.articles;
  if (q) list = list.filter((a) => a.title.toLowerCase().includes(q) || a.source.toLowerCase().includes(q));
  res.json(list.slice(0, 100));
});
app.patch('/api/admin/articles/:id', requireAdmin, (req, res) => {
  const a = db.articles.find((x) => x.id === req.params.id);
  if (!a) return res.status(404).json({ error: 'غير موجود' });
  if (typeof req.body.pinned === 'boolean') { a.pinned = req.body.pinned; if (a.pinned && !a.tgPosted) { a.fetchedAt = new Date().toISOString(); setTimeout(() => postToSocial().catch(() => {}), 500); } }
  if (typeof req.body.hidden === 'boolean') a.hidden = req.body.hidden;
  saveDb();
  res.json(a);
});
app.delete('/api/admin/articles/:id', requireAdmin, (req, res) => {
  db.articles = db.articles.filter((x) => x.id !== req.params.id);
  saveDb();
  res.json({ ok: true });
});

app.get('/admin', (req, res) => res.sendFile(path.join(__dirname, 'public', 'admin.html')));

// ---------- التشغيل ----------
loadDb();
module.exports = app;

if (require.main === module && !IS_VERCEL) app.listen(PORT, () => {
  console.log(`الأبيض ميديا يعمل على المنفذ ${PORT}`);
  if (ADMIN_PASSWORD === 'alabyad123') console.log('⚠️ غيّر كلمة مرور لوحة التحكم عبر المتغير ADMIN_PASSWORD');
  fetchAll();
  cron.schedule(`*/${FETCH_EVERY_MIN} * * * *`, fetchAll);
});
