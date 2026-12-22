import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.RESEND_API_KEY = 'test';
const { proofReminderToClient, proofToStudio } = await import('../api/_mail.mjs');

const b = { name: 'לקוחה', email: 'client@example.com', date: '2026-12-29', start: '19:00', end: '22:00', price: '₪750' };

test('the reminder mails the renter the amount and the link to upload the receipt', async () => {
  const sent = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (u, o) => { sent.push(JSON.parse(o.body)); return new Response('{}'); };
  try {
    assert.equal(await proofReminderToClient(b, 'abcdef1'), true);
    assert.equal(await proofReminderToClient({ ...b, email: '' }, 'abcdef1'), false);
  } finally { globalThis.fetch = real; }
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].to, ['client@example.com']);
  assert.match(sent[0].html, /contract\?bid=abcdef1&amp;proof=1/);
  assert.match(sent[0].text, /₪885 כולל מע"מ/);
});

test('the receipt goes to the address the contract names', async () => {
  const sent = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (u, o) => { sent.push(JSON.parse(o.body)); return new Response('{}'); };
  try { await proofToStudio(b, 'abcdef1', { name: 'a.pdf', data: 'AAAA' }); } finally { globalThis.fetch = real; }
  assert.deepEqual(sent[0].to, ['tutlavi.studio@gmail.com']);
});
