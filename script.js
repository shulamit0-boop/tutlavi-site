/* ============================================================
   STUDIO TUTLAVI — front-end reproduction of the Base44 "HomeAlt"
   page (normal vertical scroll) + the original rental / signing
   / calendar system preserved intact.
   ============================================================ */

document.documentElement.classList.add('js');

const STUDIO_VIDEO = '/media/studio.mp4';

/* ---------- videos: inject source + autoplay ----------
   Initialized after /api/content resolves (or after a short timeout) so a
   custom uploaded video doesn't cause the default one to download too. */
let videosInited = false;
function initVideos(overrideSrc) {
  videosInited = true;
  document.querySelectorAll('video').forEach(video => {
    // the CMS override applies only to the split-section video
    const src = (video.dataset.role === 'split' ? overrideSrc : null) || video.dataset.videoSrc || STUDIO_VIDEO;
    const source = video.querySelector('source');
    if (source) {
      if (source.getAttribute('src') === src) return;
      source.setAttribute('src', src); source.setAttribute('type', 'video/mp4');
    } else {
      if (video.getAttribute('src') === src) return;
      video.setAttribute('src', src);
    }
    video.muted = true;
    video.setAttribute('playsinline', 'true');
    video.setAttribute('loop', 'true');
    video.setAttribute('autoplay', 'true');
    video.load();
    const tryPlay = () => video.play().catch(() => {});
    tryPlay();
    video.addEventListener('canplay', tryPlay, { once: true });
  });
}
setTimeout(() => { if (!videosInited) initVideos(null); }, 2500);

/* deferred init can leave autoplay stuck in some browsers — kick paused
   autoplay videos on the first interaction / tab focus */
function kickVideos() {
  document.querySelectorAll('video[autoplay]').forEach(v => { if (v.paused) v.play().catch(() => {}); });
}
window.addEventListener('scroll', kickVideos, { once: true, passive: true });
window.addEventListener('pointerdown', kickVideos, { once: true });
document.addEventListener('visibilitychange', () => { if (!document.hidden) kickVideos(); });

/* ---------- editable site content (managed at /admin → "תוכן האתר") ----------
   Overrides stored in KV under the `content` key. Empty/missing value = the
   built-in text in this HTML stays as-is. events: null = defaults, [] = hide. */
const escHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escAttr = (s) => escHtml(String(s == null ? '' : s)).replace(/"/g, '&quot;');

/* per-event registration action in the schedule (external link / register /
   buy ticket). Internal registration needs a stable event id to attach to. */
function regAction(ev) {
  if (ev.reg === 'external' && ev.regUrl) {
    return '<a class="sched-reg" href="' + escAttr(ev.regUrl) + '" target="_blank" rel="noopener">' +
      'הרשמה <span dir="ltr" aria-hidden="true">↗</span></a>';
  }
  if (ev.reg === 'internal' && ev.id) {
    const paid = ev.regMode === 'paid' && ev.price > 0;
    const label = paid ? 'רכישת כרטיס · ₪' + ev.price : 'הרשמה';
    return '<button type="button" class="sched-reg' + (paid ? ' paid' : '') + '" ' +
      'data-ev-reg="1" data-ev-id="' + escAttr(ev.id) + '" data-ev-name="' + escAttr(ev.name) + '" ' +
      'data-ev-date="' + escAttr(ev.date) + '" data-ev-mode="' + (paid ? 'paid' : 'free') + '" ' +
      'data-ev-price="' + (paid ? ev.price : 0) + '" data-ev-img="' + escAttr(ev.img || '') + '">' + escHtml(label) + '</button>';
  }
  return '';
}

fetch('/api/content')
  .then(r => (r.ok ? r.json() : null))
  .catch(() => null)
  .then(c => {
    try { applySiteContent(c); } catch { /* never break the page */ }
    // direct registration link: tutlavi.com/?reg=<event id> opens that event's
    // registration form right away (added 2026-11-02)
    try {
      const regId = new URLSearchParams(location.search).get('reg');
      const btn = regId && [...document.querySelectorAll('[data-ev-reg]')].find(b => b.dataset.evId === regId);
      if (btn) { btn.scrollIntoView({ block: 'center' }); btn.click(); }
    } catch { /* never break the page */ }
    try { initSplitHeadlineFX(); } catch { /* animation is optional */ }
    const t = (c && c.texts) || {};
    const vid = typeof t.splitVideo === 'string' && t.splitVideo.trim() ? t.splitVideo.trim() : null;
    if (!videosInited || vid) initVideos(vid);
  });

/* Kinetic reveal for the "Creativity Canvas…" headline — each line rises and
   scales in one after another (GSAP), adapted from the wonjyou.studio effect
   (snorkltv CodePen). Degrades gracefully: no GSAP / reduced-motion → the line
   simply shows via the normal CSS reveal. */
function initSplitHeadlineFX() {
  const h = document.querySelector('.split-headline');
  if (!h || h.dataset.fx) return;
  h.dataset.fx = '1';

  // wrap each visual line (split on <br>) in a block-level span
  const parts = h.innerHTML.split(/<br\s*\/?>/i);
  h.innerHTML = parts.map(p => '<span class="sh-line">' + p + '</span>').join('');
  const lines = [...h.querySelectorAll('.sh-line')];

  const reduced = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!window.gsap || !lines.length || reduced) return; // show normally via CSS reveal

  // take over from the CSS reveal so it doesn't fight the timeline
  h.classList.remove('reveal');
  h.classList.add('in-view');
  gsap.set(lines, { opacity: 0 });

  let played = false;
  const play = () => {
    if (played) return;
    played = true;
    const tl = gsap.timeline();
    lines.forEach(line => {
      tl.set(line, { opacity: 1 });
      tl.from(line, { duration: 0.55, yPercent: 120, scale: 0.6, ease: 'power3' });
    });
  };

  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((entries) => {
      entries.forEach(e => { if (e.isIntersecting) { play(); io.disconnect(); } });
    }, { threshold: 0.25 });
    io.observe(h);
  } else {
    play();
  }
}

