// "How it works": short pseudocode for each step of a turn, written to be read in a few seconds. Plain names,
// plain-English comments. Lines marked `tw` call a Twilio API or carry a Twilio message, and only those are
// highlighted. Each step names the Twilio APIs it shows (`apis`); scripts/test-health-app.mjs checks that every
// one of them appears on a highlighted line. The real code is in backend/app/twilio (web.py, agent.py,
// tac_agent.py, verify.py), twilio/studio and twilio/functions.

export type PseudoLine = { t: string; tw?: true };
export type PseudoStep = {
  id: string;
  /** Short name for the step selector. */
  title: string;
  /** Where the real code lives. */
  where: string;
  apis: string[];
  lines: PseudoLine[];
};

const c = (t: string): PseudoLine => ({ t });
const tw = (t: string): PseudoLine => ({ t, tw: true });

export const PSEUDO: PseudoStep[] = [
  {
    id: "token",
    title: "Sign in",
    where: "backend web.py",
    apis: ["AccessToken", "ChatGrant", "VoiceGrant"],
    lines: [
      c("# The page opens: mint one token for this visitor"),
      tw("token = AccessToken(account, api_key, identity=visitor)"),
      tw("token.add_grant(ChatGrant(conversations_service))"),
      tw("token.add_grant(VoiceGrant(outgoing_app=twiml_app))"),
      c(""),
      c("# The browser uses it for chat and for calls"),
      c("return token.to_jwt()"),
    ],
  },
  {
    id: "chat-webhook",
    title: "Message in",
    where: "backend web.py",
    apis: ["onMessageAdded"],
    lines: [
      c("# Conversations calls this for every new message"),
      c("on POST /conversations/webhook:"),
      tw('    if event == "onMessageAdded" and author == visitor:'),
      c("        answer_later(conversation_sid, body)"),
      c(""),
      c("    # Reply fast; Ava posts her answer separately"),
      c("    return 200"),
    ],
  },
  {
    id: "chat-turn",
    title: "Ava thinks",
    where: "backend agent.py",
    apis: ["messages.create"],
    lines: [
      c("# One chat turn: the model plans, uses tools, replies"),
      c("history = conversation_so_far + [visitor_message]"),
      c("while True:"),
      c("    step = claude.stream(ava_prompt, history, tools)"),
      c("    if step.wants_tools: history += run(step.tools)"),
      c("    else: break"),
      c(""),
      c("# The reply goes back into the same Conversation"),
      tw("post_reply(step.text)   # messages.create"),
    ],
  },
  {
    id: "tools",
    title: "Tool calls",
    where: "backend agent.py",
    apis: [],
    lines: [
      c("# Ava's tools call the clinic's own services (mock here)"),
      c("find_slots(provider, days)   # open times"),
      c("hold_slot(slot)              # a short hold"),
      c("book(slot)                   # only after the Verify gate"),
      c("handoff(reason, summary)     # a person takes over"),
      c(""),
      c("# A confirmed change shows on the page, never by text"),
      c("show_on_screen(booking)"),
    ],
  },
  {
    id: "verify",
    title: "Verify gate",
    where: "backend verify.py",
    apis: ["verifications.create", "verification_checks.create"],
    lines: [
      c("# Before a change, check it is really the patient"),
      tw('verify.verifications.create(to=phone, channel="sms")'),
      tw("verify.verification_checks.create(to=phone, code=code)"),
      c(""),
      c("# On this demo the check is simulated:"),
      c("# no code is ever sent to anyone"),
      c("if visitor: mark_checked(simulated=True)"),
    ],
  },
  {
    id: "chat-reply",
    title: "Reply out",
    where: "backend web.py",
    apis: ["messages.create", "messageAdded"],
    lines: [
      c("# Post Ava's reply into the visitor's Conversation"),
      tw("conversations(conversation_sid).messages.create("),
      tw('    author="Ava", body=reply)'),
      c(""),
      c("# The browser's Conversations SDK shows it"),
      tw('conversation.on("messageAdded", show_message)'),
    ],
  },
  {
    id: "twiml",
    title: "Call answered",
    where: "backend tac_agent.py",
    apis: ["<Connect>", "<ConversationRelay>"],
    lines: [
      c("# device.connect() reached our TwiML App webhook"),
      c("on POST /voice/inbound:"),
      c("    response = VoiceResponse()"),
      tw('    connect = response.connect(action="/after-relay")'),
      tw('    connect.conversation_relay(url="wss://.../relay",'),
      tw("                               welcome_greeting=hello)"),
      tw("    return response   # <Connect><ConversationRelay>"),
    ],
  },
  {
    id: "cap",
    title: "Time limit",
    where: "backend tac_agent.py",
    apis: ["calls(call_sid).update", "time_limit"],
    lines: [
      c("# A closed tab can never leave a call running:"),
      c("# cap every website call at 5 minutes"),
      tw("client.calls(call_sid).update(time_limit=300)"),
    ],
  },
  {
    id: "relay",
    title: "Relay socket",
    where: "Agent Connect, tac_agent.py",
    apis: ["setup", "prompt", "interrupt", '"text"'],
    lines: [
      c("# ConversationRelay talks to Ava over one WebSocket"),
      c("on message from ConversationRelay:"),
      tw('    "setup"     -> start the session (call SID, caller)'),
      tw('    "prompt"    -> the caller\'s words, already transcribed'),
      tw('    "interrupt" -> the caller talked over Ava: stop'),
      c(""),
      c("# Ava answers token by token; Twilio speaks them"),
      tw('send({"type": "text", "token": word, "last": done})'),
    ],
  },
  {
    id: "memory",
    title: "Memory",
    where: "Agent Connect, tac_agent.py",
    apis: ["Memory"],
    lines: [
      c("# Orchestrator keeps each conversation;"),
      c("# Memory recalls what it knows about this caller"),
      tw("memory = session.memory   # Memory, recalled by Agent Connect"),
      c("prompt = ava_prompt + summary_of(memory)"),
    ],
  },
  {
    id: "agent-connect",
    title: "Ava speaks",
    where: "Agent Connect, tac_agent.py",
    apis: ["on_message_ready"],
    lines: [
      c("# Agent Connect runs Ava for every caller prompt"),
      tw("agent_connect.on_message_ready(on_message)"),
      c(""),
      c("async def on_message(words, session, memory):"),
      c("    async for token in claude.stream(words, memory, tools):"),
      tw("        yield token   # sent to ConversationRelay as text"),
    ],
  },
  {
    id: "relay-end",
    title: "Handoff",
    where: "backend tac_agent.py",
    apis: ['"end"', "handoffData", "HandoffData"],
    lines: [
      c("# Ava hands off: end the AI session with a summary"),
      tw('send({"type": "end", "handoffData": {reason, summary}})'),
      c(""),
      c("# Twilio posts it to the <Connect> action URL"),
      c("on POST /after-relay:"),
      tw("    data = request.form[\"HandoffData\"]"),
      c("    save_for_front_desk(call_sid, data)"),
    ],
  },
  {
    id: "redirect",
    title: "To Studio",
    where: "backend tac_agent.py",
    apis: ["<Redirect>", "Studio"],
    lines: [
      c("# Same call, next stop: the Studio front desk flow"),
      c("response = VoiceResponse()"),
      tw("response.redirect(Studio_flow_url)  # <Redirect>"),
      c("return response"),
    ],
  },
  {
    id: "studio-gather",
    title: "Keypad",
    where: "Studio flow lakeshore-front-desk",
    apis: ["Gather Input On Call"],
    lines: [
      c("# Studio flow, shown as steps instead of JSON"),
      tw("ask_account: Gather Input On Call"),
      c('    say "Please enter your account number"'),
      c("    keypad digits -> front_desk"),
      c("    no digits     -> ask again, then goodbye"),
    ],
  },
  {
    id: "studio-function",
    title: "Run Function",
    where: "Studio flow lakeshore-front-desk",
    apis: ["Run Function"],
    lines: [
      tw("front_desk: Run Function front-desk"),
      c("    with: CallSid, the digits"),
      c("    then -> route_by_tier"),
      c(""),
      c("route_by_tier: split on the account tier"),
    ],
  },
  {
    id: "function",
    title: "Function",
    where: "Twilio Function front-desk",
    apis: ["exports.handler", "callback"],
    lines: [
      c("// A Twilio Function: asks our backend about this call"),
      tw("exports.handler = async (context, event, callback) => {"),
      c("  const desk = await get(BACKEND + '/crm/front-desk',"),
      c("                         { call: event.CallSid })"),
      tw("  callback(null, { tier: desk.tier, summary: desk.summary })"),
      c("}"),
    ],
  },
  {
    id: "studio-say",
    title: "Front desk",
    where: "Studio flow lakeshore-front-desk",
    apis: ["Say/Play"],
    lines: [
      c("# The front desk reads the summary Ava left"),
      tw("say_summary: Say/Play"),
      c("    speaks the summary the Function returned"),
      c(""),
      c("# Or offers a callback when no one is free"),
      tw("say_callback: Say/Play"),
    ],
  },
];

export const PSEUDO_BY_ID = Object.fromEntries(PSEUDO.map((s) => [s.id, s])) as Record<string, PseudoStep>;
