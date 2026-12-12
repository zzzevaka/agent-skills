/**
 * Whether this page runs where the browser refuses file pickers: inside a
 * frame of another origin, or with an opaque origin of its own (a sandboxed
 * frame, a `Content-Security-Policy: sandbox` page). The pickers still exist
 * there; only calling them fails.
 */
export function isSandboxed(win: Pick<Window, "top" | "origin" | "location"> = window): boolean {
  // A local file opened directly has an opaque origin too, but may use pickers.
  if (win.origin === "null" && win.location.protocol !== "file:") return true;
  if (win.top === (win as unknown)) return false;
  try {
    void win.top!.location.href;
    return false;
  } catch {
    return true;
  }
}
