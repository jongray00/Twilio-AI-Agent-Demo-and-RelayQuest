import type { ChatMsg, PortalAdapter, PortalInfo, PortalPatient } from "@/components/portal";
import { postJson } from "@/lib/portal-api";

type Portal = { patient_label: string; first_name: string; visits: { display: string }[] };
type Chat = { session_id: string; greeting: string | null };
type Reply = { replies: { text: string }[]; ended: boolean };
type CallToken = { token: string; agent_id: string };

let n = 0;
const id = () => `m${++n}`;

export const blandPortal: PortalAdapter = {
  title: "Patient portal",
  backHref: "/bland",
  async loadPortal(patient: PortalPatient): Promise<PortalInfo> {
    const p = await postJson<Portal>("/bland/web/portal", { patient });
    return { patientLabel: p.patient_label, firstName: p.first_name, visits: p.visits };
  },
  async openChat(patient, onMessage) {
    // Chat runs over our own API (the Pathway Chat API behind it), signed in by the server.
    const chat = await postJson<Chat>("/bland/web/chat", { patient });
    if (chat.greeting) onMessage({ id: id(), who: "agent", text: chat.greeting });
    return {
      send: async (text) => {
        onMessage({ id: id(), who: "patient", text });
        const r = await postJson<Reply>("/bland/web/message", { session_id: chat.session_id, text });
        for (const t of r.replies) onMessage({ id: id(), who: "agent", text: t.text } satisfies ChatMsg);
        if (r.ended) onMessage({ id: id(), who: "note", text: "The conversation ended." });
      },
      close: () => {},
    };
  },
  async startCall(patient, events) {
    const t = await postJson<CallToken>("/bland/web/call-token", { patient });
    // The browser build of the SDK expects this global to exist before it loads.
    (window as unknown as { react?: unknown }).react ??= {};
    const { default: Webchat } = await import("@blandsdk/client/webchat"); // portal page only
    const webchat = new Webchat({});
    let over = false;
    const done = (why?: string) => {
      if (over) return;
      over = true;
      events.onEnd(why);
    };
    webchat.on("open", () => events.onLive());
    webchat.on("closed", () => done());
    webchat.on("error", () => done("The call ended because of an error."));
    await webchat.start({ agentId: t.agent_id, sessionId: t.token });
    if (!over) events.onLive(); // start resolves once the socket is open; the open event may have fired already
    return {
      hangup: () => {
        if (over) return;
        over = true;
        webchat.stop();
      },
      // The SDK exposes no mute control, so no mute function is offered.
    };
  },
};