function applySiteContent(c) {
  if (!c) return;
  const t = c.texts || {};
  const has = (k) => typeof t[k] === 'string' && t[k].trim() !== '';

  document.querySelectorAll('[data-edit]').forEach(el => {
    const k = el.dataset.edit;
    if (!has(k)) return;
    el.innerHTML = escHtml(t[k].trim()).replace(/\n/g, '<br>') +
      (el.hasAttribute('data-dot') ? '<span class="dot">.</span>' : '');
  });

  if (has('contactEmail')) {
    const email = t.contactEmail.trim();
    document.querySelectorAll('a[data-email]').forEach(a => {
      a.href = 'mailto:' + email;
      (a.querySelector('span[dir]') || a).textContent = email;
    });
  }
  if (has('contactPhone')) {
    const phone = t.contactPhone.trim();
    const digits = phone.replace(/[^\d+]/g, '');
    document.querySelectorAll('a[data-phone]').forEach(a => {
      a.href = 'tel:' + (digits.startsWith('0') ? '+972' + digits.slice(1) : digits);
      (a.querySelector('span[dir]') || a).textContent = phone;
    });
  }
  if (has('contactInstagram')) {
    const handle = t.contactInstagram.trim()
      .replace(/^https?:\/\/(www\.)?instagram\.com\//, '')
      .replace(/^@/, '')
      .replace(/\/+$/, '');
    document.querySelectorAll('a[data-insta]').forEach(a => {
      a.href = 'https://www.instagram.com/' + handle;
      (a.querySelector('span[dir]') || a).textContent = '@' + handle;
    });
  }
  if (has('heroImage')) {
    // this value lands inside a CSS url(); quotes and parens would let it
    // close the declaration and inject rules of its own
    const src = encodeURI(t.heroImage.trim()).replace(/["'()\\]/g, '');
    const bg = document.querySelector('.hero-bg');
    if (bg && (src.startsWith('/') || /^https?:\/\//i.test(src))) {
      bg.style.backgroundImage =
        'linear-gradient(rgba(255,255,255,.12), rgba(255,255,255,.28)), url("' + src + '")';
    }
    // the hero is a video now, so an uploaded image becomes its poster: the
    // still shown until the loop has enough data to play
    const heroVid = document.querySelector('.hero video');
    if (!bg && heroVid && (src.startsWith('/') || /^https?:\/\//i.test(src))) {
      heroVid.setAttribute('poster', src);
    }
  }
  if (has('footerStudio')) {
    const col = document.getElementById('footerStudioCol');
    if (col) {
      col.querySelectorAll('.footer-static').forEach(s => s.remove());
      t.footerStudio.split('\n').map(l => l.trim()).filter(Boolean).forEach(line => {
        const s = document.createElement('span');
        s.className = 'footer-static';
        s.textContent = line;
        col.appendChild(s);
      });
    }
  }

  if (Array.isArray(c.events)) {
    const section = document.getElementById('schedule');
    const list = document.getElementById('schedList');
    // show only the coming week: today through 7 days ahead (24.11.2026, per Shulamit).
    // drafts (hidden) never show. date is "dd.mm.yyyy"; unparseable/empty dates are kept.
    const SCHED_DAYS_AHEAD = 7;
    const SCHED_DOW = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
    const parseEv = (d) => {
      const m = /^\s*(\d{1,2})\.(\d{1,2})\.(\d{4})\s*$/.exec(d || '');
      return m ? new Date(+m[3], +m[2] - 1, +m[1]) : null;
    };
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const until = new Date(today); until.setDate(until.getDate() + SCHED_DAYS_AHEAD);
    const inWindow = (d) => { const dt = parseEv(d); return !dt || (dt >= today && dt <= until); };
    const visible = c.events
      .filter(ev => ev && ev.hidden !== true && inWindow(ev.date))
      .sort((a, b) => (parseEv(a.date) || today) - (parseEv(b.date) || today));
    if (!visible.length) {
      if (section) section.style.display = 'none';
    } else if (list) {
      if (section) section.style.display = '';
      list.innerHTML = visible.map(ev => {
        const hot = ev.hot ? ' on' : '';
        const dt = parseEv(ev.date);
        const diff = dt ? Math.round((dt - today) / 864e5) : null;
        const img = /^(\/media\/|https:\/\/)/.test(ev.img || '') ? ev.img : '';
        const action = regAction(ev);
        return '<li class="sched-row reveal in-view' + (img ? ' has-img' : '') + '">' +
          (img ? '<img class="sched-img" src="' + escAttr(img) + '" alt="" loading="lazy">' : '<span class="sched-flag' + hot + '"></span>') +
          '<span class="sched-date">' + (dt
            ? '<span class="sched-dow">' + (diff === 0 ? 'היום' : diff === 1 ? 'מחר' : 'יום ' + SCHED_DOW[dt.getDay()]) + '</span>' +
              '<span class="sched-day" dir="ltr">' + dt.getDate() + '.' + (dt.getMonth() + 1) + '</span>'
            : escHtml(ev.date || '')) + '</span>' +
          '<span class="sched-main">' +
            '<span class="sched-name">' + escHtml(ev.name || '') + '</span>' +
            (ev.desc ? '<span class="sched-desc">' + escHtml(ev.desc) + '</span>' : '') +
          '</span>' +
          '<span class="sched-cat">' + escHtml(ev.cat || '') + '</span>' +
          // registration CTA takes the status slot; falls back to the status text
          (action
            ? '<span class="sched-status-col">' + action + '</span>'
            : '<span class="sched-status' + hot + '">' + escHtml(ev.status || '') + '</span>') +
        '</li>';
      }).join('');
      const count = document.getElementById('schedCount');
      if (count) count.textContent = visible.length === 1 ? 'אירוע קרוב אחד' : visible.length + ' אירועים קרובים';
    }
  }
}

/* ---------- scroll reveal ---------- */
const revealEls = [...document.querySelectorAll('.reveal')];
const showReveal = (el) => el.classList.add('in-view');

if ('IntersectionObserver' in window) {
  const revealObserver = new IntersectionObserver((entries) => {
    entries.forEach(e => {
      if (e.isIntersecting) { showReveal(e.target); revealObserver.unobserve(e.target); }
    });
  }, { threshold: 0, rootMargin: '0px 0px -6% 0px' });
  revealEls.forEach(el => revealObserver.observe(el));
  // reveal anything already within the first viewport immediately
  revealEls.forEach(el => { if (el.getBoundingClientRect().top < window.innerHeight) showReveal(el); });
} else {
  // no IO support → just show everything
  revealEls.forEach(showReveal);
}

/* ---------- header state (scrolled + on-dark over the black section) ---------- */
const header = document.getElementById('siteHeader');
const aboutSection = document.getElementById('about');
const playBtn = document.getElementById('playBtn');
const introSection = document.getElementById('intro');
const scheduleSection = document.getElementById('schedule');

function onScroll() {
  const y = window.scrollY;
  header.classList.toggle('scrolled', y > 40);

  // header turns light while the black "about" band sits under it
  if (aboutSection) {
    const r = aboutSection.getBoundingClientRect();
    header.classList.toggle('on-dark', r.top <= 80 && r.bottom >= 80);
  }

  // floating play button stays visible through the scroll and hides once the
  // schedule section reaches the viewport (its top rises into view)
  if (playBtn && scheduleSection) {
    const reachedSchedule = scheduleSection.getBoundingClientRect().top < window.innerHeight;
    playBtn.classList.toggle('hide', reachedSchedule || document.body.classList.contains('menu-open'));
  }
}
window.addEventListener('scroll', onScroll, { passive: true });
onScroll();

/* ---------- full-screen menu overlay ---------- */
const menuOverlay = document.getElementById('menuOverlay');
const menuBtn = document.getElementById('menuBtn');
const menuClose = document.getElementById('menuClose');

function openMenu() {
  menuOverlay.classList.add('open');
  menuOverlay.setAttribute('aria-hidden', 'false');
  menuBtn.setAttribute('aria-expanded', 'true');
  document.body.classList.add('menu-open', 'modal-open');
  if (playBtn) playBtn.classList.add('hide');
}
function closeMenu() {
  menuOverlay.classList.remove('open');
  menuOverlay.setAttribute('aria-hidden', 'true');
  menuBtn.setAttribute('aria-expanded', 'false');
  document.body.classList.remove('menu-open');
  if (!document.getElementById('inquiryModal').classList.contains('open')) {
    document.body.classList.remove('modal-open');
  }
  onScroll();
}
menuBtn.addEventListener('click', () => menuOverlay.classList.contains('open') ? closeMenu() : openMenu());
if (playBtn) playBtn.addEventListener('click', openMenu);
menuClose.addEventListener('click', closeMenu);
menuOverlay.querySelectorAll('.menu-item[href]').forEach(a => a.addEventListener('click', closeMenu));
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && menuOverlay.classList.contains('open')) closeMenu(); });

/* ============================================================
   RENTAL / COLLABORATION SYSTEM  (calendar · signing · contract)
   Preserved from the original site.
   ============================================================ */

const inquiryModal = document.getElementById('inquiryModal');
const inquiryForm = document.getElementById('inquiryForm');
const rentalFields = document.getElementById('rentalFields');
const rentalInputs = rentalFields.querySelectorAll('input');
const formStatus = document.getElementById('formStatus');
/* "מה חשבתם" — the chips are the purpose of the rental. Every one of them is a
   request for the space itself (calendar + hold); "אחר" just adds a free-text
   line, and what is typed there becomes the purpose. */
const typeRadios = inquiryForm.querySelectorAll('input[name="event-purpose"]');
const OTHER_PURPOSE = 'אחר';
const purposeOther = document.getElementById('purposeOther');
const purposeOtherInput = document.getElementById('f-purpose-other');
const typeInput = document.getElementById('f-type');
const dateNoteField = document.getElementById('dateNoteField');
const rentalSteps = document.getElementById('rentalSteps');

/* Selected-state styling for the enquiry-type cards and the contract checkbox
   is driven from here with a class rather than from CSS :has(input:checked).
   :has() needs Safari 15.4+, and the radios are also set programmatically
   (openInquiry checks one, which unchecks its sibling implicitly) — a plain
   class is the one thing guaranteed to track the state everywhere. */
function syncTypeCards() {
  typeRadios.forEach(r => r.closest('.radio')?.classList.toggle('is-on', r.checked));
  const other = inquiryForm.querySelector('input[name="event-purpose"][value="' + OTHER_PURPOSE + '"]');
  if (purposeOther) purposeOther.hidden = !(other && other.checked);
}

/* The purpose as it should be stored and mailed: the chip, or the free text
   typed under "אחר" (falling back to the chip itself when the line is empty). */
function chosenPurpose(payload) {
  const chip = payload['event-purpose'] || '';
  const free = (payload['event-purpose-other'] || '').trim();
  return chip === OTHER_PURPOSE && free ? free : chip;
}

function setRentalVisible(show) {
  syncTypeCards();
  rentalFields.hidden = !show;
  if (typeInput) typeInput.value = show ? 'השכרת חלל' : 'שיתוף פעולה';
  // the calendar and the free-text date are the same numbered line ( 5 ), so
  // exactly one of them is on screen at a time
  if (dateNoteField) dateNoteField.hidden = show;
  if (rentalSteps) rentalSteps.hidden = !show;
  // nothing in the rental block is required any more — a principle request can
  // legitimately arrive with only a date in mind, and the contract stage is
  // where the binding details get collected
  rentalInputs.forEach(inp => { inp.required = false; });
  if (show) loadAvailability();
}

/* ---------- availability calendar (managed at /admin) ---------- */
let availability = null;
let fcalView = null;
let selectedDate = null;
const availChips = document.getElementById('availChips');
const availStatus = document.getElementById('availStatus');
const dateInput = document.getElementById('f-date');
const startSel = document.getElementById('f-start');
const endSel = document.getElementById('f-end');
const windowIdInput = document.getElementById('f-window-id');
const fcalGrid = document.getElementById('fcalGrid');
const fcalLabel = document.getElementById('fcalLabel');

(function fillTimeSelects() {
  if (!startSel) return;
  const opts = ['<option value="">--:--</option>'];
  for (let h = 8; h < 24; h++) {
    for (const m of ['00', '30']) {
      const t = String(h).padStart(2, '0') + ':' + m;
      opts.push('<option>' + t + '</option>');
    }
  }
  startSel.innerHTML = opts.join('');
  endSel.innerHTML = opts.join('');
})();

const HE_MONTHS = ['ינואר','פברואר','מרץ','אפריל','מאי','יוני','יולי','אוגוסט','ספטמבר','אוקטובר','נובמבר','דצמבר'];
const HE_DOW = ['א','ב','ג','ד','ה','ו','ש'];
const isoOf = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');

async function loadAvailability(force) {
  if (availability && !force) { renderFcal(); return; }
  try {
    const res = await fetch('/api/availability');
    availability = await res.json();
  } catch {
    availability = { locked: [], windows: [] };
  }
  if (!fcalView) { fcalView = new Date(); fcalView.setDate(1); }
  renderFcal();
}

function dayWindows(dIso) {
  return (availability.windows || []).filter(w => w.date === dIso);
}

function renderFcal() {
  if (!fcalGrid || !availability || !fcalView) return;
  fcalLabel.textContent = HE_MONTHS[fcalView.getMonth()] + ' ' + fcalView.getFullYear();
  fcalGrid.innerHTML = '';
  HE_DOW.forEach(d => {
    const el = document.createElement('span');
    el.className = 'fcal-dow';
    el.textContent = d;
    fcalGrid.appendChild(el);
  });
  const gridStart = new Date(fcalView);
  gridStart.setDate(1 - fcalView.getDay());
  const todayIso = isoOf(new Date());

  for (let i = 0; i < 42; i++) {
    const d = new Date(gridStart);
    d.setDate(gridStart.getDate() + i);
    const dIso = isoOf(d);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'fcal-day';
    btn.textContent = d.getDate();
    if (d.getMonth() !== fcalView.getMonth()) btn.classList.add('out');
    if (dIso < todayIso) btn.classList.add('past');
    const wins = dayWindows(dIso);
    // a window held for an open request is not offered to anyone else
    const openWins = wins.filter(w => !w.booked && !w.pending);
    const isLocked = (availability.locked || []).includes(dIso);
    if (isLocked) btn.classList.add('locked');
    else if (openWins.length) btn.classList.add('open');
    else if (wins.some(w => w.pending)) btn.classList.add('pending');
    else if (wins.length) btn.classList.add('booked');
    if (dIso === selectedDate) btn.classList.add('sel');
    const disabled = isLocked || dIso < todayIso;
    btn.disabled = disabled;
    if (!disabled) btn.addEventListener('click', () => selectDay(dIso));
    fcalGrid.appendChild(btn);
  }
}

function selectDay(dIso) {
  selectedDate = dIso;
  dateInput.value = dIso;
  windowIdInput.value = '';
  renderFcal();
  const wins = dayWindows(dIso);
  const open = wins.filter(w => !w.booked && !w.pending).sort((a, b) => a.start.localeCompare(b.start));
  availChips.innerHTML = '';
  if (open.length) {
    open.forEach(w => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'avail-chip';
      chip.innerHTML = '<span dir="ltr">' + w.start + '–' + w.end + '</span>' +
        (w.price ? ' · ₪' + w.price.toLocaleString() : '') +
        (w.note ? ' · ' + w.note : '');
      chip.addEventListener('click', () => {
        startSel.value = w.start;
        endSel.value = w.end;
        windowIdInput.value = w.id;
        availChips.querySelectorAll('.avail-chip').forEach(c => c.classList.remove('picked'));
        chip.classList.add('picked');
        const costLine = document.getElementById('costLine');
        const costField = document.getElementById('f-cost');
        if (w.price) {
          costField.value = '₪' + w.price.toLocaleString();
          document.getElementById('costVal').textContent = '₪' + w.price.toLocaleString();
          costLine.hidden = false;
        } else {
          costField.value = '';
          costLine.hidden = true;
        }
        availStatus.textContent = 'נבחר: ' + fmtHe(dIso) + ' · ' + w.start + '–' + w.end +
          (w.price ? ' · ₪' + w.price.toLocaleString() : '') + ' — החלון יישמר עבורכם כשתחתמו על החוזה.';
        availStatus.className = 'avail-status ok';
      });
      availChips.appendChild(chip);
    });
    availStatus.textContent = 'בחרו חלון שעות פנוי:';
    availStatus.className = 'avail-status';
  } else if (wins.some(w => w.pending)) {
    availStatus.textContent = 'התאריך הזה מוחזק כרגע עבור בקשה אחרת. אפשר לשלוח בקשה לתאריך אחר, או לכתוב לנו ונעדכן אם יתפנה.';
    availStatus.className = 'avail-status err';
  } else if (wins.length) {
    availStatus.textContent = 'כל החלונות בתאריך זה תפוסים — בחרו יום אחר.';
    availStatus.className = 'avail-status err';
  } else {
    availStatus.textContent = fmtHe(dIso) + ' — אין חלון מוגדר; בחרו שעות מבוקשות ושלחו, ונחזור אליכם.';
    availStatus.className = 'avail-status';
  }
}

function fmtHe(isoDate) {
  return new Date(isoDate + 'T00:00').toLocaleDateString('he-IL', { weekday: 'short', day: 'numeric', month: 'numeric' });
}

document.getElementById('fcalPrev')?.addEventListener('click', () => { fcalView.setMonth(fcalView.getMonth() - 1); renderFcal(); });
document.getElementById('fcalNext')?.addEventListener('click', () => { fcalView.setMonth(fcalView.getMonth() + 1); renderFcal(); });

/* The renter's ID number, the contract preview handoff and the signature pad
   all used to live here, because the old form collected and signed everything
   in one pass. The enquiry is now a principle request only: no ID number, no
   signature, nothing that binds anyone. Those steps moved to /contract, which
   the studio releases once it has approved the request. */

/* Registers the request. It holds nothing; the slot is taken when the contract is signed. */
async function createRequest(payload) {
  const res = await fetch('/api/booking', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'request',
      data: {
        name: payload.name,
        email: payload.email,
        phone: payload.phone,
        date: payload['event-date'],
        start: payload['event-start'],
        end: payload['event-end'],
        purpose: payload['event-purpose'],
        participants: payload.participants,
        price: payload['estimated-cost'],
        message: payload.message,
        windowId: payload['window-id'],
      },
    }),
  });
  let data = {};
  try { data = await res.json(); } catch { /* keep the status below */ }
  return {
    ok: res.ok && data.ok, status: res.status, id: data.id,
    mailed: Boolean(data.mailed), error: data.error,
  };
}

