import { kvGet, kvSet, kvDel, storeReady } from './_store.mjs';
import { isAdmin, limitPublic, requireAdmin } from './_guard.mjs';
import {
  HOLD_DAYS, SIGNED_HOLD_DAYS, holdExpiry, placeHold, releaseHold, commitHold,
  withExpiredHoldsCleared, findWindow, holdLive,
} from './_avail.mjs';
import { text, multiline } from './_input.mjs';
import { cleanCosts, withChoices, syncPrice } from '../bill.mjs';
import {
  mailReady, newRequestToStudio, receiptToClient, contractToClient,
  signedToStudio, confirmedToClient, enquiryToStudio, proofToStudio, proofReminderToClient,
} from './_mail.mjs';

export const config = { runtime: 'edge' };

/* Booking lifecycle
   ─────────────────
   requested  visitor sent a principle request — no ID number, no signature.
              Nothing is held: the window stays open on the site, and others
              may ask for the same slot. Only the panel shows that it was asked
              for (the studio's wish, 03.11.2026).
   sent       the studio approved the request and handed over the signing link.
   signed     the visitor filled in their ID number and signed. Only now is
              the window taken off the site (held until the countersignature).
   confirmed  the studio countersigned. Only now is the window actually booked
              and only now does it reach the calendar feed.
   declined   the studio turned it down, or the hold lapsed. Window released.
   done       the event took place and the studio filed it away ("היה ונסגר").
              Reachable from any live state; `reopen` puts the old one back.

   Records written before this flow existed have no `status`; deriveStatus()
   maps them onto it so old contract links keep rendering. */

const AVAIL_KEY = 'availability';
const INDEX_KEY = 'bookings:index';      // newest-first list of ids, for /admin

/* The signing link is the only thing guarding a contract, so the id has to be
   unguessable: Math.random() is not a CSPRNG. 128 random bits, hex. */
const rid = () => {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
};

// whoever holds the link sees only the last 4 digits; the studio sees it all
const maskId = (s) => {
  const v = String(s || '');
  return v.length > 4 ? '•'.repeat(Math.min(v.length - 4, 8)) + v.slice(-4) : v;
};

const deriveStatus = (b) => {
  if (b.status) return b.status;
  if (b.studioSigned) return 'confirmed';
  if (b.signature) return 'signed';
  return 'requested';
};

/* every stored value passes through here: control characters would end a
   header in the mail and a property in the calendar feed */
const str = (v, n) => text(v, n);
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '');
const isTime = (v) => /^\d{2}:\d{2}$/.test(v || '');

/* Fields of the contract the studio may change. Moving the date or hours frees
   the calendar window this request was holding, because the hold belongs to the
   old slot. The panel tells her to lock the new day by hand. */
async function applyDetails(b, id, e) {
  const slotBefore = b.date + '|' + b.start + '|' + b.end;
  if (typeof e.name === 'string' && str(e.name, 120)) b.name = str(e.name, 120);
  if (typeof e.phone === 'string') b.phone = str(e.phone, 30);
  if (typeof e.email === 'string') b.email = str(e.email, 160);
  if (isDate(e.date)) b.date = e.date;
  if (isTime(e.start)) b.start = e.start;
  if (isTime(e.end)) b.end = e.end;
  // arrival / departure around the event itself; an empty value takes them off the contract
  for (const k of ['arrive', 'leave']) if (typeof e[k] === 'string') b[k] = isTime(e[k]) ? e[k] : '';
  if (typeof e.purpose === 'string') b.purpose = str(e.purpose, 160);
  if (typeof e.participants === 'string') b.participants = str(e.participants, 30);
  if (b.date + '|' + b.start + '|' + b.end !== slotBefore && b.windowId) {
    const avail = await readAvail();
    if (releaseHold(avail, id)) await kvSet(AVAIL_KEY, avail);
    b.windowId = '';
    b.holdUntil = null;
  }
}

