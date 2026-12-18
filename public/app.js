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

// ---------- إعلانات Google AdSense ----------
let ADS = { enabled: false };
function adUnit(slot) {
  return `<span class="ad-label">إعلان</span><ins class="adsbygoogle" style="display:block" data-ad-client="${ADS.client}" data-ad-slot="${slot}" data-ad-format="auto" data-full-width-responsive="true"></ins>`;
}
function pushAd(box) {
  if (!box) return;
  const ins = box.querySelector('ins.adsbygoogle:not([data-adsbygoogle-status])');
  if (ins) try { (window.adsbygoogle = window.adsbygoogle || []).push({}); } catch {}
}
async function initAds() {
  try { ADS = await fetch('/api/ads').then((r) => r.json()); } catch { return; }
  if (!ADS.enabled || !ADS.client) return;
  if (!document.querySelector('script[src*="adsbygoogle.js"]')) {
    const sc = document.createElement('script');
    sc.async = true; sc.crossOrigin = 'anonymous';
    sc.src = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=' + ADS.client;
    document.head.appendChild(sc);
  }
  if (ADS.slotTop) { const box = $('#adTop'); box.innerHTML = adUnit(ADS.slotTop); box.hidden = false; pushAd(box); }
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
      ${ADS.enabled && ADS.slotArticle ? `<div class="ad-article" id="adArticle">${adUnit(ADS.slotArticle)}</div>` : ''}
    </div>`;
  $('#modal').hidden = false;
  pushAd($('#adArticle'));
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


// ===================== الصفحات الثابتة =====================
const UPDATED = 'آخر تحديث: ديسمبر 2026';
const PAGES = {
  about: { title: 'من نحن', html: `
    <p><b>الأبيض ميديا</b> منصة إخبارية عربية إلكترونية، تجمع لك أحدث الأخبار المحلية في سلطنة عُمان والأخبار العربية والدولية من مصادر إخبارية موثوقة، وتعرضها في مكان واحد بشكل مرتب وسهل.</p>
    <h2>رسالتنا</h2>
    <p>أن نوفر للقارئ العربي متابعة سريعة وشاملة للأخبار لحظة بلحظة، مع احترام حقوق المصادر وذكر اسم كل مصدر ورابط خبره الأصلي.</p>
    <h2>كيف نعمل</h2>
    <ul>
      <li>نتابع مجموعة من المواقع والوكالات الإخبارية، ونجلب أحدث أخبارها تلقائياً على مدار الساعة.</li>
      <li>نصنّف الأخبار في أقسام: محليات، عربي، دولي، اقتصاد، رياضة، تقنية.</li>
      <li>نعرض عنوان الخبر وملخصه مع اسم المصدر، وزر لقراءة الخبر كاملاً في موقعه الأصلي.</li>
    </ul>
    <h2>قيمنا</h2>
    <ul>
      <li><b>الدقة:</b> ننقل الأخبار من مصادرها كما هي ونذكر المصدر دائماً.</li>
      <li><b>السرعة:</b> تحديث مستمر لتصلك الأخبار فور نشرها.</li>
      <li><b>الحياد:</b> نعرض الأخبار من مصادر متنوعة دون تحيز.</li>
    </ul>
    <p>لأي ملاحظة أو اقتراح يسعدنا تواصلك عبر صفحة <a href="#/page/contact">تواصل معنا</a>.</p>` },
  contact: { title: 'تواصل معنا', html: `
    <p>يسعدنا تواصلك معنا لأي استفسار أو اقتراح أو ملاحظة، أو لطلب إزالة محتوى. اكتب رسالتك وسنرد عليك في أقرب وقت على بريدك الإلكتروني.</p>
    <form class="cform" id="contactForm" novalidate>
      <div><label for="cName">الاسم</label><input id="cName" name="name" required maxlength="80" autocomplete="name"></div>
      <div><label for="cEmail">البريد الإلكتروني</label><input id="cEmail" name="email" type="email" required maxlength="120" dir="ltr" autocomplete="email"></div>
      <div class="full"><label for="cSubject">نوع الرسالة</label>
        <select id="cSubject" name="subject"><option>استفسار عام</option><option>اقتراح أو ملاحظة</option><option>تصحيح خبر</option><option>طلب إزالة محتوى</option><option>إعلانات وتعاون</option></select></div>
      <div class="full"><label for="cMessage">الرسالة</label><textarea id="cMessage" name="message" required maxlength="3000"></textarea></div>
      <input class="hp" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
      <div class="cmsg" id="cMsg" role="status"></div>
      <button type="submit">إرسال الرسالة</button>
    </form>` },
  copyright: { title: 'حقوق النشر', html: `
    <h2>حقوق الأخبار</h2>
    <p>الأخبار المعروضة في الأبيض ميديا تُجمع من مصادرها عبر خلاصات الأخبار المتاحة للعامة. حقوق كل خبر ونصه الكامل وصوره محفوظة لمصدره الأصلي، ويظهر اسم المصدر مع كل خبر.</p>
    <p>نعرض عنوان الخبر وملخصاً قصيراً فقط، مع رابط مباشر لقراءة الخبر كاملاً في موقع المصدر، ولا ننسخ المقالات كاملة.</p>
    <h2>حقوق الموقع</h2>
    <p>اسم <b>الأبيض ميديا</b> وشعارها وتصميم الموقع وتنظيم المحتوى ملك للأبيض ميديا، ولا يجوز نسخها أو استخدامها دون إذن مسبق.</p>
    <h2>طلب إزالة محتوى</h2>
    <p>إذا كنت مالك محتوى وترى أن عرضه في موقعنا يخالف حقوقك، أرسل لنا طلباً عبر صفحة <a href="#/page/contact">تواصل معنا</a> واختر "طلب إزالة محتوى"، مع رابط الخبر وما يثبت ملكيتك، وسنراجعه ونزيله في أسرع وقت.</p>
    <h2>إخلاء المسؤولية</h2>
    <p>المحتوى المنشور يعبّر عن مصادره، والأبيض ميديا غير مسؤولة عن دقة ما تنشره المصادر الخارجية أو عن محتوى المواقع التي ننقلك إليها.</p>` },
  privacy: { title: 'سياسة الخصوصية', html: `
    <p>نحترم خصوصيتك. توضح هذه السياسة المعلومات التي نتعامل معها عند استخدامك موقع الأبيض ميديا وكيف نستخدمها.</p>
    <h2>المعلومات التي نجمعها</h2>
    <ul>
      <li><b>عند تصفح الموقع:</b> لا نطلب منك تسجيل حساب، ولا نجمع معلومات شخصية عنك.</li>
      <li><b>عند التواصل معنا:</b> نحفظ الاسم والبريد الإلكتروني والرسالة التي ترسلها عبر نموذج التواصل، لنتمكن من الرد عليك فقط.</li>
      <li><b>سجلات تقنية:</b> قد يسجل خادم الاستضافة معلومات تقنية عامة مثل عنوان IP ونوع المتصفح لأغراض الأمان وتشغيل الموقع.</li>
    </ul>
    <h2>ملفات تعريف الارتباط (Cookies)</h2>
    <p>يُستخدم ملف واحد لتسجيل دخول المشرفين إلى لوحة التحكم. كما يعرض الموقع إعلانات من <b>Google AdSense</b>، وتستخدم جوجل وشركاؤها ملفات تعريف الارتباط لعرض الإعلانات بناءً على زياراتك السابقة لهذا الموقع ومواقع أخرى.</p>
    <h2>الإعلانات</h2>
    <p>يمكنك إيقاف الإعلانات المخصصة من <a href="https://adssettings.google.com" target="_blank" rel="noopener">إعدادات الإعلانات في جوجل</a>، ومعرفة المزيد عن طريقة استخدام جوجل للبيانات من <a href="https://policies.google.com/technologies/partner-sites" target="_blank" rel="noopener">هذه الصفحة</a>.</p>
    <h2>خدمات خارجية</h2>
    <p>تُعرض صور الأخبار من مواقع مصادرها، ويُحمّل خط الموقع من خدمة Google Fonts، وقد تتلقى هذه الجهات معلومات تقنية عامة عند تحميلها. وعند الضغط على رابط خبر تنتقل إلى موقع المصدر، وتنطبق عليه سياسة خصوصيته.</p>
    <h2>مشاركة المعلومات</h2>
    <p>لا نبيع معلوماتك ولا نشاركها مع أي طرف آخر، إلا إذا طلبت جهة رسمية ذلك وفق القانون.</p>
    <h2>حقوقك</h2>
    <p>يمكنك طلب حذف رسائلك وبياناتك التي أرسلتها لنا في أي وقت عبر صفحة <a href="#/page/contact">تواصل معنا</a>.</p>
    <h2>تعديل السياسة</h2>
    <p>قد نحدّث هذه السياسة من وقت لآخر، ويظهر تاريخ آخر تحديث أعلى الصفحة.</p>` },
};

function renderPage(slug) {
  const pg = PAGES[slug];
  if (!pg) return renderHome();
  setActive('-');
  document.title = `${pg.title} | الأبيض ميديا`;
  main.innerHTML = `<article class="page-box"><h1>${pg.title}</h1><div class="updated">${UPDATED}</div><div class="bar"></div>${pg.html}</article>`;
  const f = $('#contactForm');
  if (f) f.onsubmit = async (e) => {
    e.preventDefault();
    const msg = $('#cMsg'), btn = f.querySelector('button');
    const body = Object.fromEntries(new FormData(f));
    if (!body.name.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email) || body.message.trim().length < 5) {
      msg.className = 'cmsg err'; msg.textContent = 'تأكد من كتابة الاسم والبريد الإلكتروني والرسالة.'; return;
    }
    btn.disabled = true; btn.textContent = 'جاري الإرسال…';
    try {
      const r = await fetch('/api/contact', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'تعذر الإرسال');
      f.reset(); msg.className = 'cmsg ok'; msg.textContent = 'شكراً لتواصلك! وصلت رسالتك وسنرد عليك قريباً.';
    } catch (err) { msg.className = 'cmsg err'; msg.textContent = err.message; }
    btn.disabled = false; btn.textContent = 'إرسال الرسالة';
  };
}

function route() {
  const h = location.hash;
  window.scrollTo(0, 0);
  let m;
  if ((m = h.match(/^#\/cat\/(\w+)/))) return renderList({ category: m[1] });
  if ((m = h.match(/^#\/search\/(.+)/))) return renderList({ q: decodeURIComponent(m[1]) });
  if ((m = h.match(/^#\/page\/(\w+)/))) return renderPage(m[1]);
  return renderHome();
}

(async function init() {
  $('#today').textContent = new Date().toLocaleDateString('ar-OM', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  $('#year').textContent = new Date().getFullYear();
  CATS = await fetch('/api/categories').then((r) => r.json());
  $('#cats').innerHTML = `<a href="#/" data-cat="">الرئيسية</a>` + CATS.map((c) => `<a href="#/cat/${c.id}" data-cat="${c.id}">${c.name}</a>`).join('');
  initAds();
  window.addEventListener('hashchange', route);
  route();
  // تحديث تلقائي للصفحة الرئيسية كل 5 دقائق
  setInterval(() => { if (!location.hash || location.hash === '#/') renderHome(); }, 5 * 60 * 1000);
})();