/* A collaboration enquiry books nothing, so it has no record to create — it
   only needs to reach the studio. Returns false if the server did not send it,
   which puts the FormSubmit fallback back in charge. */
async function sendEnquiry(p) {
  try {
    const res = await fetch('/api/booking', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'enquiry',
        data: {
          type: p.type, name: p.name, email: p.email,
          phone: p.phone, message: p.message,
        },
      }),
    });
    const data = await res.json();
    return Boolean(data.mailed);
  } catch {
    return false;
  }
}

/* ---------- modal open/close ---------- */
/* The form empties itself once it is sent. Left on screen like that it read as
   "nothing happened" and people sent it twice, so a thank-you takes its place. */
const inquirySent = document.getElementById('inquirySent');
function showSent(p, isRental, mailed) {
  const name = (p.name || '').trim();
  document.getElementById('sentTitle').textContent = name ? 'תודה רבה, ' + name + '!' : 'תודה רבה!';
  document.getElementById('sentLead').textContent = isRental ? 'הבקשה נשלחה והגיעה אלינו ✓' : 'הפנייה נשלחה והגיעה אלינו ✓';
  const when = isRental ? [heDateOf(p['event-date']), [p['event-start'], p['event-end']].filter(Boolean).join('–')].filter(Boolean).join(' · ') : '';
  document.getElementById('sentWhen').textContent = when;
  document.getElementById('sentWhen').hidden = !when;
  document.getElementById('sentNext').textContent = isRental
    ? 'נחזור אליכם בהקדם, ואם הכול מסתדר נשלח חוזה לחתימה. התאריך נשמר עבורכם עם החתימה.'
      + (mailed && p.email ? ' שלחנו לכם גם אישור במייל.' : '')
    : 'נחזור אליכם בהקדם.';
  inquiryForm.hidden = true;
  inquirySent.hidden = false;
  inquirySent.closest('.modal-panel').scrollTop = 0;
  inquiryModal.scrollTop = 0;
  inquirySent.focus({ preventScroll: true });
}

