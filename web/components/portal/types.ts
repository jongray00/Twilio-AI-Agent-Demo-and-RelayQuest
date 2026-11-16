// What a route supplies to the patient portal page: how to reach its chat and voice products.
export type PortalPatient = "maria" | "james";
export type PortalInfo = { patientLabel: string; firstName: string; visits: { display: string }[] };
export type ChatMsg = { id: string; who: "patient" | "agent" | "note"; text: string };

export type ChatConn = {
  /** Send the patient's words. Replies arrive through the onMessage given to `open`. */
  send: (text: string) => Promise<void>;
  close: () => void;
};
export type CallConn = {
  hangup: () => void;
  /** Absent when the product has no mute control. */
  mute?: (on: boolean) => void;
};
export type CallEvents = {
  onLive: () => void;
  onEnd: (reason?: string) => void;
};

export type PortalAdapter = {
  /** Page heading shown under the clinic name. */
  title: string;
  /** Where the small back link goes (the route's console). */
  backHref: string;
  loadPortal: (patient: PortalPatient) => Promise<PortalInfo>;
  openChat: (patient: PortalPatient, onMessage: (m: ChatMsg) => void) => Promise<ChatConn>;
  startCall: (patient: PortalPatient, events: CallEvents) => Promise<CallConn>;
};
