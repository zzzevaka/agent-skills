import { isSandboxed } from "../src/io/sandbox";

type Win = Parameters<typeof isSandboxed>[0];

function win(over: { origin?: string; protocol?: string; top?: "self" | "readable" | "blocked" } = {}): Win {
  const self = {
    origin: over.origin ?? "https://example.test",
    location: { protocol: over.protocol ?? "https:" },
  } as unknown as { top: unknown };
  if ((over.top ?? "self") === "self") self.top = self;
  else if (over.top === "readable") self.top = { location: { href: "https://example.test/" } };
  else
    self.top = {
      get location(): Location {
        throw new DOMException("Blocked a frame from accessing a cross-origin frame.", "SecurityError");
      },
    };
  return self as unknown as Win;
}

describe("isSandboxed", () => {
  it("a_normal_page_is_not_sandboxed", () => {
    expect(isSandboxed(win())).toBe(false);
    expect(isSandboxed()).toBe(false); // the test page itself
  });

  it("a_local_file_is_not_sandboxed", () => {
    expect(isSandboxed(win({ origin: "null", protocol: "file:" }))).toBe(false);
  });

  it("a_frame_of_the_same_origin_is_not_sandboxed", () => {
    expect(isSandboxed(win({ top: "readable" }))).toBe(false);
  });

  it("a_frame_that_cannot_see_the_top_page_is_sandboxed", () => {
    expect(isSandboxed(win({ top: "blocked" }))).toBe(true);
    expect(isSandboxed(win({ origin: "null", protocol: "file:", top: "blocked" }))).toBe(true);
  });

  it("an_opaque_web_page_is_sandboxed", () => {
    expect(isSandboxed(win({ origin: "null" }))).toBe(true);
  });
});
