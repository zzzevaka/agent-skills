/**
 * Copy text to the clipboard. A sandboxed or cross-origin frame is not allowed
 * the Clipboard API, but the older copy command still works there.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Blocked by a permissions policy: try the copy command.
  }
  return copyWithCommand(text);
}

/**
 * Fill the `copy` event that `execCommand("copy")` fires, rather than select a
 * helper element: a dialog's focus trap would take the focus back first.
 */
function copyWithCommand(text: string): boolean {
  if (typeof document.execCommand !== "function") return false;
  let filled = false;
  const onCopy = (event: ClipboardEvent) => {
    event.clipboardData?.setData("text/plain", text);
    event.preventDefault();
    filled = event.clipboardData !== null;
  };
  document.addEventListener("copy", onCopy, { capture: true, once: true });
  try {
    return document.execCommand("copy") && filled;
  } catch {
    return false;
  } finally {
    document.removeEventListener("copy", onCopy, { capture: true });
  }
}
