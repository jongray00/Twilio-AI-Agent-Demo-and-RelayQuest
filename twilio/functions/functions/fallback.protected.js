// Voice fallback URL for the Lakeshore main line. Hosted on Twilio, so it keeps answering when our
// server is down, hung or unreachable. Twilio calls it when the primary voice URL fails (error,
// non-2xx, or no answer within the 15 second limit) and passes ErrorCode and ErrorUrl so we can see why.
exports.handler = function (context, event, callback) {
  console.log('fallback used', {
    ErrorCode: event.ErrorCode,
    ErrorUrl: event.ErrorUrl,
    CallSid: event.CallSid,
  });
  const twiml = new Twilio.twiml.VoiceResponse();
  const voice = { voice: 'Polly.Joanna-Neural' };
  // A website visitor's browser call (client:visitor_<id>) never rings the presenter's softphone.
  if (String(event.From || '').startsWith('client:visitor_')) {
    twiml.say(voice, 'Sorry, the live demo is unavailable right now. Please try again later.');
    twiml.hangup();
    return callback(null, twiml);
  }
  twiml.say(
    voice,
    "Thanks for calling Lakeshore Family Health. Our scheduling system is unavailable right now, " +
      'so I am connecting you with our staff.'
  );
  const dial = twiml.dial({ timeout: 20, callerId: event.From });
  dial.client(context.FRONT_DESK_CLIENT);
  twiml.say(voice, 'Sorry, our staff are with other patients. Please call back in a few minutes. Goodbye.');
  return callback(null, twiml);
};
