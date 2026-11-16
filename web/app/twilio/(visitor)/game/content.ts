// RelayQuest dialogue, questions and encouragement (Task 14). Pure data (no React, Phaser or DOM) so the
// node test can compile it. Each question carries a source comment: the repo's live results first, then the
// prep guide (docs/prep/*.md, checked against Twilio docs on 2026-11-14), then the Twilio doc URL.
// Copy rules (enforced by scripts/test-game-progress.mjs): no em dashes, none of the banned filler words, and
// the inspiration credit name only in CREDIT.
// Wording follows Twilio's official docs (URL in each source comment); repo results back the measured behavior.
// The game teaches the parts, not one story: the two lead roles are the Customer and the AI Agent, and scenarios
// range across bookings, orders, support and account changes. The facts behind each question are the same either way.
import type { ZoneId } from "../../../../lib/visitor-events";

export type Question = {
  id: string;
  prompt: string;
  choices: string[];
  correct: number; // index into choices
  hint: string; // shown after a wrong answer
  plain: string; // "In plain words": an everyday version anyone can follow, shown after the right answer
  explain: string; // "Technically": the same idea in Twilio's own terms, shown under the plain line
};

/** Two layers per concept: everyday words first, then Twilio's own terms. */
export type Lesson = { plain: string; technical: string };

export type Zone = {
  id: ZoneId;
  building: string;
  component: string; // the real component on the building sign
  role: string; // shown first, e.g. "Relay Operator"
  character: string; // friendly first name, shown second
  intro: string[];
  lesson: Lesson; // shown with the last intro line
  questions: Question[]; // main path: 1 per zone
  unlockLine: string; // the character's reaction when the gate opens
  badge: string;
};

export type Extra = {
  id: string;
  zone: ZoneId; // the stretch of town it sits in
  role: string;
  character: string;
  place: string; // where they stand, shown in the dialogue header
  lines: string[];
  question?: Question;
  more?: Question[]; // deeper optional questions, asked after `question`
  badge?: string;
};

/** The two lead roles every scenario uses: role first, friendly name second. */
export const CAST = {
  customer: { role: "Customer", name: "Sam" },
  agent: { role: "AI Agent", name: "Ava" },
} as const;

/** "Relay Operator · Rae": the dialogue header and NPC label format. */
export function speakerLabel(role: string, name: string): string {
  return `${role} · ${name}`;
}

