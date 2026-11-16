// Pure helpers for the call controls (device menus, timer, menu keys). Tested in scripts/test-game-progress.mjs.

export type DeviceKind = "mic" | "speaker";
export type DeviceOption = { id: string; label: string; selected: boolean };
type DeviceLike = { deviceId: string; label?: string };

export const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.max(0, s) % 60).padStart(2, "0")}`;

/** "0:42 of 5:00": time on the call out of the call limit. */
export const callClock = (secs: number, maxS: number) => `${mmss(Math.min(secs, maxS))} of ${mmss(maxS)}`;

/**
 * Menu rows from the SDK's device maps (device.audio.availableInputDevices / availableOutputDevices).
 * Chrome lists a "default" entry ("Default - Name") and on Windows a "communications" duplicate: the first
 * reads "System default (Name)", the second is dropped. Unlabelled devices get a numbered name.
 * `selected` is the active device ids; with none, the system default is the one in use.
 */
export function deviceOptions(devices: Iterable<DeviceLike>, selected: string[], kind: DeviceKind): DeviceOption[] {
  const noun = kind === "mic" ? "Microphone" : "Speaker";
  const list = [...devices].filter((d) => d.deviceId && d.deviceId !== "communications");
  const active = selected.filter((id) => list.some((d) => d.deviceId === id));
  const pick = active.length ? active : list.some((d) => d.deviceId === "default") ? ["default"] : list.slice(0, 1).map((d) => d.deviceId);
  let n = 0;
  return list.map((d) => {
    const raw = (d.label ?? "").trim();
    const label = d.deviceId === "default"
      ? `System default${raw.replace(/^default\s*-\s*/i, "") ? ` (${raw.replace(/^default\s*-\s*/i, "")})` : ""}`
      : raw || `${noun} ${++n}`;
    return { id: d.deviceId, label, selected: pick.includes(d.deviceId) };
  });
}

/** Arrow keys, Home and End inside an open menu; null for any other key. */
export function menuMove(i: number, key: string, n: number): number | null {
  if (n <= 0) return null;
  if (key === "ArrowDown") return (i + 1) % n;
  if (key === "ArrowUp") return (i - 1 + n) % n;
  if (key === "Home") return 0;
  if (key === "End") return n - 1;
  return null;
}

export const CALLBAR_COPY = {
  noOutputPick: "Your browser uses the system speaker",
  noDevices: "No devices found",
  connecting: "Connecting",
} as const;
