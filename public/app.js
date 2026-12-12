// الأبيض ميديا — واجهة الموقع
const $ = (s) => document.querySelector(s);
const main = $('#main');
let CATS = [];
const catName = (id) => (CATS.find((c) => c.id === id) || {}).name || '';
const esc = (s = '') => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : '#');
const cache = new Map();

function timeAgo(iso) {
  const s = Math.max(0, (Date.now() - new Date(iso)) / 1000);
  if (s < 60) return 'الآن';
  const m = Math.floor(s / 60); if (m < 60) return m === 1 ? 'منذ دقيقة' : m === 2 ? 'منذ دقيقتين' : m <= 10 ? `منذ ${m} دقائق` : `منذ ${m} دقيقة`;
  const h = Math.floor(m / 60); if (h < 24) return h === 1 ? 'منذ ساعة' : h === 2 ? 'منذ ساعتين' : h <= 10 ? `منذ ${h} ساعات` : `منذ ${h} ساعة`;
  const d = Math.floor(h / 24); if (d < 7) return d === 1 ? 'منذ يوم' : d === 2 ? 'منذ يومين' : `منذ ${d} أيام`;
  return new Date(iso).toLocaleDateString('ar-OM', { day: 'numeric', month: 'long' });
}

function media(a) {
  const ph = `<div class="ph ${esc(a.category)}">${esc(catName(a.category) || 'الأبيض ميديا')}</div>`;
  if (!a.image) return ph;
  return `<img src="${esc(safeUrl(a.image))}" alt="" loading="lazy" referrerpolicy="no-referrer" data-cat="${esc(a.category)}" onerror="imgFail(this)">`;
}
window.imgFail = (img) => {
  const d = document.createElement('div');
  d.className = 'ph ' + img.dataset.cat;
  d.textContent = catName(img.dataset.cat) || 'الأبيض ميديا';
  img.replaceWith(d);
};

function card(a) {
  cache.set(a.id, a);
  return `<article class="card" data-id="${a.id}">
    <div class="thumb">${media(a)}</div>
    <div class="body">
      <h4>${esc(a.title)}</h4>
      ${a.summary ? `<p>${esc(a.summary)}</p>` : ''}
      <div class="meta"><span class="src">${esc(a.source)}</span><span>${timeAgo(a.published)}</span></div>
    </div>
  </article>`;
}

function feat(a, big) {
  cache.set(a.id, a);
  return `<article class="feat ${big ? 'big' : ''}" data-id="${a.id}">
    ${media(a)}
    <div class="txt">
      <span class="tag">${esc(catName(a.category))}</span>
      <h2>${esc(a.title)}</h2>
      ${big && a.summary ? `<p>${esc(a.summary)}</p>` : ''}
      <div class="meta" style="margin-top:8px"><span class="src">${esc(a.source)}</span><span>${timeAgo(a.published)}</span></div>
    </div>
  </article>`;
}

function setActive(id) {
  document.querySelectorAll('#cats a').forEach((a) => a.classList.toggle('on', a.dataset.cat === (id || '')));
}

async function renderHome() {
  setActive('');
  document.title = 'الأبيض ميديا | آخر الأخبار';
  const data = await fetch('/api/home').then((r) => r.json());
  if (data.lastUpdate) $('#updated').textContent = 'آخر تحديث: ' + timeAgo(data.lastUpdate);
  $('#ticker').innerHTML = data.ticker.map((t) => `<a href="#" data-id="${t.id}">${esc(t.title)}</a>`).join('');
  if (!data.featured.length) {
    main.innerHTML = '<div class="empty">لا توجد أخبار بعد — يتم جلب الأخبار من المصادر الآن، حدّث الصفحة بعد دقيقة.</div>';
    return;
  }
  const [first, ...rest] = data.featured;
  let html = `<section class="hero">${feat(first, true)}<div class="hero-side">${rest.slice(0, 2).map((a) => feat(a)).join('')}</div></section>`;
  for (const s of data.sections) {
    if (!s.items.length) continue;
    html += `<section class="sec"><div class="sec-h"><h3>${esc(s.name)}</h3><a href="#/cat/${s.id}">المزيد ←</a></div><div class="grid">${s.items.map(card).join('')}</div></section>`;
  }
  main.innerHTML = html;
}

