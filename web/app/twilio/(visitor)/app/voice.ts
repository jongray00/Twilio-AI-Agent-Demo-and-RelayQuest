// Browser calling for visitor pages (the health app and the game finale share it).
// The Voice JS SDK is loaded by dynamic import only when a call starts.
// Device and Call APIs checked against @twilio/voice-sdk 2.18.5 typings (es5/twilio/device.d.ts, call.d.ts) and
// https://www.twilio.com/docs/voice/sdks/javascript/twilio-device and
// https://www.twilio.com/docs/voice/sdks/javascript/twilio-call (sendDigits, mute, disconnect, events).

export const MIC_DENIED_COPY = "Voice needs a microphone. You can continue in chat.";
/** Client-side cap; the server also limits every visitor call to 300 s. */
export const MAX_CALL_S = 300;

export type MicState = "ok" | "denied" | "unavailable";

/**
 * Asks for the microphone once, before any call is placed, so a refusal never starts a call.
 * The stream is stopped right away; the SDK opens its own.
 */
export async function checkMicrophone(): Promise<MicState> {
  try {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) return "unavailable";
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((t) => t.stop());
    return "ok";
  } catch (e) {
    const name = (e as { name?: string })?.name ?? "";
    return name === "NotAllowedError" || name === "SecurityError" || name === "PermissionDeniedError" ? "denied" : "unavailable";
  }
}

/**
 * True for a microphone failure reported by the SDK: 31401 permission denied, 31402 acquisition failed
 * (https://www.twilio.com/docs/api/errors/31401, /31402), 31208 the older permission code, or a raw DOMException.
 */
export function isMicError(e: unknown): boolean {
  const err = e as { code?: number; name?: string } | null;
  if (!err) return false;
  if (err.code === 31401 || err.code === 31402 || err.code === 31208) return true;
  return ["NotAllowedError", "NotFoundError", "NotReadableError", "PermissionDeniedError"].includes(err.name ?? "");
}

export type VoiceHandlers = {
  /** The call is answered; `callSid` is the parent call SID. */
  onLive?: (callSid: string | null) => void;
  /** The call is over. `error` is set when it ended because of a failure. */
  onEnd?: (info: { error?: string; mic?: boolean; capped?: boolean }) => void;
  /** The SDK's volume event: input (you) and output (Ava) levels, 0 to 1, many times a second. */
  onVolume?: (input: number, output: number) => void;
};

/** The part of the SDK's AudioHelper (device.audio, @twilio/voice-sdk 2.18.5 audiohelper.d.ts) used by device pickers. */
export type VoiceAudio = {
  availableInputDevices: Map<string, MediaDeviceInfo>;
  availableOutputDevices: Map<string, MediaDeviceInfo>;
  readonly inputDevice: MediaDeviceInfo | null;
  isOutputSelectionSupported: boolean;
  speakerDevices: { get(): Set<MediaDeviceInfo>; set(deviceIdOrIds: string | string[]): Promise<void> };
  setInputDevice(deviceId: string): Promise<void>;
  on(ev: "deviceChange", fn: () => void): unknown;
  removeListener(ev: "deviceChange", fn: () => void): unknown;
};

export type VoiceCall = {
  disconnect: () => void;
  /** DTMF to the far end, for example a Studio Gather. */
  sendDigits: (digits: string) => void;
  mute: (on: boolean) => void;
  callSid: () => string | null;
  /** device.audio while the call is up, else null (optional so older callers and fakes still fit). */
  audio?: () => VoiceAudio | null;
  /** call.getRemoteStream(): the far end's audio, used to silence the speaker. */
  remoteStream?: () => MediaStream | null;
};

type SdkCall = {
  on: (ev: string, fn: (...a: unknown[]) => void) => void;
  disconnect: () => void;
  sendDigits: (d: string) => void;
  mute: (on?: boolean) => void;
  parameters?: Record<string, string>;
  getRemoteStream?: () => MediaStream | undefined;
};

/**
 * Places one call with the visitor's token (the token's VoiceGrant names the TwiML App; no custom parameters
 * are sent, so the server reads who is calling from the token identity only). Hang up works at any time,
 * including while the call is still connecting.
 */