/* A price typed by the studio. The same price coming back untouched from a form
   changes nothing; a different one replaces an hourly calculation. */
function setPrice(b, value, shown) {
  const v = str(value, 30);
  if (v === (shown || '') && b.costs) return;
  b.basePrice = v;
  b.price = v;
  if (b.costs) b.costs.hourRate = 0;
}

/* Clauses the studio reworded for this one contract: { "3.1": "new text" }.
   An empty text drops the clause. Plain text only; /contract renders it with
   textContent, so nothing typed here can become markup. */
export function cleanClauses(c) {
  const out = {};
  if (!c || typeof c !== 'object' || Array.isArray(c)) return out;
  for (const [k, v] of Object.entries(c).slice(0, 60)) {
    if (/^[1-9]\.\d{1,2}$/.test(k) && typeof v === 'string') out[k] = multiline(v, 1200);
  }
  return out;
}

/* Everything the holder of the contract link may see about a booking. The
   full ID number is not in here — only its last four digits. The signature
   image is, because /contract renders the signed agreement back to the
   person who signed it; the link is 128 random bits and is mailed to them,
   so its holder is exactly the audience for it. The admin branch above is
   the only path that returns the raw ID number. */
const publicView = (b, id) => ({
  id,
  status: deriveStatus(b),
  name: b.name, email: b.email, phone: b.phone,
  date: b.date, start: b.start, end: b.end,
  arrive: b.arrive || '', leave: b.leave || '',
  purpose: b.purpose, participants: b.participants, price: b.price,
  npo: Boolean(b.npo),
  message: b.message, studioNote: b.studioNote || '',
  idnum: maskId(b.idnum),
  signature: b.signature || null,
  requestedAt: b.requestedAt || null,
  signedAt: b.signedAt || null,
  studioSigned: Boolean(b.studioSigned),
  studioSignedAt: b.studioSignedAt || null,
  holdUntil: b.holdUntil || null,
  clauses: b.clauses || {},
  costs: b.costs || null,
  basePrice: b.basePrice || '',
  rev: b.rev || 0,
  proofAt: b.proofAt || null,
});

async function readAvail() {
  const data = (await kvGet(AVAIL_KEY)) || { locked: [], windows: [] };
  data.windows = withExpiredHoldsCleared(data.windows);
  return data;
}

async function pushIndex(id) {
  const idx = (await kvGet(INDEX_KEY)) || [];
  if (!idx.includes(id)) idx.unshift(id);
  await kvSet(INDEX_KEY, idx.slice(0, 500));
}