let listState = null;
async function renderList({ category, q }) {
  setActive(category);
  listState = { category, q, page: 1 };
  const title = q ? `نتائج البحث عن: ${q}` : catName(category);
  document.title = `${title} | الأبيض ميديا`;
  main.innerHTML = `<div class="list-head"><h1>${esc(title)}</h1><span class="muted" id="count"></span></div><div class="grid" id="list"></div><div id="moreBox"></div>`;
  await loadMore();
}
async function loadMore() {
  const { category, q, page } = listState;
  const p = new URLSearchParams({ page, limit: 24 });
  if (category) p.set('category', category);
  if (q) p.set('q', q);
  const data = await fetch('/api/articles?' + p).then((r) => r.json());
  $('#count').textContent = `${data.total} خبر`;
  $('#list').insertAdjacentHTML('beforeend', data.items.map(card).join(''));
  if (!data.total) $('#list').outerHTML = '<div class="empty">لا توجد أخبار مطابقة.</div>';
  $('#moreBox').innerHTML = page * 24 < data.total ? '<button class="more" id="moreBtn">تحميل المزيد</button>' : '';
  listState.page++;
}

function openArticle(a) {
  const share = `https://wa.me/?text=${encodeURIComponent(a.title + '\n' + a.link + '\nعبر الأبيض ميديا')}`;
  $('#modalBody').innerHTML = `
    <div class="thumb">${media(a)}</div>
    <div class="in">
      <span class="tag">${esc(catName(a.category))}</span>
      <h2>${esc(a.title)}</h2>
      <div class="meta"><span class="src">${esc(a.source)}</span><span>${new Date(a.published).toLocaleString('ar-OM', { dateStyle: 'long', timeStyle: 'short' })}</span></div>
      ${a.summary ? `<p>${esc(a.summary)}</p>` : ''}
      <div class="actions">
        <a class="btn primary" href="${esc(safeUrl(a.link))}" target="_blank" rel="noopener">اقرأ الخبر كاملاً من المصدر ↗</a>
        <a class="btn wa" href="${share}" target="_blank" rel="noopener">مشاركة واتساب</a>
        <button class="btn ghost" id="copyBtn">نسخ الرابط</button>
      </div>
    </div>`;
  $('#modal').hidden = false;
  document.body.style.overflow = 'hidden';
  $('#copyBtn').onclick = () => navigator.clipboard.writeText(a.link).then(() => ($('#copyBtn').textContent = 'تم النسخ ✓'));
}
function closeModal() { $('#modal').hidden = true; document.body.style.overflow = ''; }

document.addEventListener('click', (e) => {
  if (e.target.id === 'moreBtn') return loadMore();
  if (e.target.closest('.modal-x') || e.target.id === 'modal') return closeModal();
  const el = e.target.closest('[data-id]');
  if (el && !e.target.closest('.modal-box')) {
    e.preventDefault();
    const a = cache.get(el.dataset.id);
    if (a) openArticle(a);
    else fetch('/api/articles?limit=60').then((r) => r.json()).then((d) => { d.items.forEach((x) => cache.set(x.id, x)); const f = cache.get(el.dataset.id); if (f) openArticle(f); });
  }
});
document.addEventListener('keydown', (e) => e.key === 'Escape' && closeModal());

$('#searchForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const q = $('#q').value.trim();
  location.hash = q ? '#/search/' + encodeURIComponent(q) : '#/';
});

function route() {
  const h = location.hash;
  window.scrollTo(0, 0);
  let m;
  if ((m = h.match(/^#\/cat\/(\w+)/))) return renderList({ category: m[1] });
  if ((m = h.match(/^#\/search\/(.+)/))) return renderList({ q: decodeURIComponent(m[1]) });
  return renderHome();
}

(async function init() {
  $('#today').textContent = new Date().toLocaleDateString('ar-OM', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  $('#year').textContent = new Date().getFullYear();
  CATS = await fetch('/api/categories').then((r) => r.json());
  $('#cats').innerHTML = `<a href="#/" data-cat="">الرئيسية</a>` + CATS.map((c) => `<a href="#/cat/${c.id}" data-cat="${c.id}">${c.name}</a>`).join('');
  window.addEventListener('hashchange', route);
  route();
  // تحديث تلقائي للصفحة الرئيسية كل 5 دقائق
  setInterval(() => { if (!location.hash || location.hash === '#/') renderHome(); }, 5 * 60 * 1000);
})();
