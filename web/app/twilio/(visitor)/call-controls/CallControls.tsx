"use client";
// Reusable video-call style controls for a visitor browser call: timer, mic and speaker (each with a device
// menu), optional keypad toggle, hang up. Works on any VoiceCall from ../app/voice (connectVoice).
// The host owns the call: onHangUp must run the host's own disconnect path, and mic mute goes through onMicMuted.
// Theme with the --cc-* custom properties on .cc-bar (see call-controls.css); place it with className.
import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import type { VoiceAudio, VoiceCall } from "../app/voice";
import { CALLBAR_COPY, callClock, deviceOptions, menuMove, type DeviceKind, type DeviceOption } from "./devices";
import "./call-controls.css";

export type CallControlsProps = {
  /** True once the call is answered; before that only Hang up works. */
  live: boolean;
  /** Seconds on the call, and the call limit, for "0:42 of 5:00". */
  secs: number;
  maxS: number;
  /** The current call (connectVoice's result), read when a control is used. */
  call: () => VoiceCall | null;
  micMuted: boolean;
  onMicMuted(on: boolean): void;
  /** Runs the host's hang-up path (the same one every other hang-up uses). */
  onHangUp(): void;
  /** Keypad toggle; left out, no keypad button is shown. */
  keypad?: { open: boolean; onToggle(): void };
  /** Placement and theme hook, for example "lt-callbar". */
  className?: string;
};

const Icon = ({ name }: { name: "mic" | "micOff" | "spk" | "spkOff" | "pad" | "hang" }) => (
  <svg className="cc-icon" viewBox="0 0 24 24" aria-hidden focusable="false">
    {name === "mic" || name === "micOff" ? (
      <>
        <rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor" />
        <path d="M6 11a6 6 0 0 0 12 0M12 17v4M8.5 21h7" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="square" />
      </>
    ) : null}
    {name === "spk" || name === "spkOff" ? (
      <path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor" />
    ) : null}
    {name === "spk" ? (
      <path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="square" />
    ) : null}
    {name === "spkOff" ? <path d="M16 9l5 6M21 9l-5 6" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="square" /> : null}
    {name === "micOff" ? <path d="M4 3l16 18" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="square" /> : null}
    {name === "pad" ? (
      <g fill="currentColor">
        {[4, 10, 16].flatMap((y) => [4, 10, 16].map((x) => <rect key={`${x}-${y}`} x={x} y={y} width="4" height="4" />))}
      </g>
    ) : null}
    {name === "hang" ? (
      <path d="M2.5 13.5c5.2-4.6 13.8-4.6 19 0l-2.3 3.2-4.3-1.3v-2.7a10 10 0 0 0-5.8 0v2.7l-4.3 1.3z" fill="currentColor" />
    ) : null}
  </svg>
);

