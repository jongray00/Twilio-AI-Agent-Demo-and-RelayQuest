// Keyboard helpers shared by the scene and the React overlays.
/** True when the key event belongs to a focused control (button, field, contenteditable): the game leaves it alone. */
export function isInteractiveTarget(t: EventTarget | null): boolean {
  if (!t || typeof (t as Element).closest !== "function") return false;
  const el = t as HTMLElement;
  if (el.isContentEditable) return true;
  return !!el.closest("button, input, textarea, select, a[href], [contenteditable=''], [contenteditable='true']");
}

const PASS_KEYS = new Set(["Space", "Enter", "NumpadEnter"]);
/** A text field (or editable area) takes every key, including arrows and letters. */
function isTextTarget(t: EventTarget | null): boolean {
  if (!t || typeof (t as Element).closest !== "function") return false;
  if ((t as HTMLElement).isContentEditable) return true;
  return !!(t as Element).closest("input, textarea, select, [contenteditable=''], [contenteditable='true']");
}
/**
 * True when the game must leave this key alone. A focused button or link keeps only Space and Enter (its own
 * activation keys), so the arrows and W A S D still walk after clicking a HUD button.
 */
export function gameKeyBlocked(t: EventTarget | null, code: string): boolean {
  if (isTextTarget(t)) return true;
  return isInteractiveTarget(t) && PASS_KEYS.has(code);
}
