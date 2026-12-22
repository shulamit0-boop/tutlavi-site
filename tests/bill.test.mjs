/* The money in the contract: one calculation, used by the page and the server. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bill, cleanCosts, withChoices, syncPrice, setupMinutes, hoursText, money } from '../bill.mjs';

const slot = { start: '19:00', end: '22:00', arrive: '17:00', leave: '23:30' };

test('hourly rent, setup hours, extras and VAT add up', () => {
  const costs = withChoices(cleanCosts({ hourRate: 500, setupRate: 200, glassPrice: 3, others: [{ name: 'מקרן', price: 150 }] }), { glassQty: 30, others: [0] });
  const t = bill({ ...slot, costs });
  assert.deepEqual([t.eventSum, t.setupSum, t.base, t.extras, t.net, t.vat, t.total], [1500, 700, 2200, 240, 2440, 439.2, 2879.2]);
});
test('a client can only pick what was offered', () => {
  const c = withChoices(cleanCosts({ others: [{ name: 'א', price: 100 }] }), { glassQty: 50, others: [3, '0'], glassPrice: 1 });
  assert.equal(c.glassQty, 0);
  assert.equal(c.others[0].on, false);
});
test('the studio form cannot pre-tick an extra', () => {
  assert.equal(cleanCosts({ glassPrice: 3, glassQty: 9 }).glassQty, 0);
});
test('a fixed price stays as written, also in words', () => {
  assert.equal(syncPrice({ ...slot, price: '₪2,500', costs: cleanCosts(null) }).price, '₪2,500');
  assert.equal(syncPrice({ ...slot, price: 'אין דמי שכירות (ראו סעיף 7)', costs: cleanCosts(null) }).price, 'אין דמי שכירות (ראו סעיף 7)');
});
test('a contract without costs is left alone', () => {
  assert.deepEqual(syncPrice({ price: '₪750' }), { price: '₪750' });
});
test('setup hours', () => {
  assert.equal(setupMinutes('17:00', '19:00', '22:00', '00:30'), 270);
  assert.equal(setupMinutes('20:00', '19:00', '22:00', '23:00'), null);
  assert.equal(hoursText(210), '3.5 שעות');
  assert.equal(money(421.2), '₪421.20');
});
test('the wording for free setup hours is kept, on one line, and costs nothing', () => {
  const costs = cleanCosts({ hourRate: 250, setupNote: ' ללא חיוב נוסף,\n הטבת לקוח ' });
  assert.equal(costs.setupNote, 'ללא חיוב נוסף, הטבת לקוח');
  assert.equal(bill({ ...slot, costs }).net, 750);
});
