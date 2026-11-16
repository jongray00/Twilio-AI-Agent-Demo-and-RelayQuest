// Unit tests for functions/front-desk.protected.js. Run: node --test test/  (Node 22, no extra deps).
// The handler is called the way Twilio Runtime calls it: (context, event, callback).
const test = require('node:test');
const assert = require('node:assert/strict');
const { handler } = require('../functions/front-desk.protected.js');

const context = { CRM_API_URL: 'https://crm.example.test', CRM_API_KEY: 'secret-key' };

function run(event, fetchImpl) {
  const original = global.fetch;
  const calls = [];
  global.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return fetchImpl(url, init);
  };
  return new Promise((resolve, reject) => {
    handler(context, event, (err, body) => (err ? reject(err) : resolve({ body, calls })));
  }).finally(() => {
    global.fetch = original;
  });
}

const ok = (json) => async () => ({ ok: true, status: 200, json: async () => json });

test('forwards the key in a header, never in the URL', async () => {
  const { calls } = await run({ account: '1001', call_sid: 'CA123' }, ok({ tier: 'vip', summary: 's', callback: '' }));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init.headers['X-Records-Key'], 'secret-key');
  assert.ok(!calls[0].url.includes('secret-key'));
  const url = new URL(calls[0].url);
  assert.equal(url.origin + url.pathname, 'https://crm.example.test/twilio/crm/front-desk');
  assert.equal(url.searchParams.get('call_sid'), 'CA123');
  assert.equal(url.searchParams.get('account'), '1001');
});

test('returns the parsed JSON', async () => {
  const answer = { tier: 'urgent', summary: 'Asks about ibuprofen.', callback: '' };
  const { body } = await run({ account: '1001', call_sid: 'CA123' }, ok(answer));
  assert.deepEqual(body, answer);
});

test('a fetch failure maps to unknown', async () => {
  const { body } = await run({ account: '1001', call_sid: 'CA123' }, async () => {
    throw new Error('network down');
  });
  assert.deepEqual(body, { tier: 'unknown' });
});

test('a non-2xx answer maps to unknown', async () => {
  const { body } = await run({ account: '1001', call_sid: 'CA123' }, async () => ({ ok: false, status: 401, json: async () => ({}) }));
  assert.deepEqual(body, { tier: 'unknown' });
});