export const ZONES: Zone[] = [
  {
    id: "relay", building: "Relay Tower", component: "ConversationRelay", role: "Relay Operator", character: "Rae",
    intro: [
      "Hi, I'm Rae, the Relay Operator! Every story here has two roles: the Customer (Sam) and the AI Agent (Ava).",
      "My tower is ConversationRelay. It handles the live call for you: speech-to-text, text-to-speech, and keeping the session going.",
      "It connects to your AI application, the code you host, through a WebSocket. Your application reads what the Customer said and writes the reply, usually with an LLM like Claude or GPT.",
    ],
    // Source: https://www.twilio.com/docs/voice/twiml/connect/conversationrelay ("routes a call to the Conversation Relay
    // service"; "handles the complexities of live, synchronous voice calls, such as speech-to-text (STT) and text-to-speech
    // (TTS) conversions, session management"; "connects to your AI application through a WebSocket"; "Your application
    // receives transcribed caller speech in structured messages and sends responses as text").
    lesson: {
      plain: "I listen to the Customer and speak the AI Agent's replies, so your application only ever works in text.",
      technical: "<ConversationRelay> routes the call to Conversation Relay, which sends your application transcribed speech over a WebSocket and speaks the text it sends back.",
    },
    questions: [
      {
        // Source: docs/prep/MEDIA-STREAMS-VS-CONVERSATIONRELAY.md s.2 (`prompt` with `voicePrompt`, `text` tokens out);
        // https://www.twilio.com/docs/voice/conversationrelay/websocket-messages ("sends this message when the caller speaks").
        id: "relay-1",
        prompt: "The Customer says, \"Where is my order?\" When the Customer speaks, what does your app's WebSocket server receive from ConversationRelay? (Your app calls the LLM only afterwards.)",
        choices: [
          "The sound of the sentence, as audio",
          "A prompt message with the words as text, which your app then sends to the LLM",
          "A recording of the call, after it ends",
        ],
        correct: 1,
        hint: "Remember: ConversationRelay turns speech into text, so your app reads and writes text, it never hears audio.",
        plain: "Your app gets a written note of what was said, never the sound. It is your app, not Twilio, that asks the LLM what to reply.",
        explain: "A prompt message carries the words in voicePrompt; your app answers with text tokens to speak.",
      },
    ],
    unlockLine: "You've got an ear for this! Take the Relay key. The Agent House is open.",
    badge: "Relay key",
  },
  {
    id: "agent", building: "Agent House", component: "Agent Connect", role: "Agent Builder", character: "Ada",
    intro: [
      "Welcome in, I'm Ada, the Agent Builder! I write the code that decides what the AI Agent says.",
      "Twilio Agent Connect brings me every message, on any channel. Tools do the real work.",
    ],
    // Source: https://www.twilio.com/docs/conversations/agent-connect/core-concepts ("All channels share a unified callback
    // interface"; "TAC does not run your AI logic"; "You provide the LLM application"; "a tool system that lets you define
    // functions your agent can call").
    lesson: {
      plain: "A switchboard that brings calls and texts to one desk.",
      technical: "Agent Connect calls your on_message_ready callback with each message; it does not run your AI logic, you bring the LLM.",
    },
    questions: [
      {
        // Source: docs/prep/TAC-ORCHESTRATOR-MEMORY.md s.1 (on_message_ready receives message, session, memory; "TAC automatically
        // sends it through the correct channel"); spike S3 and RESULTS.md "TAC text + Memory" (same agent answered by text);
        // https://www.twilio.com/docs/conversations/agent-connect/core-concepts
        id: "agent-1",
        prompt: "The Customer called support this morning. Tonight they text the same business instead. Which code answers?",
        choices: [
          "A second agent, written only for text messages",
          "A Studio flow, because texts skip the agent",
          "The same on_message_ready handler",
        ],
        correct: 2,
        hint: "Agent Connect looks after the channel. Which code answers the message?",
        plain: "One AI Agent can answer both calls and texts.",
        explain: "Agent Connect calls the same on_message_ready handler for voice and messaging (texts arrive through Conversation Orchestrator) and replies on the channel the customer used.",
      },
    ],
    unlockLine: "You think like an agent builder! Here's the Agent key.",
    badge: "Agent key",
  },
  {
    id: "desk", building: "Help Desk", component: "Human handoff", role: "Human Agent", character: "Hal",
    intro: [
      "Hello, I'm Hal, a Human Agent at the Help Desk. Some questions need a person, like a billing dispute.",
      "When the AI Agent hands me a call, the reason comes with it.",
    ],
    // Source: https://www.twilio.com/docs/voice/conversationrelay/websocket-messages (`end` message: handoffData is "data to
    // pass back in the <Connect> action callback"); https://www.twilio.com/docs/voice/twiml/connect/conversationrelay
    // (action URL requested "when the <Connect> verb ends", with HandoffData and SessionStatus `ended`).
    lesson: {
      plain: "A baton passed with a note taped to it.",
      technical: "The AI Agent ends the ConversationRelay session with handoffData, and your <Connect> action URL routes the call.",
    },
    questions: [
      {
        // Source: docs/prep/TAC-ORCHESTRATOR-MEMORY.md s.6 pattern 1 (`end` with `handoffData`, then `<Connect action>`);
        // RESULTS.md "TAC handoff" call CA858a972f; spike S2 (call CA5ff650c0, handoff reason reached after_relay);
        // https://www.twilio.com/docs/voice/conversationrelay/websocket-messages ("data to pass back in the <Connect> action callback").
        id: "desk-1",
        prompt: "The Customer disputes a charge, so the AI Agent hands them to Hal. How does Hal know why they're calling?",
        choices: [
          "Hal plays back the recording of the whole call first",
          "The handoff data carries the reason and a summary",
          "The Customer explains everything again from the start",
        ],
        correct: 1,
        hint: "The AI Agent's last move before letting go of the call carries a little note.",
        plain: "Hal gets a note with the reason, so the Customer doesn't repeat themselves.",
        explain: "The end message's handoffData reaches your <Connect> action URL as HandoffData, which routes the call.",
      },
    ],
    unlockLine: "Smooth handoff! Here's the Desk key. One stop left.",
    badge: "Desk key",
  },
  {
    id: "library", building: "Memory Library", component: "Conversations and Memory", role: "Librarian", character: "Lin",
    intro: [
      "Shh, welcome! I'm Lin, the Librarian. I keep every conversation and what each Customer has told us.",
      "That's how the AI Agent greets a returning Customer like an old friend.",
    ],
    // Source: https://www.twilio.com/docs/conversations/orchestrator/concepts/core ("organizes your voice calls, SMS messages,
    // and WhatsApp messages into conversations"); https://www.twilio.com/docs/conversations/memory ("A profile is the unified
    // record Conversation Memory keeps for each customer"; observations; Recall API).
    lesson: {
      plain: "A card file with one folder per Customer.",
      technical: "Orchestrator groups calls and texts into conversations; Memory keeps a customer profile the agent can recall.",
    },
    questions: [
      {
        // Source: spike S1 (second call from the same identity: memory obs=4, a stated preference observed);
        // docs/prep/TAC-ORCHESTRATOR-MEMORY.md s.3 (observations, summaries, recall per memory_mode) and the measured text recall
        // (RESULTS.md "TAC text + Memory"); https://www.twilio.com/docs/conversations/memory
        id: "library-1",
        prompt: "On Monday's call the Customer said they prefer morning deliveries. On Wednesday they text. How does the AI Agent know?",
        choices: [
          "The AI model remembers every conversation it has had",
          "A cookie on the Customer's phone carries the call",
          "Memory saved it on their profile and recalled it",
        ],
        correct: 2,
        hint: "The model forgets. Conversation Memory doesn't.",
        plain: "The model forgets; Memory keeps the note and hands it back next time.",
        explain: "Memory saved an observation on the profile, and Agent Connect recalled it for the text.",
      },
    ],
    unlockLine: "Every shelf filled! Take the Memory key. The phone box is open: go call the AI Agent!",
    badge: "Memory key",
  },
];