function openInquiry(mode) {
  inquiryForm.hidden = false;
  inquirySent.hidden = true;
  if (menuOverlay.classList.contains('open')) closeMenu();
  const checked = inquiryForm.querySelector('input[name="event-purpose"]:checked');
  if (mode === 'rental') {
    if (!checked) typeRadios[0].checked = true;
    setRentalVisible(true);
  } else {
    setRentalVisible(false);
  }
  syncSubmitState();
  inquiryModal.classList.add('open');
  inquiryModal.setAttribute('aria-hidden', 'false');
  document.body.classList.add('modal-open');
  setTimeout(() => inquiryForm.querySelector('#f-name').focus(), 300);
}
function closeInquiry() {
  inquiryModal.classList.remove('open');
  inquiryModal.setAttribute('aria-hidden', 'true');
  if (!document.body.classList.contains('menu-open')) document.body.classList.remove('modal-open');
}
document.querySelectorAll('[data-open-inquiry]').forEach(btn => {
  btn.addEventListener('click', () => openInquiry(btn.getAttribute('data-open-inquiry')));
});
document.querySelectorAll('[data-close-inquiry]').forEach(el => el.addEventListener('click', closeInquiry));
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && inquiryModal.classList.contains('open')) closeInquiry(); });

typeRadios.forEach(r => {
  r.addEventListener('change', () => {
    syncTypeCards();
    if (r.checked && r.value === OTHER_PURPOSE) purposeOtherInput?.focus();
  });
});