export function connectVoice(token: string, h: VoiceHandlers = {}): VoiceCall {
  let over = false;
  let sdkCall: SdkCall | null = null;
  let device: { connect: (o?: object) => Promise<SdkCall>; destroy: () => void; audio?: VoiceAudio | null } | null = null;
  let sid: string | null = null;
  let live = false;
  let cap: ReturnType<typeof setTimeout> | null = null;

  const finish = (info: { error?: string; mic?: boolean; capped?: boolean } = {}) => {
    if (over) return;
    over = true;
    if (cap) clearTimeout(cap);
    clearTimeout(answerBy);
    try {
      sdkCall?.disconnect();
    } catch {
      /* already gone */
    }
    try {
      device?.destroy();
    } catch {
      /* already gone */
    }
    h.onEnd?.(info);
  };

  // A call that is not answered within 30 s is given up, so the panel never sits on "Connecting".
  const answerBy = setTimeout(() => {
    if (!live) finish({ error: "The call did not connect. Please try again." });
  }, 30_000);

  (async () => {
    try {
      const { Device } = await import("@twilio/voice-sdk");
      if (over) return;
      const d = new Device(token, { logLevel: "error", closeProtection: false });
      device = d as unknown as typeof device;
      d.on("error", (e: unknown) => {
        // Before the call is answered any device failure (token, network, microphone) ends the attempt, so nothing hangs.
        if (isMicError(e)) finish({ mic: true, error: MIC_DENIED_COPY });
        else if (!live) finish({ error: "The call could not start." });
      });
      const c = (await d.connect()) as unknown as SdkCall;
      sdkCall = c;
      if (over) {
        c.disconnect();
        d.destroy();
        return;
      }
      c.on("accept", () => {
        live = true;
        sid = c.parameters?.CallSid ?? null;
        cap = setTimeout(() => finish({ capped: true }), MAX_CALL_S * 1000);
        h.onLive?.(sid);
      });
      c.on("volume", (i, o) => h.onVolume?.(Number(i) || 0, Number(o) || 0));
      c.on("disconnect", () => finish());
      c.on("cancel", () => finish());
      c.on("reject", () => finish({ error: "The call was not answered." }));
      c.on("error", (e: unknown) => finish(isMicError(e) ? { mic: true, error: MIC_DENIED_COPY } : { error: "The call ended because of an error." }));
    } catch (e) {
      finish(isMicError(e) ? { mic: true, error: MIC_DENIED_COPY } : { error: "The call could not start." });
    }
  })();

  return {
    disconnect: () => finish(),
    sendDigits: (digits) => {
      try {
        if (!over && /^[0-9*#w]+$/.test(digits)) sdkCall?.sendDigits(digits);
      } catch {
        /* the call ended meanwhile */
      }
    },
    mute: (on) => {
      try {
        sdkCall?.mute(on);
      } catch {
        /* ignore */
      }
    },
    callSid: () => sid,
    audio: () => (over ? null : device?.audio ?? null),
    remoteStream: () => (over ? null : sdkCall?.getRemoteStream?.() ?? null),
  };
}

/**
 * Asks for the microphone, then dials only if the caller's panel is still on screen. The microphone prompt
 * can stay open while the visitor leaves; a call placed after that would have no hang-up button.
 * Pure orchestration (tested in scripts/test-health-app.mjs); `connect` must be the only thing that dials.
 */
export async function placeCall(o: {
  alive: () => boolean;
  check: () => Promise<MicState>;
  connect: () => VoiceCall;
}): Promise<{ cancelled: boolean; mic: MicState; call: VoiceCall | null }> {
  const mic = await o.check();
  if (!o.alive()) return { cancelled: true, mic, call: null };
  if (mic !== "ok") return { cancelled: false, mic, call: null };
  // connect() reports by callbacks and synchronously; if the panel left meanwhile, hang up at once.
  const call = o.connect();
  if (!o.alive()) {
    call.disconnect();
    return { cancelled: true, mic, call: null };
  }
  return { cancelled: false, mic, call };
}