export const EXTRAS: Extra[] = [
  {
    id: "fisher", zone: "relay", role: "Stream Fisher", character: "Finn", place: "Lakeside pier",
    lines: [
      "Nice day for it. I'm Finn. Before ConversationRelay, my team tried building the voice part ourselves on Media Streams.",
      "Media Streams hands you the raw call audio over a WebSocket. Everything after that was ours to build.",
    ],
    question: {
      // Source: docs/prep/MEDIA-STREAMS-VS-CONVERSATIONRELAY.md s.1 (`start.mediaFormat` audio/x-mulaw 8000 1 channel, base64
      // payload; barge-in = your VAD plus `clear`) and RESULTS.md "Media Streams echo" (1,009 mu-law frames);
      // https://www.twilio.com/docs/voice/media-streams/websocket-messages
      id: "relay-x",
      prompt: "Finn's team gets the caller's audio from Media Streams. What lands on their WebSocket, and what's left for them to build?",
      choices: [
        "Raw 8 kHz mu-law phone audio; speech and voice are theirs",
        "Clean text, so only the AI model is left for them to build",
        "Studio-quality stereo audio, so only speech-to-text is left",
      ],
      correct: 0,
      hint: "Phone audio is narrow. And who would notice the Customer talking over the AI Agent without ConversationRelay?",
      plain: "They get the raw sound of the call, like a tape, and build the ears and the voice themselves.",
      explain: "Media Streams sends base64 audio/x-mulaw at 8000 Hz, so speech-to-text, text-to-speech and barge-in are yours to build.",
    },
    more: [
      {
        // Source: RESULTS.md "TAC barge-in" call CA1dc8a932 (two interrupts handled); docs/prep/MEDIA-STREAMS-VS-CONVERSATIONRELAY.md s.2
        // (`interrupt` with `utteranceUntilInterrupt`); https://www.twilio.com/docs/voice/conversationrelay/websocket-messages
        // ("when the caller interrupts TTS playback by speaking"); `interruptible` default `any`:
        // https://www.twilio.com/docs/voice/twiml/connect/conversationrelay
        id: "relay-2",
        prompt: "The AI Agent is reading out three options and the Customer cuts in after the first. Who stops the voice?",
        choices: [
          "ConversationRelay stops the audio and tells your app what the caller heard",
          "Your app's server hears the Customer and mutes the line itself",
          "Nobody: the agent finishes the list, then they ask again",
        ],
        correct: 0,
        hint: "Who is holding the microphone and the speaker here?",
        plain: "ConversationRelay is like a polite speaker who stops mid-sentence when someone talks, and remembers where they stopped.",
        explain: "ConversationRelay stops playback and sends an interrupt message with utteranceUntilInterrupt, the part the caller heard.",
      },
    ],
    badge: "Deep diver",
  },
  {
    id: "beekeeper", zone: "agent", role: "Beekeeper", character: "Pip", place: "Agent House beehives",
    lines: [
      "Bzz, hello! I'm Pip. My bees and the AI Agent have something in common: neither can change a real record alone.",
      "The AI Agent's model can only ask for a tool. Your own code runs it against real systems.",
    ],
    question: {
      // Source: docs/prep/TAC-ORCHESTRATOR-MEMORY.md s.1 ("TAC does not run your AI logic"; the model requests tools, your code
      // runs them); RESULTS.md ("Tool calls median 2 ms (56 calls)"; a TAC booking call: 16 tool calls, change committed);
      // https://www.twilio.com/docs/conversations/agent-connect/core-concepts ("TAC does not run your AI logic"; tool system).
      id: "agent-x",
      prompt: "The AI Agent tells the Customer, \"Done, your refund is on its way.\" What must have happened first?",
      choices: [
        "The AI Agent's model wrote the refund into its own memory",
        "Agent Connect issued it when it heard the word refund",
        "Nothing yet; staff issue it after the call ends",
        "Your own code ran the refund tool, and it worked",
      ],
      correct: 3,
      hint: "A model can promise anything. Who holds the real records?",
      plain: "The AI only asks; your code does the real work and reports whether it worked.",
      explain: "The model only requests a tool; your code runs it against the real system, and only a success lets the AI Agent confirm.",
    },
    more: [
      {
        // Source: docs/prep/MEDIA-STREAMS-VS-CONVERSATIONRELAY.md s.2 ("Conversation Relay doesn't integrate directly with any
        // LLM providers"); docs/prep/TAC-ORCHESTRATOR-MEMORY.md s.1 ("any LLM provider"; no Anthropic adapter, Claude called by
        // our own code); RESULTS.md (model `claude-haiku-5-5` "through an LLM adapter in our own code");
        // https://www.twilio.com/docs/conversations/agent-connect/core-concepts ("You provide the LLM application").
        id: "agent-2",
        prompt: "The business wants its AI Agent to try a different AI model. What changes?",
        choices: [
          "The phone number and the ConversationRelay settings",
          "The adapter in your own code",
          "Everything, since Twilio picks the model for you",
        ],
        correct: 1,
        hint: "ConversationRelay sends text to your code. Does ConversationRelay know which model reads it?",
        plain: "Like hiring a new writer: the phone line stays the same.",
        explain: "ConversationRelay doesn't call an LLM; your code does, so you swap the adapter in your code.",
      },
    ],
    badge: "Busy bee",
  },
  {
    id: "gardener", zone: "desk", role: "Gardener", character: "Hazel", place: "By the well",
    lines: [
      "Hello, hello! I'm Hazel. A small business has one help desk, but big ones run whole contact centers.",
      "With Flex, a handoff becomes a task that TaskRouter queues for the right person.",
    ],
    question: {
      // Source: docs/prep/TAC-ORCHESTRATOR-MEMORY.md s.6 patterns 2 and 3 (routing attributes become task attributes carrying
      // conversation id, memory store id, profile id; third-party desks via SIP x- headers or UUI);
      // https://www.twilio.com/en-us/blog/developers/best-practices/ai-human-handoff-tac-orchestrator-studio-flex
      id: "desk-x",
      prompt: "The business grows to forty Human Agents on Flex. Where does the AI Agent's context ride along so they see it?",
      choices: [
        "In the caller ID shown on the agent's desk phone",
        "In the task's attributes",
        "Nowhere; agents read the transcript after the call",
      ],
      correct: 1,
      hint: "TaskRouter routes tasks. What does a task carry?",
      plain: "The note travels with the job ticket to whoever picks it up.",
      explain: "With Flex, handoff details ride in the TaskRouter task's attributes, so the agent sees who is calling and why.",
    },
    more: [
      {
        // Source: RESULTS.md "TAC handoff" ("spoken fallback on no answer") and "Studio router, VIP" (check_staff_answered to the
        // fallback line); docs/prep/TAC-ORCHESTRATOR-MEMORY.md s.6 ("Without a staff answer the caller hears the fallback message");
        // https://www.twilio.com/docs/voice/twiml/connect/conversationrelay (the action URL decides what happens next).
        id: "desk-2",
        prompt: "It's after hours and no Human Agent answers the handed-off call. What should the Customer hear?",
        choices: [
          "A spoken message on how the business follows up",
          "Ringing and ringing, until the Customer hangs up",
          "The AI Agent starting the whole call over from hello",
        ],
        correct: 0,
        hint: "A good handoff plans for the person not being there.",
        plain: "If nobody picks up, the Customer still hears what happens next.",
        explain: "If no one answers, your action URL can return TwiML that plays a spoken fallback, so no path ends in silence.",
      },
    ],
    badge: "Green thumb",
  },
  {
    id: "studio", zone: "desk", role: "Flow Builder", character: "Stu", place: "Studio Workshop",
    lines: [
      "Welcome to the Workshop! I'm Stu, the Flow Builder. Here we wire calls together on a canvas in Twilio Studio, no deploy needed.",
      "The ConversationRelay widget (run-conversation-relay in the flow JSON) puts a caller into ConversationRelay. When the AI Agent ends, the flow picks the call back up with the handoff data.",
    ],
    question: {
      // Source: docs/prep/TOOL-SELECTION.md s.5 and docs/prep/TAC-ORCHESTRATOR-MEMORY.md s.5 ("Studio does not host the
      // WebSocket, ConversationRelay does not connect to LLMs"); RESULTS.md "Studio ConversationRelay widget" (call CA08f836ef,
      // widget type run-conversation-relay); https://www.twilio.com/docs/studio/widget-library/run-conversationrelay
      id: "studio-1",
      prompt: "Stu drops the ConversationRelay widget into a flow. What does Studio still not do for you?",
      choices: [
        "Host your app's WebSocket server",
        "Turn the caller's speech into text for your app",
        "Pick the call back up after your app hands back",
      ],
      correct: 0,
      hint: "ConversationRelay needs someone to talk to on the other end.",
      plain: "Studio draws the path of the call, but you still host your app and call the LLM yourself.",
      explain: "The Run ConversationRelay widget needs your own wss:// endpoint, which Studio does not provide; when the session ends, the flow continues with the handoff data.",
    },
    badge: "Studio badge",
  },
  {
    id: "reader", zone: "library", role: "Cost Counter", character: "Ivy", place: "Library reading bench",
    lines: [
      "Oh, a visitor! I'm Ivy, I count the library's costs. Every time the AI Agent looks a Customer up, Memory runs a recall.",
    ],
    question: {
      // Source: docs/prep/TAC-ORCHESTRATOR-MEMORY.md s.1 (memory_mode never/once/always from TAC 2.5.0 source; a once-per-session mode
      // is one option, measured 11 recalls in 11 sessions in our results) and s.8 (recall $0.007 each);
      // https://www.twilio.com/en-us/products/conversational-ai/pricing
      id: "library-x",
      prompt: "The AI Agent could look the Customer up in Memory on every turn, or once when the conversation starts. Why might a team choose once?",
      choices: [
        "Memory can only be read once per day per Customer",
        "Recalling every turn would erase older observations",
        "Each recall is paid, and once gives the context",
      ],
      correct: 2,
      hint: "Count the turns in a long call and multiply.",
      plain: "Every lookup costs a little, so look once at the start.",
      explain: "A Memory recall costs $0.007, so twenty turns of recall is 14 cents a call, while one recall per session keeps cost down.",
    },
    more: [
      {
        // Source: docs/prep/TAC-ORCHESTRATOR-MEMORY.md s.2 object model (participant types CUSTOMER, HUMAN_AGENT, AI_AGENT, AGENT,
        // UNKNOWN; "only CUSTOMER gets a profile"); https://www.twilio.com/docs/conversations/orchestrator/concepts/core
        id: "library-2",
        prompt: "One conversation has the Customer, the AI Agent and a Human Agent in it. Who gets a Memory profile?",
        choices: [
          "All three, so everyone is remembered",
          "Only the Customer",
          "The AI Agent and Hal, the business's staff",
        ],
        correct: 1,
        hint: "Memory is about the person the business is serving.",
        plain: "Only the person being served gets a folder.",
        explain: "Participants are typed CUSTOMER, HUMAN_AGENT or AI_AGENT, and only the CUSTOMER gets a Memory profile.",
      },
    ],
    badge: "Bookworm",
  },
];

// One line per zone of what the player learned, shown on the phone box recap before the call (Task 15).
export const RECAP: Record<ZoneId, string> = {
  relay: "ConversationRelay hears the Customer, speaks for the AI Agent, and stops talking when the Customer cuts in.",
  agent: "One on_message_ready handler answers voice and texts, the model is swappable, and tools make changes real.",
  desk: "A handoff carries the reason to a Human Agent, with a spoken fallback if nobody answers.",
  library: "Orchestrator keeps one conversation, and Memory lets the AI Agent remember the Customer across calls and texts.",
};

export const MILESTONES: Record<"halfway" | "recap", { title: string; body: string }> = {
  halfway: { title: "Halfway there!", body: "Two keys on your ring. The AI Agent can hear you and think. Two gates to go." },
  recap: { title: "Every gate is open!", body: "You've met every part behind the AI Agent. The phone box at the end of the road is ready for you." },
};

export const CREDIT = "Inspired by TwilioQuest.";