/* ---------- "שם + טלפון או מייל, וזה מספיק" ----------
   The footer line is a promise, so the button keeps it: it stays faded until
   there is a name and one way to answer, and nothing else is ever demanded. */
const nameInput = document.getElementById('f-name');
const phoneInput = document.getElementById('f-phone');
const emailInput = document.getElementById('f-email');
const inquirySubmit = document.getElementById('inquirySubmit');

function canSubmitInquiry() {
  return !!(nameInput.value.trim() && (phoneInput.value.trim() || emailInput.value.trim()));
}
function syncSubmitState() {
  if (inquirySubmit) inquirySubmit.disabled = !canSubmitInquiry();
}
[nameInput, phoneInput, emailInput].forEach(el => {
  el?.addEventListener('input', syncSubmitState);
});
syncSubmitState();

/* ---------- inquiry submit → FormSubmit + booking + reservation ---------- */
const FORM_ENDPOINT = 'https://formsubmit.co/ajax/vivian.office.info@gmail.com';

const heDateOf = (iso) => (iso
  ? new Date(iso + 'T00:00').toLocaleDateString('he-IL',
      { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  : '');

/* FormSubmit prints the keys it is handed, so the keys ARE the email. Handing
   it the raw form field names produced an inbox full of "event-date" and
   "window-id"; this hands it Hebrew labels in reading order, and leaves out
   the plumbing (window id, template flags) that means nothing to a reader. */
function buildMail(p, isRental, bookingId) {
  const heDate = heDateOf(p['event-date']);
  const hours = [p['event-start'], p['event-end']].filter(Boolean).join('–');

  /* an empty value would still print as an empty labelled row in the mail */
  const drop = (o) => Object.fromEntries(
    Object.entries(o).filter(([k, v]) => k.startsWith('_') || v !== ''));

  const mail = {
    _subject: isRental
      ? 'בקשת השכרה חדשה · ' + (p.name || '') + (heDate ? ' · ' + heDate : '')
      : 'פנייה חדשה מהאתר · ' + (p.name || ''),
    _template: 'box',
    _captcha: 'false',
    _honey: p._honey || '',
    // so that Reply in the mail client goes straight back to the enquirer
    _replyto: p.email || '',
    'סוג הפנייה': p.type || '',
    'שם': p.name || '',
    'טלפון': p.phone || '',
    'מייל': p.email || '',
    'מה חשבו': p['event-purpose'] || '',
    'תאריך משוער': p['date-note'] || '',
    'כמה אנשים': p.participants || '',
    'עוד משהו': p.message || '',
  };

  if (!isRental) return drop(mail);

  // purpose and party size are asked of everyone now, so they are already in
  // the base mail above — only what the calendar produces is added here
  if (heDate) mail['תאריך מבוקש'] = heDate;
  if (hours) mail['שעות'] = hours;
  if (p['estimated-cost']) mail['עלות'] = p['estimated-cost'];
  mail['לאישור הבקשה'] = 'https://tutlavi.com/admin';
  if (bookingId) mail['החוזה של הבקשה'] = 'https://tutlavi.com/contract?bid=' + bookingId;

  mail._autoresponse =
    'תודה על פנייתך לסטודיו תות!\n\n' +
    'קיבלנו את הבקשה שלכם:\n' +
    (heDate ? 'תאריך: ' + heDate + '\n' : '') +
    (hours ? 'שעות: ' + hours + '\n' : '') +
    (p['event-purpose'] ? 'מטרה: ' + p['event-purpose'] + '\n' : '') +
    (p.participants ? 'משתתפים: ' + p.participants + '\n' : '') +
    (p['estimated-cost'] ? 'עלות: ' + p['estimated-cost'] + '\n' : '') +
    '\nזו בקשה עקרונית — עדיין לא נדרשתם לחתום על כלום.\n' +
    'נחזור אליכם בהקדם, ואם הכול מסתדר נשלח לכם חוזה לחתימה במייל נפרד.\n\n' +
    'התשלום מתבצע בהעברה בנקאית — פרטי החשבון יישלחו עם אישור ההזמנה.\n\n' +
    'סטודיו תות · מגן אברהם 6, תל אביב · 054-312-9933';

  return drop(mail);
}

inquiryForm.addEventListener('submit', (e) => {
  e.preventDefault();
  // the email field is no longer required by the browser, so the "one way to
  // answer" rule is checked here
  if (!canSubmitInquiry()) {
    formStatus.className = 'form-status err';
    formStatus.textContent = 'צריך שם, ואיך לחזור אליכם — טלפון או מייל.';
    return;
  }
  // a partial /api/availability response used to throw here, which killed the
  // submit button silently and lost the enquiry
  if (!rentalFields.hidden && dateInput.value && (availability?.locked || []).includes(dateInput.value)) {
    formStatus.className = 'form-status err';
    formStatus.textContent = 'התאריך שנבחר נעול — בחרו תאריך אחר.';
    return;
  }
  const submitBtn = inquiryForm.querySelector('.modal-submit');
  formStatus.className = 'form-status';
  formStatus.textContent = 'שולח…';
  submitBtn.disabled = true;

  const payload = Object.fromEntries(new FormData(inquiryForm).entries());
  payload['event-purpose'] = chosenPurpose(payload);
  delete payload['event-purpose-other'];
  const isRental = !rentalFields.hidden;

  (async () => {
    let bookingId = '';
    let mailed = false;
    if (isRental) {
      /* Register the request first, so if the slot has gone in the meantime
         (taken, or someone already signed for it) the visitor is told now. */
      const reg = await createRequest(payload);
      if (!reg.ok) {
        const taken = reg.status === 409;
        formStatus.className = 'form-status err';
        formStatus.textContent = taken
          ? 'החלון שבחרתם הרגע נתפס. בחרו חלון אחר ביומן ונסו שוב.'
          : 'לא הצלחנו לרשום את הבקשה. נסו שוב, או כתבו ל-tutlavi.studio@gmail.com';
        submitBtn.disabled = false;
        if (taken) loadAvailability(true);
        return;
      }
      bookingId = reg.id;
      mailed = reg.mailed;
    } else {
      mailed = await sendEnquiry(payload);
    }

    /* Once the studio's own mail sender is configured the server sends the
       mail itself, from tutlavi.com and in the studio's design. FormSubmit
       stays as the fallback for as long as it is the only thing there — and
       for the case where the send failed, so nothing arrives twice. */
    if (!mailed) {
      const res = await fetch(FORM_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify(buildMail(payload, isRental, bookingId)),
      });
      const data = await res.json();
      if (String(data.success) !== 'true') throw new Error(data.message || 'failed');
    }

    formStatus.className = 'form-status';
    formStatus.textContent = '';
    showSent(payload, isRental, mailed);
    inquiryForm.reset();
    selectedDate = null;
    availChips.innerHTML = '';
    availStatus.textContent = '';
    document.getElementById('costLine').hidden = true;
    // reset() puts the first chip back, so the block under ( 5 ) follows it
    setRentalVisible(true);
    syncSubmitState();
    loadAvailability(true);
  })()
    .catch(() => {
      formStatus.className = 'form-status err';
      formStatus.textContent = 'משהו השתבש. נסו שוב או כתבו ל-tutlavi.studio@gmail.com';
    })
    .finally(() => { submitBtn.disabled = false; });
});

/* ---------- on-page contact form → FormSubmit ---------- */
const contactForm = document.getElementById('contactForm');
const cfStatus = document.getElementById('cfStatus');
contactForm?.addEventListener('submit', (e) => {
  e.preventDefault();
  const btn = contactForm.querySelector('.btn-send');
  cfStatus.className = 'cf-status';
  cfStatus.textContent = 'שולח…';
  btn.disabled = true;
  const payload = Object.fromEntries(new FormData(contactForm).entries());
  fetch(FORM_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
    body: JSON.stringify(payload),
  })
    .then(r => r.json())
    .then(data => {
      if (String(data.success) !== 'true') throw new Error();
      cfStatus.className = 'cf-status ok';
      cfStatus.textContent = 'תודה! ההודעה נשלחה, נחזור אליכם בהקדם.';
      contactForm.reset();
    })
    .catch(() => {
      cfStatus.className = 'cf-status err';
      cfStatus.textContent = 'משהו השתבש. נסו שוב או כתבו ל-tutlavi.studio@gmail.com';
    })
    .finally(() => { btn.disabled = false; });
});

