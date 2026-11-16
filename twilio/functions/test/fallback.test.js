// Unit tests for functions/fallback.protected.js. Run: node --test test/  (Node 22, no extra deps).
// The handler is called the way Twilio Runtime calls it: (context, event, callback), with the
// Runtime's global `Twilio` (the helper library) in scope.
const test = require('node:test');
const assert = require('node:assert/strict');

global.Twilio = require('twilio');
const { handler } = require('../functions/fallback.protected.js');

const context = { FRONT_DESK_CLIENT: 'front_desk' };

function run(event) {
  return new Promise((resolve, reject) => {
    handler(context, event, (err, twiml) => (err ? reject(err) : resolve(twiml.toString())));
  });
}

test('a website visitor call says the demo is unavailable and hangs up, never ringing staff', async () => {
  const xml = await run({ From: 'client:visitor_abcdefghijklmnop', CallSid: 'CA1', ErrorCode: '11200' });
  assert.match(xml, /<Say[^>]*>Sorry, the live demo is unavailable right now\. Please try again later\.<\/Say>/);
  assert.match(xml, /<Hangup\/>/);
  assert.ok(!xml.includes('<Dial'), 'no Dial');
  assert.ok(!xml.includes('front_desk'), 'the softphone is never rung');
});

test('a phone caller still hears the apology and rings the front desk client', async () => {
  const xml = await run({ From: '+15550100001', CallSid: 'CA2', ErrorCode: '11200' });
  assert.match(xml, /connecting you with our staff/);
  assert.match(xml, /<Dial[^>]*><Client>front_desk<\/Client><\/Dial>/);
});
