import { copyText } from "../src/io/clipboard";

type Exec = (command: string) => boolean;
const doc = document as unknown as { execCommand?: Exec };

function stubClipboard(writeText: ((text: string) => Promise<void>) | undefined) {
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: writeText ? { writeText } : undefined,
  });
}

/** `execCommand("copy")` as a browser runs it: a `copy` event the page can fill. */
function stubExecCommand(result = true) {
  const data: Record<string, string> = {};
  doc.execCommand = vi.fn((command: string) => {
    if (command !== "copy") return false;
    const event = new Event("copy", { bubbles: true, cancelable: true }) as Event & {
      clipboardData: { setData(type: string, value: string): void };
    };
    event.clipboardData = { setData: (type, value) => (data[type] = value) };
    document.dispatchEvent(event);
    return result;
  });
  return data;
}

afterEach(() => {
  delete doc.execCommand;
  stubClipboard(undefined);
});

describe("copyText", () => {
  it("uses_the_clipboard_api_when_it_is_allowed", async () => {
    const writeText = vi.fn(async () => {});
    stubClipboard(writeText);
    await expect(copyText("name: x")).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith("name: x");
  });

  it("falls_back_to_the_copy_command_when_the_api_is_blocked", async () => {
    stubClipboard(async () => {
      throw new DOMException("blocked", "NotAllowedError");
    });
    const data = stubExecCommand();
    await expect(copyText("name: x")).resolves.toBe(true);
    expect(data["text/plain"]).toBe("name: x");
  });

  it("falls_back_when_there_is_no_clipboard_api", async () => {
    const data = stubExecCommand();
    await expect(copyText("a")).resolves.toBe(true);
    expect(data["text/plain"]).toBe("a");
  });

  it("does_not_move_the_focus", async () => {
    const input = document.createElement("input");
    document.body.append(input);
    input.focus();
    stubExecCommand();
    await copyText("a");
    expect(document.activeElement).toBe(input);
    input.remove();
  });

  it("reports_failure_when_nothing_can_copy", async () => {
    await expect(copyText("a")).resolves.toBe(false);
    stubExecCommand(false);
    await expect(copyText("a")).resolves.toBe(false);
  });

  it("a_copy_command_that_does_not_fire_the_event_is_a_failure", async () => {
    doc.execCommand = vi.fn(() => true);
    await expect(copyText("a")).resolves.toBe(false);
  });
});