/* ============================================================
   EVENT REGISTRATION (free entry / paid ticket via Green Invoice)
   ============================================================ */
const eventModal = document.getElementById('eventModal');
if (eventModal) {
  const eventForm = document.getElementById('eventForm');
  const evStatus = document.getElementById('evStatus');
  const evSubmit = document.getElementById('evSubmit');
  const evQty = document.getElementById('ev-qty');
  const evCostLine = document.getElementById('evCostLine');
  let currentEvent = null;

  const isPaid = () => currentEvent && currentEvent.mode === 'paid' && currentEvent.price > 0;

  function updateEvCost() {
    if (isPaid()) {
      const qty = parseInt(evQty.value, 10) || 1;
      document.getElementById('evCostVal').textContent = '₪' + (currentEvent.price * qty);
      evCostLine.hidden = false;
    } else {
      evCostLine.hidden = true;
    }
  }

  function openEvent(ev) {
    currentEvent = ev;
    eventForm.reset();
    evStatus.textContent = '';
    evStatus.className = 'form-status';
    document.getElementById('eventModalSub').textContent =
      ev.name + (ev.date ? ' · ' + ev.date : '');
    const flyer = document.getElementById('evFlyer');
    if (flyer) {
      if (ev.img) { flyer.src = ev.img; flyer.alt = ev.name || ''; flyer.hidden = false; }
      else { flyer.hidden = true; flyer.removeAttribute('src'); }
    }
    const paid = ev.mode === 'paid' && ev.price > 0;
    document.getElementById('ev-qty-label').textContent = paid ? 'כמות כרטיסים' : 'מספר משתתפים';
    evSubmit.textContent = paid ? 'מעבר לתשלום · ₪' + ev.price : 'אישור הרשמה';
    updateEvCost();
    eventModal.classList.add('open');
    eventModal.setAttribute('aria-hidden', 'false');
    document.body.classList.add('modal-open');
    setTimeout(() => document.getElementById('ev-name').focus(), 300);
  }
  function closeEvent() {
    eventModal.classList.remove('open');
    eventModal.setAttribute('aria-hidden', 'true');
    if (!document.body.classList.contains('menu-open')) document.body.classList.remove('modal-open');
  }

  evQty?.addEventListener('change', updateEvCost);
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-ev-reg]');
    if (!btn) return;
    if (menuOverlay.classList.contains('open')) closeMenu();
    openEvent({
      id: btn.dataset.evId,
      name: btn.dataset.evName,
      date: btn.dataset.evDate,
      mode: btn.dataset.evMode,
      price: parseInt(btn.dataset.evPrice, 10) || 0,
      img: btn.dataset.evImg || '',
    });
  });
  document.querySelectorAll('[data-close-event]').forEach(el => el.addEventListener('click', closeEvent));
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && eventModal.classList.contains('open')) closeEvent();
  });

  eventForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const paid = isPaid();
    evStatus.className = 'form-status';
    evStatus.textContent = paid ? 'מעבר לתשלום…' : 'שולח…';
    evSubmit.disabled = true;
    const f = Object.fromEntries(new FormData(eventForm).entries());

    (async () => {
      const res = await fetch('/api/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventId: currentEvent.id, eventName: currentEvent.name, eventDate: currentEvent.date,
          name: f.name, email: f.email, phone: f.phone, qty: f.qty,
          mode: currentEvent.mode, price: currentEvent.price,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 503 && data.error === 'payments not configured') {
          throw new Error('רכישת כרטיסים בהקמה כרגע — כתבו לנו ונשריין לכם מקום.');
        }
        throw new Error('משהו השתבש. נסו שוב או כתבו ל-tutlavi.studio@gmail.com');
      }
      // email copy to the studio (both free and paid)
      try {
        await fetch(FORM_ENDPOINT, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
          body: JSON.stringify({
            _subject: 'הרשמה חדשה לאירוע — ' + currentEvent.name,
            _template: 'table',
            אירוע: currentEvent.name, תאריך: currentEvent.date || '',
            שם: f.name, מייל: f.email, טלפון: f.phone || '', כמות: f.qty,
            סוג: paid ? 'כרטיס בתשלום · ₪' + currentEvent.price : 'כניסה חינם',
            סטטוס: paid ? 'ממתין לתשלום' : 'רשום',
          }),
        });
      } catch { /* email is best-effort */ }

      if (paid && data.paymentUrl) {
        evStatus.className = 'form-status ok';
        evStatus.textContent = 'מעבירים אתכם לתשלום מאובטח…';
        window.location.href = data.paymentUrl;
        return;
      }
      evStatus.className = 'form-status ok';
      evStatus.textContent = 'תודה! ההרשמה נקלטה — נתראה באירוע 🎉';
      eventForm.reset();
      setTimeout(closeEvent, 2400);
    })()
      .catch((err) => {
        evStatus.className = 'form-status err';
        evStatus.textContent = err.message || 'משהו השתבש. נסו שוב.';
      })
      .finally(() => { evSubmit.disabled = false; });
  });
}

/* payment-return toast (Green Invoice redirects back with ?paid / ?payfail) */
(function () {
  const p = new URLSearchParams(location.search);
  const done = p.get('paid'); const failed = p.get('payfail');
  if (!done && !failed) return;
  const t = document.createElement('div');
  t.className = 'toast ' + (done ? 'ok' : 'err');
  t.textContent = done
    ? 'התשלום התקבל — נתראה באירוע! 🎉'
    : 'התשלום לא הושלם. אפשר לנסות שוב מהאתר.';
  (document.body || document.documentElement).appendChild(t);
  requestAnimationFrame(() => t.classList.add('show'));
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 400); }, 6000);
  history.replaceState(null, '', location.pathname);
})();

// tutlavi.com/rent is the link to share for renting the space: same page, with
// the rental form already open (the rewrite lives in vercel.json)
if (location.pathname.replace(/\/+$/, '') === '/rent') openInquiry('rental');