export function CallControls({ live, secs, maxS, call, micMuted, onMicMuted, onHangUp, keypad, className }: CallControlsProps) {
  const [spkMuted, setSpkMuted] = useState(false);
  const [menu, setMenu] = useState<DeviceKind | null>(null);
  const [opts, setOpts] = useState<DeviceOption[]>([]);
  const [canPickOutput, setCanPickOutput] = useState(true);
  const [busy, setBusy] = useState(false);
  const caret = useRef<Record<DeviceKind, HTMLButtonElement | null>>({ mic: null, speaker: null });
  const items = useRef<(HTMLButtonElement | null)[]>([]);
  const wrap = useRef<HTMLDivElement | null>(null);
  const menuEl = useRef<HTMLDivElement | null>(null);

  const audio = useCallback((): VoiceAudio | null => call()?.audio?.() ?? null, [call]);

  /** Speaker mute: the SDK has no speaker volume, so the far end's audio tracks are disabled (they play silence). */
  const applySpeaker = useCallback((off: boolean) => {
    call()?.remoteStream?.()?.getAudioTracks().forEach((t) => { t.enabled = !off; });
  }, [call]);
  useEffect(() => {
    if (live) applySpeaker(spkMuted);
  }, [live, spkMuted, applySpeaker]);

  /** The browser's own device list: used when the SDK's map is thin or unlabelled (labels need the microphone permission). */
  const browserDevices = async (kind: DeviceKind): Promise<MediaDeviceInfo[]> => {
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      return all.filter((d) => d.kind === (kind === "mic" ? "audioinput" : "audiooutput"));
    } catch {
      return [];
    }
  };

  const read = useCallback(async (kind: DeviceKind) => {
    const a = audio();
    if (!a) return setOpts([]);
    const sdk = [...(kind === "mic" ? a.availableInputDevices : a.availableOutputDevices).values()];
    const thin = sdk.length < 2 || sdk.every((d) => !d.label);
    const list = thin ? await browserDevices(kind) : sdk;
    const chosen = kind === "mic" ? (a.inputDevice?.deviceId ? [a.inputDevice.deviceId] : []) : [...a.speakerDevices.get()].map((d) => d.deviceId);
    if (kind === "speaker") setCanPickOutput(a.isOutputSelectionSupported);
    setOpts(deviceOptions(list.length ? list : sdk, chosen, kind));
  }, [audio]);

  // Device list changes (a headset plugged in) refresh an open menu.
  useEffect(() => {
    const a = live && menu ? audio() : null;
    if (!a || !menu) return;
    const fn = () => void read(menu);
    a.on("deviceChange", fn);
    navigator.mediaDevices?.addEventListener?.("devicechange", fn);
    return () => {
      a.removeListener("deviceChange", fn);
      navigator.mediaDevices?.removeEventListener?.("devicechange", fn);
    };
  }, [live, menu, audio, read]);

  const close = useCallback((focusCaret: boolean) => {
    const k = menu;
    setMenu(null);
    if (focusCaret && k) caret.current[k]?.focus();
  }, [menu]);

  // A click outside closes the menu.
  useEffect(() => {
    if (!menu) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (wrap.current && !wrap.current.contains(t) && !menuEl.current?.contains(t)) setMenu(null);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [menu]);

  // Focus the chosen row when a menu opens.
  useEffect(() => {
    if (!menu) return;
    const i = Math.max(0, opts.findIndex((o) => o.selected));
    items.current[i]?.focus();
  }, [menu, opts]);

  const [place, setPlace] = useState<{ left: number; top?: number; bottom?: number; width: number; maxHeight: number } | null>(null);
  const open = (kind: DeviceKind) => {
    if (menu === kind) return close(true);
    // The menu is fixed to the viewport (the host card may clip overflow): below its button when there is room, else above.
    const r = caret.current[kind]?.closest(".cc-group")?.getBoundingClientRect();
    if (r) {
      const vw = window.innerWidth, vh = window.innerHeight;
      const width = Math.min(22 * 16, vw - 16);
      const left = Math.min(Math.max(8, r.left + r.width / 2 - width / 2), vw - width - 8);
      const below = vh - r.bottom - 16, above = r.top - 16;
      setPlace(below >= 220 || below >= above
        ? { left, top: r.bottom + 8, width, maxHeight: Math.max(280, below) }
        : { left, bottom: vh - r.top + 8, width, maxHeight: Math.max(280, above) });
    }
    setOpts([]); // never show the other menu's devices while this list loads
    void read(kind);
    setMenu(kind);
  };

  const choose = async (o: DeviceOption) => {
    const a = audio();
    const kind = menu;
    if (!a || !kind || busy) return;
    setBusy(true);
    try {
      if (kind === "mic") {
        await a.setInputDevice(o.id);
        call()?.mute(micMuted); // keep the mute state on the new microphone
      } else {
        await a.speakerDevices.set(o.id);
        applySpeaker(spkMuted);
      }
    } catch {
      /* the device went away; the list refreshes on the next open */
    }
    setBusy(false);
    close(true);
  };

  const onMenuKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      // Escape closes the menu only; the call goes on.
      e.preventDefault();
      e.stopPropagation();
      close(true);
      return;
    }
    if (e.key === "Tab") return setMenu(null);
    const at = items.current.findIndex((el) => el === document.activeElement);
    const n = (menu === "speaker" && !canPickOutput) || opts.length === 0 ? 1 : opts.length;
    const next = menuMove(at, e.key, n);
    if (next !== null) {
      e.preventDefault();
      items.current[next]?.focus();
    }
  };

  const menuFor = (kind: DeviceKind) => {
    if (menu !== kind) return null;
    const label = kind === "mic" ? "Choose a microphone" : "Choose a speaker";
    const fixed = kind === "speaker" && !canPickOutput;
    // Rendered on <body>: the host card scrolls and clips, which cut the list off at the card's edge.
    return createPortal(
      <div className={`cc-portal${className ? ` ${className}` : ""}`}>
      <div ref={menuEl} className="cc-menu" role="menu" aria-label={label} onKeyDown={onMenuKey} style={place ? { position: "fixed", left: place.left, top: place.top ?? "auto", bottom: place.bottom ?? "auto", width: place.width, maxHeight: place.maxHeight, overflowY: "auto", transform: "none", zIndex: 1000 } : undefined}>
        <p className="cc-menu-h" aria-hidden>{kind === "mic" ? "Microphone" : "Speaker"}</p>
        {fixed ? (
          <button type="button" role="menuitem" className="cc-item" aria-disabled="true" ref={(el) => { items.current[0] = el; }}>
            {CALLBAR_COPY.noOutputPick}
          </button>
        ) : opts.length === 0 ? (
          <button type="button" role="menuitem" className="cc-item" aria-disabled="true" ref={(el) => { items.current[0] = el; }}>
            {CALLBAR_COPY.noDevices}
          </button>
        ) : (
          opts.map((o, i) => (
            <button
              key={o.id}
              type="button"
              role="menuitemradio"
              aria-checked={o.selected}
              className={`cc-item${o.selected ? " cc-item-on" : ""}`}
              ref={(el) => { items.current[i] = el; }}
              onClick={() => void choose(o)}
            >
              <span className="cc-check" aria-hidden>{o.selected ? "✓" : ""}</span>
              {o.label}
            </button>
          ))
        )}
      </div>
      </div>,
      document.body,
    );
  };

  return (
    <div className={`cc-bar${className ? ` ${className}` : ""}`} role="group" aria-label="Call controls" ref={wrap}>
      <div className="cc-time" aria-live="off">
        <span className={`cc-dot${live ? " cc-dot-on" : ""}`} aria-hidden />
        <span>
          <span className="cc-k">{live ? "Live" : CALLBAR_COPY.connecting}</span>
          <span className="cc-clock" data-testid="call-clock">{callClock(live ? secs : 0, maxS)}</span>
        </span>
      </div>
      <div className="cc-row">
      <div className="cc-group">
        <button
          type="button"
          className={`cc-btn${micMuted ? " cc-off" : ""}`}
          aria-pressed={micMuted}
          aria-label="Mute microphone"
          disabled={!live}
          onClick={() => onMicMuted(!micMuted)}
        >
          <Icon name={micMuted ? "micOff" : "mic"} />
          <span className="cc-l" aria-hidden>{micMuted ? "Mic off" : "Mic"}</span>
        </button>
        <button
          type="button"
          className="cc-caret"
          aria-haspopup="menu"
          aria-expanded={menu === "mic"}
          aria-label="Choose a microphone"
          disabled={!live}
          ref={(el) => { caret.current.mic = el; }}
          onClick={() => open("mic")}
        >
          ▾
        </button>
        {menuFor("mic")}
      </div>
      <div className="cc-group">
        <button
          type="button"
          className={`cc-btn${spkMuted ? " cc-off" : ""}`}
          aria-pressed={spkMuted}
          aria-label="Mute speaker"
          disabled={!live}
          onClick={() => setSpkMuted(!spkMuted)}
        >
          <Icon name={spkMuted ? "spkOff" : "spk"} />
          <span className="cc-l" aria-hidden>{spkMuted ? "Speaker off" : "Speaker"}</span>
        </button>
        <button
          type="button"
          className="cc-caret"
          aria-haspopup="menu"
          aria-expanded={menu === "speaker"}
          aria-label="Choose a speaker"
          disabled={!live}
          ref={(el) => { caret.current.speaker = el; }}
          onClick={() => open("speaker")}
        >
          ▾
        </button>
        {menuFor("speaker")}
      </div>
      {keypad ? (
        <button type="button" className={`cc-btn${keypad.open ? " cc-on" : ""}`} aria-pressed={keypad.open} disabled={!live} onClick={keypad.onToggle}>
          <Icon name="pad" />
          <span className="cc-l">Keypad</span>
        </button>
      ) : null}
      <button type="button" className="cc-btn cc-hang" onClick={onHangUp}>
        <Icon name="hang" />
        <span className="cc-l">Hang up</span>
      </button>
      </div>
    </div>
  );
}