export default async function handler(req) {
  if (req.method === 'GET') {
    const url = new URL(req.url);

    // admin: the whole list, for the bookings tab in /admin
    if (url.searchParams.get('list')) {
      const denied = await requireAdmin(req);
      if (denied) return denied;
      const idx = (await kvGet(INDEX_KEY)) || [];
      const rows = [];
      for (const id of idx.slice(0, 200)) {
        const b = await kvGet('booking:' + id);
        // the list view never needs the signature image — it is the bulk of
        // the record and would make this response enormous
        if (b) rows.push({ ...publicView(b, id), idnum: b.idnum || '', signature: null, invoice: b.invoice || null, proofRemindedAt: b.proofRemindedAt || null });
      }
      // the panel phrases its buttons differently when it can send mail itself
      return Response.json({ ok: true, bookings: rows, mail: mailReady() }, {
        headers: { 'Cache-Control': 'no-store' },
      });
    }

    // generous for a person opening their contract, useless for a scanner
    if (!isAdmin(req)) {
      const limited = await limitPublic(req, 'contractview', 60);
      if (limited) return limited;
    }
    const id = url.searchParams.get('id') || '';
    if (!/^[a-z0-9]{6,40}$/.test(id)) return Response.json({ error: 'bad id' }, { status: 400 });
    const b = await kvGet('booking:' + id);
    if (!b) return Response.json({ error: 'not found' }, { status: 404 });
    const out = isAdmin(req)
      ? { ...b, id, status: deriveStatus(b) }
      : publicView(b, id);
    return Response.json(out, {
      headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' },
    });
  }

  if (req.method !== 'POST') {
    return Response.json({ error: 'method not allowed' }, { status: 405 });
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: 'bad json' }, { status: 400 });
  }
  if (!storeReady()) return Response.json({ error: 'store not configured' }, { status: 503 });

  /* ---- 1. visitor sends a principle request (no ID number, no signature) ---- */
  if (body.action === 'request') {
    const limited = await limitPublic(req, 'bookreq', 8);
    if (limited) return limited;
    const d = body.data || {};
    const clean = {
      status: 'requested',
      name: str(d.name, 120),
      email: str(d.email, 160),
      phone: str(d.phone, 30),
      date: isDate(d.date) ? d.date : '',
      start: isTime(d.start) ? d.start : '',
      end: isTime(d.end) ? d.end : '',
      purpose: str(d.purpose, 160),
      participants: str(d.participants, 30),
      price: str(d.price, 30),
      message: multiline(d.message, 1500),
      windowId: str(d.windowId, 60),
      idnum: '',
      signature: null,
      requestedAt: new Date().toISOString(),
      sentAt: null,
      signedAt: null,
      studioSigned: false,
      studioSignedAt: null,
      holdUntil: null,
    };
    if (!clean.name || !clean.date) {
      return Response.json({ error: 'missing fields' }, { status: 400 });
    }

    const id = rid();

    /* a request holds nothing. It is only refused when the slot is already
       truly gone — taken, or the day locked — or someone has signed for it */
    if (clean.windowId) {
      const avail = await readAvail();
      const w = findWindow(avail, clean.windowId, clean.date);
      if (!w) return Response.json({ error: 'not found' }, { status: 409 });
      if (w.booked) return Response.json({ error: 'already booked' }, { status: 409 });
      if ((avail.locked || []).includes(w.date)) return Response.json({ error: 'day locked' }, { status: 409 });
      if (holdLive(w)) return Response.json({ error: 'already held' }, { status: 409 });
    }

    if (!(await kvSet('booking:' + id, clean))) {
      return Response.json({ error: 'store write failed' }, { status: 500 });
    }
    await pushIndex(id);

    /* `mailed` is what tells the browser to skip the FormSubmit fallback, so
       it reports the studio's copy specifically — the visitor's receipt is a
       courtesy, but an enquiry the studio never sees is a lost booking. */
    let mailed = false;
    if (mailReady()) {
      mailed = await newRequestToStudio(clean, id);
      await receiptToClient(clean);
    }
    return Response.json({
      ok: true, id, holdUntil: clean.holdUntil, holdDays: HOLD_DAYS, mailed,
    });
  }

  /* ---- 1b. a collaboration enquiry: no date, no record, just the mail ---- */
  if (body.action === 'enquiry') {
    const limited = await limitPublic(req, 'enquiry', 8);
    if (limited) return limited;
    if (!mailReady()) return Response.json({ ok: true, mailed: false });
    const d = body.data || {};
    const mailed = await enquiryToStudio({
      type: str(d.type, 40),
      name: str(d.name, 120),
      email: str(d.email, 160),
      phone: str(d.phone, 30),
      message: multiline(d.message, 1500),
    });
    return Response.json({ ok: true, mailed });
  }

  /* ---- 2. visitor signs: ID number + signature, on the link they were sent ---- */
  if (body.action === 'sign') {
    const limited = await limitPublic(req, 'contractsign', 10);
    if (limited) return limited;
    const id = str(body.id, 40);
    if (!/^[a-z0-9]{6,40}$/.test(id)) return Response.json({ error: 'bad id' }, { status: 400 });
    const b = await kvGet('booking:' + id);
    if (!b) return Response.json({ error: 'not found' }, { status: 404 });

    const status = deriveStatus(b);
    // only a request the studio has actually released for signing may be signed,
    // and signing twice must not overwrite a signature already on file
    if (status !== 'sent') {
      return Response.json({ error: 'not open for signing', status }, { status: 409 });
    }
    /* the studio may edit a contract that is already out. A signature given on
       a page opened before the edit is for terms that no longer stand. */
    if ((b.rev || 0) !== (Number(body.rev) || 0)) {
      return Response.json({ error: 'contract changed' }, { status: 409 });
    }

    const sig = String(body.signature || '');
    if (!sig.startsWith('data:image/png;base64,') || sig.length > 300000) {
      return Response.json({ error: 'bad signature' }, { status: 400 });
    }
    const idnum = str(body.idnum, 30);
    if (!idnum) return Response.json({ error: 'missing id number' }, { status: 400 });

    // the extras the client ticked are part of what they sign
    if (b.costs) {
      b.costs = withChoices(b.costs, body.extras);
      syncPrice(b);
    }
    b.idnum = idnum;
    b.signature = sig;
    b.status = 'signed';
    b.signedAt = new Date().toISOString();
    /* the renter signed: the slot comes off the site now, held for them until
       the studio countersigns. If someone else signed for it first, the
       signature still stands and the studio sorts it out from the panel. */
    if (b.windowId && b.date) {
      const avail = await readAvail();
      const until = holdExpiry(SIGNED_HOLD_DAYS);
      if (placeHold(avail, b.windowId, b.date, id, until).ok && await kvSet(AVAIL_KEY, avail)) b.holdUntil = until;
    }
    if (!(await kvSet('booking:' + id, b))) {
      return Response.json({ error: 'store write failed' }, { status: 500 });
    }
    if (mailReady()) await signedToStudio(b, id);
    return Response.json({ ok: true });
  }

  /* ---- 2b. the renter sends the bank-transfer receipt (22.12.2026, Hila) ----
     Only after they signed. The file is mailed to the studio and never kept
     here; the booking only remembers that one arrived. */
  if (body.action === 'proof') {
    const limited = await limitPublic(req, 'contractproof', 8);
    if (limited) return limited;
    const id = str(body.id, 40);
    if (!/^[a-z0-9]{6,40}$/.test(id)) return Response.json({ error: 'bad id' }, { status: 400 });
    const b = await kvGet('booking:' + id);
    if (!b) return Response.json({ error: 'not found' }, { status: 404 });
    if (!['signed', 'confirmed'].includes(deriveStatus(b))) {
      return Response.json({ error: 'not signed yet' }, { status: 409 });
    }
    const type = String(body.type || '');
    const ext = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[type];
    const data = String(body.data || '');
    // ~3MB of file; the edge body limit is 4.5MB and base64 adds a third
    if (!ext || !/^[A-Za-z0-9+/]+={0,2}$/.test(data) || data.length < 100 || data.length > 4_000_000) {
      return Response.json({ error: 'bad file' }, { status: 400 });
    }
    if (!mailReady()) return Response.json({ error: 'mail not configured' }, { status: 503 });
    const n = (b.proofCount || 0) + 1;
    const day = (b.date || '').replace(/-/g, '') || 'x';
    const ok = await proofToStudio(b, id, { name: `transfer-${day}-${n}.${ext}`, data });
    if (!ok) return Response.json({ error: 'mail failed' }, { status: 502 });
    b.proofAt = new Date().toISOString();
    b.proofCount = n;
    await kvSet('booking:' + id, b);
    return Response.json({ ok: true });
  }

  /* ---- everything below is the studio ---- */
  const denied = await requireAdmin(req);
  if (denied) return denied;

  /* ---- 0. studio opens a contract itself, for someone who called or wrote
     on WhatsApp instead of using the form. It skips the request step and is
     open for signing straight away. No calendar window is held: the panel
     says so, and the day is locked by hand in the calendar tab if needed. ---- */
  if (body.action === 'create') {
    const d = body.data || {};
    const b = {
      status: 'sent',
      name: str(d.name, 120),
      email: str(d.email, 160),
      phone: str(d.phone, 30),
      date: isDate(d.date) ? d.date : '',
      start: isTime(d.start) ? d.start : '',
      end: isTime(d.end) ? d.end : '',
      arrive: isTime(d.arrive) ? d.arrive : '',
      leave: isTime(d.leave) ? d.leave : '',
      purpose: str(d.purpose, 160),
      participants: str(d.participants, 30),
      price: str(d.price, 30),
      npo: d.npo === true,
      message: '',
      studioNote: multiline(d.note, 1500),
      windowId: '',
      idnum: '',
      signature: null,
      requestedAt: new Date().toISOString(),
      sentAt: new Date().toISOString(),
      signedAt: null,
      studioSigned: false,
      studioSignedAt: null,
      holdUntil: null,
      manual: true,
    };
    if (!b.name || !b.date) return Response.json({ error: 'missing fields' }, { status: 400 });
    b.costs = cleanCosts(d.costs);
    syncPrice(b);
    const id = rid();
    if (!(await kvSet('booking:' + id, b))) {
      return Response.json({ error: 'store write failed' }, { status: 500 });
    }
    await pushIndex(id);
    const mailed = mailReady() && b.email && body.mail !== false ? await contractToClient(b, id) : false;
    return Response.json({ ok: true, id, status: b.status, price: b.price, mailed });
  }

  const id = str(body.id, 40);
  if (!/^[a-z0-9]{6,40}$/.test(id)) return Response.json({ error: 'bad id' }, { status: 400 });
  const b = await kvGet('booking:' + id);
  if (!b) return Response.json({ error: 'not found' }, { status: 404 });

  /* ---- 3. studio approves the request and releases the signing link ---- */
  if (body.action === 'approve') {
    /* The price the visitor saw came from the calendar window; what was
       actually agreed is settled by then, so approval is where the studio
       fixes the final price and adds whatever else was agreed. Both land in
       the contract itself, not only in the covering email. */
    const shown = b.price;
    if (b.costs) {   // new terms: the client chooses extras again
      b.costs = cleanCosts(b.costs);
      if (b.basePrice !== undefined) b.price = b.basePrice;
    } else b.costs = cleanCosts(null);
    if (typeof body.price === 'string') setPrice(b, body.price, shown);
    /* nonprofit rate: the contract shows the full space price and that a
       nonprofit pays only the operating costs (the price above) */
    if (typeof body.npo === 'boolean') b.npo = body.npo;
    if (typeof body.note === 'string') b.studioNote = multiline(body.note, 1500);
    // full edit: the studio may also fix the renter's details and the slot
    if (body.details && typeof body.details === 'object') await applyDetails(b, id, body.details);
    syncPrice(b);
    b.rev = (b.rev || 0) + 1;
    /* Re-approving something already signed re-issues it for signature: the
       renter signed the previous terms, and that signature cannot be carried
       over onto new ones. It is voided here and asked for again. */
    if (b.signature) {
      b.signature = null;
      b.signedAt = null;
      b.proofRemindedAt = null;
      // the slot was held for that signature; it goes back on the site until they sign again
      const avail = await readAvail();
      if (releaseHold(avail, id)) await kvSet(AVAIL_KEY, avail);
      b.holdUntil = null;
    }
    b.status = 'sent';
    b.sentAt = new Date().toISOString();
    // approving holds nothing either; the slot is taken when the renter signs
    if (!(await kvSet('booking:' + id, b))) {
      return Response.json({ error: 'store write failed' }, { status: 500 });
    }
    // when this succeeds the panel skips the mailto: hand-off entirely.
    // mail:false = Hefziba prepares it for Hila's OK first (16.11.2026), no mail to the renter
    const mailed = mailReady() && body.mail !== false ? await contractToClient(b, id) : false;
    return Response.json({ ok: true, status: b.status, holdUntil: b.holdUntil, price: b.price, mailed });
  }

  /* ---- 3b. studio edits the contract by hand and only saves it ----
     Nothing is sent and the status does not move. Closed to anything already
     signed: a signature cannot be carried over to new terms, so that goes
     through approve, which voids it and asks again. */
  if (body.action === 'edit') {
    const status = deriveStatus(b);
    if (status !== 'requested' && status !== 'sent') {
      return Response.json({ error: 'not editable', status }, { status: 409 });
    }
    const d = body.data && typeof body.data === 'object' ? body.data : {};
    await applyDetails(b, id, d);
    const shown = b.price;
    if (d.costs) b.costs = cleanCosts(d.costs);
    if (typeof d.price === 'string' && !(d.costs && b.costs.hourRate)) setPrice(b, d.price, d.costs ? null : shown);
    syncPrice(b);
    if (typeof d.note === 'string') b.studioNote = multiline(d.note, 1500);
    if (d.clauses) b.clauses = cleanClauses(d.clauses);
    b.rev = (b.rev || 0) + 1;
    if (!(await kvSet('booking:' + id, b))) {
      return Response.json({ error: 'store write failed' }, { status: 500 });
    }
    return Response.json({ ok: true, status, rev: b.rev, price: b.price });
  }

  /* ---- 3b2. signed a day ago and still no transfer receipt: one reminder ----
     Called by the studio's server (tut_rentals.py). Every condition is checked
     here, so calling it again, or too early, sends nothing. */
  if (body.action === 'proof-remind') {
    const age = Date.now() - Date.parse(b.signedAt || '');
    const due = deriveStatus(b) === 'signed' && b.signature && !b.proofAt && !b.proofRemindedAt
      && age >= 864e5 && b.date >= new Date().toISOString().slice(0, 10);
    if (!due) return Response.json({ error: 'not due' }, { status: 409 });
    if (!(await proofReminderToClient(b, id))) return Response.json({ error: 'mail failed' }, { status: 502 });
    b.proofRemindedAt = new Date().toISOString();
    if (!(await kvSet('booking:' + id, b))) {
      return Response.json({ error: 'store write failed' }, { status: 500 });
    }
    return Response.json({ ok: true });
  }

  /* ---- 3c. the event is over: file it away, or take it back out ---- */
  if (body.action === 'done' || body.action === 'reopen') {
    const status = deriveStatus(b);
    if (body.action === 'done') {
      if (status === 'done' || status === 'declined') {
        return Response.json({ error: 'already closed', status }, { status: 409 });
      }
      b.statusBefore = status;
      b.status = 'done';
      b.doneAt = new Date().toISOString();
    } else {
      if (status !== 'done') return Response.json({ error: 'not done', status }, { status: 409 });
      b.status = b.statusBefore || 'requested';
      b.doneAt = null;
    }
    if (!(await kvSet('booking:' + id, b))) {
      return Response.json({ error: 'store write failed' }, { status: 500 });
    }
    return Response.json({ ok: true, status: b.status });
  }

  /* ---- 3d. the studio sets the status by hand ----
     It only files the booking under another heading: no mail goes out, and no
     signature is made up (studioSigned stays what it was, and /contract shows
     only signatures that exist). The calendar window follows the new status. */
  if (body.action === 'set-status') {
    const from = deriveStatus(b);
    const to = String(body.status || '');
    if (!['requested', 'sent', 'signed', 'confirmed', 'done', 'declined'].includes(to)) {
      return Response.json({ error: 'bad status' }, { status: 400 });
    }
    // a signed contract is reopened for signing only by `approve`, which voids the signature
    if (b.signature && (to === 'requested' || to === 'sent')) {
      return Response.json({ error: 'already signed', status: from }, { status: 409 });
    }
    if (to !== from) {
      const now = new Date().toISOString();
      if (to === 'done') { b.statusBefore = from; b.doneAt = now; }
      if (to === 'declined') b.declinedAt = now;
      if (to === 'sent' && !b.sentAt) b.sentAt = now;
      b.status = to;
      const avail = await readAvail();
      let touched = false;
      if (to === 'requested' || to === 'sent' || to === 'declined') {
        touched = releaseHold(avail, id);
        b.holdUntil = null;
      } else if (to === 'signed' && b.windowId && b.date) {
        const until = holdExpiry(SIGNED_HOLD_DAYS);
        touched = placeHold(avail, b.windowId, b.date, id, until).ok;
        if (touched) b.holdUntil = until;
      } else if (to === 'confirmed') {
        touched = commitHold(avail, id);
        const w = !touched && b.windowId && b.date ? findWindow(avail, b.windowId, b.date) : null;
        if (w && !w.booked && !holdLive(w)) { w.booked = true; w.hold = null; touched = true; }
      }
      if (touched && !(await kvSet(AVAIL_KEY, avail))) {
        return Response.json({ error: 'store write failed' }, { status: 500 });
      }
      if (!(await kvSet('booking:' + id, b))) {
        return Response.json({ error: 'store write failed' }, { status: 500 });
      }
    }
    return Response.json({ ok: true, status: b.status });
  }

  /* ---- 4. studio countersigns: the day is now taken ---- */
  if (body.action === 'studio-sign') {
    if (!b.signature) {
      return Response.json({ error: 'not signed by renter yet' }, { status: 409 });
    }
    b.status = 'confirmed';
    b.studioSigned = true;
    b.studioSignedAt = new Date().toISOString();
    const avail = await readAvail();
    /* normally the renter's signature placed a hold; if it could not (an old
       record, or the hold lapsed), the window is marked taken directly */
    let touched = commitHold(avail, id);
    if (!touched && b.windowId && b.date) {
      const w = findWindow(avail, b.windowId, b.date);
      if (w && !w.booked && !holdLive(w)) { w.booked = true; w.hold = null; touched = true; }
    }
    if (touched) {
      if (!(await kvSet(AVAIL_KEY, avail))) {
        return Response.json({ error: 'store write failed' }, { status: 500 });
      }
    }
    if (!(await kvSet('booking:' + id, b))) {
      return Response.json({ error: 'store write failed' }, { status: 500 });
    }
    const mailed = mailReady() ? await confirmedToClient(b, id) : false;
    return Response.json({ ok: true, status: b.status, mailed });
  }

  /* ---- 5. studio declines / cancels: the slot goes back on the market ---- */
  if (body.action === 'decline') {
    b.status = 'declined';
    b.declinedAt = new Date().toISOString();
    // why it was declined, so the studio can see patterns later
    if (typeof body.reason === 'string') b.declineReason = str(body.reason, 200);
    b.holdUntil = null;
    const avail = await readAvail();
    if (releaseHold(avail, id)) await kvSet(AVAIL_KEY, avail);
    if (!(await kvSet('booking:' + id, b))) {
      return Response.json({ error: 'store write failed' }, { status: 500 });
    }
    return Response.json({ ok: true, status: b.status });
  }

  /* ---- 6. studio deletes a request for good ----
     Whatever slot it was still holding goes back on the market. A day that was
     already confirmed stays booked: it is a real date in the studio's diary,
     and the panel says so and points at the calendar to free it by hand. */
  if (body.action === 'delete') {
    const avail = await readAvail();
    if (releaseHold(avail, id)) await kvSet(AVAIL_KEY, avail);
    if (!(await kvDel('booking:' + id))) {
      return Response.json({ error: 'store write failed' }, { status: 500 });
    }
    const idx = (await kvGet(INDEX_KEY)) || [];
    await kvSet(INDEX_KEY, idx.filter((x) => x !== id));
    return Response.json({ ok: true, deleted: id });
  }

  return Response.json({ error: 'bad request' }, { status: 400 });
}
