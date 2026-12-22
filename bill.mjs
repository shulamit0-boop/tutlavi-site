/* What a rental costs, worked out in one place: /contract imports this in the
   browser and api/booking.mjs on the server, so the table the client signs,
   the price in the panel and the invoice can never disagree.

   All prices are before VAT, like everywhere else in the contract.
     costs = { hourRate, setupRate, setupNote, glassPrice, glassQty, others: [{ name, price, on }] }
   hourRate > 0  the rent is hours × rate (plus setup hours × setupRate)
   hourRate = 0  the rent is the agreed price, basePrice
   glassQty and others[].on are the client's own choices, made when signing. */

export const VAT = 0.18;
const r2 = (n) => Math.round(n * 100) / 100;
const num = (v, max) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? r2(Math.min(n, max)) : 0; };
export const money = (n) => '₪' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(Number(n || 0)) ? 0 : 2, maximumFractionDigits: 2 });

const mins = (t) => (/^\d{2}:\d{2}$/.test(t || '') ? +t.slice(0, 2) * 60 + +t.slice(3) : null);

export function eventMinutes(start, end) {
  const s = mins(start), e = mins(end);
  return s === null || e === null || e <= s ? 0 : e - s;
}

/* setup + teardown: from arrival to the start of the event, and from its end to
   leaving. Leaving after midnight counts into the next day. Null when the hours
   do not make sense together. */
export function setupMinutes(arrive, start, end, leave) {
  const [a, s, e, l] = [arrive, start, end, leave].map(mins);
  if ([a, s, e, l].includes(null) || a > s) return null;
  const total = (s - a) + (l >= e ? l - e : l + 1440 - e);
  return total > 720 ? null : total;
}

export function hoursText(total) {
  if (total === 60) return 'שעה אחת';
  const h = Math.floor(total / 60), m = total % 60;
  return m === 0 ? h + ' שעות' : m === 30 && h ? h + '.5 שעות' : h ? h + ':' + String(m).padStart(2, '0') + ' שעות' : m + ' דקות';
}

// "₪2,500" → 2500; "אין דמי שכירות (ראו סעיף 7)" → 0 (tiny numbers are clause numbers)
export function priceNumber(v) {
  const m = String(v || '').replace(/,/g, '').match(/\d+(?:\.\d+)?/);
  return m && +m[0] >= 50 ? r2(+m[0]) : 0;
}

/* the studio's side of the table; the client's choices always start empty */
export function cleanCosts(c) {
  const o = c && typeof c === 'object' ? c : {};
  return {
    hourRate: num(o.hourRate, 100000),
    setupRate: num(o.setupRate, 100000),
    // what the total says when setup hours are not charged
    setupNote: String(o.setupNote || '').replace(/\s+/g, ' ').trim().slice(0, 60),
    glassPrice: num(o.glassPrice, 10000),
    glassQty: 0,
    others: (Array.isArray(o.others) ? o.others : []).slice(0, 5)
      .map((x) => ({ name: String(x?.name || '').replace(/\s+/g, ' ').trim().slice(0, 80), price: num(x?.price, 1000000), on: false }))
      .filter((x) => x.name && x.price),
  };
}

/* what the client ticked, applied to what the studio offered. Nothing that was
   not offered can be added, and no price is ever taken from the client. */
export function withChoices(costs, pick) {
  const c = { ...costs, others: (costs.others || []).map((x) => ({ ...x, on: false })) };
  const q = Math.floor(Number(pick?.glassQty) || 0);
  c.glassQty = c.glassPrice > 0 && q > 0 ? Math.min(q, 1000) : 0;
  (Array.isArray(pick?.others) ? pick.others : []).forEach((i) => { if (Number.isInteger(i) && c.others[i]) c.others[i].on = true; });
  return c;
}

export function bill(b) {
  const c = b.costs || {};
  const event = eventMinutes(b.start, b.end);
  const setup = setupMinutes(b.arrive, b.start, b.end, b.leave) || 0;
  const hourly = c.hourRate > 0 && event > 0;
  const eventSum = hourly ? r2(event / 60 * c.hourRate) : 0;
  const setupSum = hourly && c.setupRate > 0 ? r2(setup / 60 * c.setupRate) : 0;
  const baseText = b.basePrice || b.price || '';
  const base = hourly ? r2(eventSum + setupSum) : priceNumber(baseText);
  const glassSum = r2((c.glassPrice || 0) * (c.glassQty || 0));
  const extras = r2(glassSum + (c.others || []).reduce((t, x) => t + (x.on ? x.price : 0), 0));
  const net = r2(base + extras);
  const vat = r2(net * VAT);
  return { hourly, event, setup, eventSum, setupSum, base, baseText: hourly ? money(base) : baseText, glassSum, extras, net, vat, total: r2(net + vat) };
}

/* keeps b.price, which the panel, the mails and the invoice read, in step */
export function syncPrice(b) {
  if (!b.costs) return b;
  if (b.basePrice === undefined) b.basePrice = b.price || '';
  const t = bill(b);
  if (t.hourly) b.basePrice = t.baseText;
  b.price = t.extras ? money(t.net) : b.basePrice;
  return b;
}
