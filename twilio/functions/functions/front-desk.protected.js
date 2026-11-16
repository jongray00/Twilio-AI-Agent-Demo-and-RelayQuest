// The Studio front desk flow's Run Function widget calls this with account (the 4 digits the website
// visitor typed on the on-screen keypad) and call_sid ({{trigger.call.CallSid}}). HandoffData from the
// AI session does not reach Studio, so the backend finds the handoff by the call and decides the tier.
// "protected" in the file name: Twilio rejects any request without a valid X-Twilio-Signature.
//
// Returns the backend's JSON as is: {tier: vip|urgent|standard|unknown, summary, callback}.
// The records key goes in the X-Records-Key header from the Function environment, never in the URL.
// Any failure (network, timeout, non-2xx) is {tier: "unknown"}, a normal result: Studio's Split then
// takes the "Thanks for holding" branch instead of the fail transition.

exports.handler = async function (context, event, callback) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000); // well under Studio's 10 second limit
  try {
    const url = new URL('/twilio/crm/front-desk', context.CRM_API_URL);
    url.searchParams.set('call_sid', String(event.call_sid || ''));
    url.searchParams.set('account', String(event.account || ''));
    const res = await fetch(url.toString(), {
      headers: { 'X-Records-Key': context.CRM_API_KEY },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`CRM answered ${res.status}`);
    return callback(null, await res.json());
  } catch (err) {
    console.error('front desk lookup failed', err.message);
    return callback(null, { tier: 'unknown' });
  } finally {
    clearTimeout(timer);
  }
};
