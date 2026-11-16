// Studio's Run Function widget calls this with account_no (the 4 digits the caller typed) and call_sid.
// "protected" in the file name: Twilio rejects any request without a valid X-Twilio-Signature before
// this code runs, so only Studio (or another Twilio webhook on this account) can call it.
//
// Returns {tier, first_name, self_service_url}. The tier rule is decided here, not in the CRM:
//   care flag (for example post-op)  -> "urgent"   (clinical risk: a person takes it)
//   VIP                              -> "vip"      (concierge: a person takes it)
//   anything else                    -> "standard" (self-service SMS link)
//   no such account                  -> "unknown"  (ask again)
//   CRM down, slow or refusing us    -> "crm_down" (Studio sends the caller to staff)
// Failing toward a person is the safe default for a clinic. "crm_down" is returned as a normal
// result, not an HTTP 5xx: a 502 from a Function reached Studio as an empty 200 once, which sent a
// caller down the standard path with no link. Studio's own fail branch still covers a crash and the
// 10 second Run Function timeout.

exports.handler = async function (context, event, callback) {
  const accountNo = String(event.account_no || '');
  if (!/^\d{4}$/.test(accountNo)) return callback(null, { tier: 'unknown' });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000); // well under Studio's 10 second limit
  try {
    const res = await fetch(`${context.CRM_API_URL}/twilio/crm/accounts/${accountNo}`, {
      headers: {
        'X-Records-Key': context.CRM_API_KEY,
        'X-Call-Sid': String(event.call_sid || ''),
      },
      signal: controller.signal,
    });
    if (res.status === 404) return callback(null, { tier: 'unknown' });
    if (!res.ok) throw new Error(`CRM answered ${res.status}`);
    const account = await res.json();
    const flags = account.care_flags || [];
    const tier = flags.length > 0 ? 'urgent' : account.vip ? 'vip' : 'standard';
    return callback(null, {
      tier,
      first_name: account.first_name,
      self_service_url: account.self_service_url,
    });
  } catch (err) {
    console.error('lookup failed', err.message);
    return callback(null, { tier: 'crm_down' });
  } finally {
    clearTimeout(timer);
  }
};
