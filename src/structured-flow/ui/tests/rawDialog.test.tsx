import { EditorView } from "@codemirror/view";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { parseFlow } from "../src/domain/flow";
import { setMeta } from "../src/domain/ops";
import { parseText, serializeFlow } from "../src/domain/serialize";
import type { Flow } from "../src/domain/types";
import type { FlowFileAdapter } from "../src/io/adapter";
import * as clipboard from "../src/io/clipboard";
import type { Deps } from "../src/io/deps";
import * as download from "../src/io/download";
import { createPersistence } from "../src/io/persistence";
import { saveFlow } from "../src/io/saveFlow";
import { createFlowStore, FlowStoreProvider } from "../src/store/flowStore";
import { App } from "../src/ui/App";
import { Dialogs } from "../src/ui/Dialogs";
import { PersistenceProvider } from "../src/ui/persistenceContext";
import { navigate } from "../src/ui/route";

const flow = (revision = 10, goal = "the goal"): Flow =>
  parseFlow({ name: "My flow", goal, revision, stages: [{ name: "a", prompt: "p" }] });

interface Disk extends FlowFileAdapter {
  writes: string[];
}

function disk(text: string, name = "flow.yaml"): Disk {
  const adapter: Disk = {
    kind: "handle",
    name,
    writes: [],
    async read() {
      return { text: adapter.writes.at(-1) ?? text, name };
    },
    async write(next) {
      adapter.writes.push(next);
    },
  };
  return adapter;
}

function deps(over: Partial<Deps> = {}): Deps {
  return {
    fsSupported: true,
    connectFile: async () => {
      throw new DOMException("cancelled", "AbortError");
    },
    saveAs: async () => {
      throw new DOMException("cancelled", "AbortError");
    },
    pickFile: async () => null,
    downloadAdapter: () => {
      throw new Error("not expected");
    },
    hasPermission: async () => "granted",
    requestPermission: async () => "granted",
    rememberHandle: async () => {},
    restoreHandle: async () => null,
    saveFlow,
    ...over,
  };
}

function setup(over: Partial<Deps> = {}, options: { adapter?: Disk | null } = {}) {
  const initial = flow();
  const adapter = options.adapter === undefined ? disk(serializeFlow(initial, "yaml")) : options.adapter;
  const store = createFlowStore({ flow: initial, format: "yaml", source: "flow.yaml" });
  const persistence = createPersistence({ store, adapter, notice: null, needsPermission: false, deps: deps(over) });
  render(
    <FlowStoreProvider store={store}>
      <PersistenceProvider api={persistence}>
        <App onSave={() => void persistence.getState().save()} />
        <Dialogs />
      </PersistenceProvider>
    </FlowStoreProvider>,
  );
  return { store, persistence, adapter, user: userEvent.setup() };
}

const dialog = () => screen.getByRole("alertdialog", { name: "RAW" });
const editorView = () => EditorView.findFromDOM(dialog().querySelector(".cm-editor") as HTMLElement)!;
const rawText = () => editorView().state.doc.toString();
const button = (name: string | RegExp) => within(dialog()).getByRole("button", { name });

function typeRaw(text: string) {
  act(() => {
    const view = editorView();
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
  });
}

const openRaw = () => fireEvent.click(screen.getByRole("button", { name: "RAW" }));
const edited = (goal: string, revision = 10) => serializeFlow(flow(revision, goal), "yaml");

beforeEach(() => navigate({ tab: "overview", item: null }, { replace: true }));
afterEach(() => vi.restoreAllMocks());

describe("RAW window", () => {
  it("raw_shows_the_flow_as_yaml", () => {
    setup();
    openRaw();
    expect(within(dialog()).getByRole("textbox", { name: "RAW text" })).toBeInTheDocument();
    expect(rawText()).toBe(serializeFlow(flow(), "yaml"));
    expect(within(dialog()).getByRole("tab", { name: "YAML" })).toHaveAttribute("aria-selected", "true");
  });

  it("raw_shows_unsaved_changes_with_the_next_revision", () => {
    const { store } = setup();
    act(() => store.getState().apply((f) => setMeta(f, { goal: "unsaved" })));
    openRaw();
    expect(rawText()).toBe(edited("unsaved", 11));
  });

  it("json_shows_the_same_flow_and_keeps_the_file_format", async () => {
    const { store, adapter, user, persistence } = setup();
    openRaw();
    await user.click(within(dialog()).getByRole("tab", { name: "JSON" }));
    expect(rawText()).toBe(serializeFlow(flow(), "json"));
    fireEvent.click(button("Close"));
    expect(store.getState().format).toBe("yaml");
    act(() => store.getState().apply((f) => setMeta(f, { goal: "changed" })));
    await act(() => persistence.getState().save());
    expect(adapter!.writes[0].startsWith("{")).toBe(false);
    expect(parseText(adapter!.writes[0], "yaml")).toMatchObject({ goal: "changed", revision: 11 });
  });

  it("apply_changes_the_flow_and_keeps_the_window_open", () => {
    const { store } = setup();
    openRaw();
    typeRaw(edited("from raw"));
    fireEvent.click(button("Apply"));
    expect(store.getState().draft.goal).toBe("from raw");
    expect(dialog()).toBeInTheDocument();
    expect(rawText()).toBe(edited("from raw", 11));
    expect(button("Apply")).toBeDisabled();
    fireEvent.click(button("Close"));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getByRole("button", { name: "Undo" })).toBeInTheDocument();
  });

  it("apply_is_disabled_until_the_text_changes", () => {
    setup();
    openRaw();
    expect(button("Apply")).toBeDisabled();
    typeRaw(edited("x"));
    expect(button("Apply")).toBeEnabled();
    typeRaw(edited("the goal")); // typed back to what it was
    expect(button("Apply")).toBeDisabled();
  });

  it("problems_are_listed_and_block_apply", () => {
    setup();
    openRaw();
    typeRaw("name: x\ngoal: g\nstages:\n  - name: a\n    prompt: p\n    depends_on: [b]\n");
    expect(within(dialog()).getByRole("alert")).toHaveTextContent("stage 'a' depends on 'b'");
    for (const name of ["Apply", "Copy", "Download"]) expect(button(name)).toBeDisabled();
  });

  it("unparsable_text_locks_the_format", () => {
    setup();
    openRaw();
    typeRaw("a: [");
    expect(within(dialog()).getByRole("alert")).toHaveTextContent(/^invalid YAML: /);
    expect(within(dialog()).getByRole("tab", { name: "JSON" })).toBeDisabled();
  });

  it("switching_the_format_converts_typed_text", async () => {
    const { user } = setup();
    openRaw();
    typeRaw(edited("typed"));
    await user.click(within(dialog()).getByRole("tab", { name: "JSON" }));
    expect(JSON.parse(rawText())).toMatchObject({ goal: "typed", revision: 10 });
    expect(button("Apply")).toBeEnabled();
  });

  it("pasted_json_switches_the_format", () => {
    setup();
    openRaw();
    typeRaw(serializeFlow(flow(10, "pasted"), "json"));
    expect(within(dialog()).getByRole("tab", { name: "JSON" })).toHaveAttribute("aria-selected", "true");
    expect(within(dialog()).queryByRole("alert")).toBeNull();
  });

  it("unapplied_edits_block_copy_and_download", () => {
    setup();
    openRaw();
    typeRaw(edited("x"));
    for (const name of ["Copy", "Download"]) {
      expect(button(name)).toBeDisabled();
      expect(button(name)).toHaveAttribute("title", "Apply your edits first");
    }
  });

  it("copy_exports_the_text_and_does_not_mark_it_saved", async () => {
    const copy = vi.spyOn(clipboard, "copyText").mockResolvedValue(true);
    const { store } = setup();
    act(() => store.getState().apply((f) => setMeta(f, { goal: "unsaved" })));
    openRaw();
    fireEvent.click(button("Copy"));
    expect(await within(dialog()).findByRole("status")).toHaveTextContent("Copied revision 11");
    expect(copy).toHaveBeenCalledWith(edited("unsaved", 11));
    fireEvent.click(button("Close"));
    expect(store.getState().dirty).toBe(true);
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
  });

  it("an_export_uses_up_its_revision", async () => {
    vi.spyOn(clipboard, "copyText").mockResolvedValue(true);
    const { store } = setup();
    act(() => store.getState().apply((f) => setMeta(f, { goal: "one" })));
    openRaw();
    fireEvent.click(button("Copy"));
    await within(dialog()).findByRole("status");
    typeRaw(edited("two", 11));
    fireEvent.click(button("Apply"));
    expect(rawText()).toBe(edited("two", 12));
  });

  it("download_uses_the_chosen_format", async () => {
    const spy = vi.spyOn(download, "downloadText").mockImplementation(() => {});
    const { user } = setup();
    openRaw();
    await user.click(within(dialog()).getByRole("tab", { name: "JSON" }));
    fireEvent.click(button("Download"));
    expect(spy).toHaveBeenCalledWith("flow.json", serializeFlow(flow(), "json"));
    expect(within(dialog()).getByRole("status")).toHaveTextContent("Downloaded flow.json (revision 10)");
  });

  it("a_failed_copy_says_so", async () => {
    vi.spyOn(clipboard, "copyText").mockResolvedValue(false);
    setup();
    openRaw();
    fireEvent.click(button("Copy"));
    expect(await within(dialog()).findByRole("alert")).toHaveTextContent(
      "Could not copy. Select the text and copy it yourself.",
    );
  });

  it("closing_with_unapplied_edits_asks_first", async () => {
    const { store, user } = setup();
    openRaw();
    typeRaw(edited("typed"));
    await user.keyboard("{Escape}");
    const confirm = screen.getByRole("alertdialog", { name: "Close without applying?" });
    fireEvent.click(within(confirm).getByRole("button", { name: "Cancel" }));
    expect(rawText()).toBe(edited("typed"));
    fireEvent.click(button("Close RAW"));
    fireEvent.click(
      within(screen.getByRole("alertdialog", { name: "Close without applying?" })).getByRole("button", {
        name: "Discard edits",
      }),
    );
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(store.getState().draft.goal).toBe("the goal");
  });

  it("closing_without_edits_does_not_ask", () => {
    setup();
    openRaw();
    fireEvent.click(button("Close RAW"));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("ctrl_s_applies_instead_of_saving", async () => {
    const { store, adapter } = setup();
    openRaw();
    typeRaw(edited("typed"));
    const content = dialog().querySelector(".cm-content") as HTMLElement;
    fireEvent.keyDown(content, { key: "s", ctrlKey: true });
    expect(store.getState().draft.goal).toBe("typed");
    fireEvent.keyDown(content, { key: "s", metaKey: true });
    await act(async () => {});
    expect(adapter!.writes).toEqual([]);
    expect(dialog()).toBeInTheDocument();
  });

  it("shortcuts_stay_in_the_window_when_the_focus_has_left_it", async () => {
    const { store, adapter } = setup();
    act(() => store.getState().apply((f) => setMeta(f, { goal: "unsaved" })));
    openRaw();
    act(() => (document.activeElement as HTMLElement).blur()); // as after a click beside the window
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect(store.getState().draft.goal).toBe("unsaved");
    typeRaw(edited("typed", 11));
    fireEvent.keyDown(document.body, { key: "s", ctrlKey: true });
    await act(async () => {});
    expect(store.getState().draft.goal).toBe("typed");
    expect(adapter!.writes).toEqual([]);
  });

  it("ctrl_s_does_not_answer_the_closing_question", async () => {
    const { store, user } = setup();
    openRaw();
    typeRaw(edited("typed"));
    await user.keyboard("{Escape}");
    fireEvent.keyDown(screen.getByRole("button", { name: "Discard edits" }), { key: "s", ctrlKey: true });
    expect(store.getState().draft.goal).toBe("the goal");
  });

  it("the_page_shortcuts_work_again_after_closing", async () => {
    const { store, adapter } = setup();
    act(() => store.getState().apply((f) => setMeta(f, { goal: "unsaved" })));
    openRaw();
    fireEvent.click(button("Close"));
    fireEvent.keyDown(document.body, { key: "s", ctrlKey: true });
    await waitFor(() => expect(adapter!.writes).toHaveLength(1));
  });

  it("leaving_the_page_with_unapplied_edits_asks_first", () => {
    setup();
    openRaw();
    const leave = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(leave()).toBe(false);
    typeRaw(edited("typed"));
    expect(leave()).toBe(true);
  });

  it("text_pasted_over_everything_counts_as_another_version", () => {
    const { store } = setup();
    act(() => store.getState().apply((f) => setMeta(f, { goal: "mine" })));
    openRaw(); // shows revision 11
    typeRaw(edited("from the agent", 11));
    fireEvent.click(button("Apply"));
    expect(rawText()).toBe(edited("from the agent", 12));
  });

  it("editing_the_shown_text_keeps_its_revision", () => {
    const { store } = setup();
    act(() => store.getState().apply((f) => setMeta(f, { goal: "mine" })));
    openRaw();
    const at = rawText().indexOf("mine");
    act(() => editorView().dispatch({ changes: { from: at, to: at + 4, insert: "fixed" } }));
    fireEvent.click(button("Apply"));
    expect(rawText()).toBe(edited("fixed", 11));
  });

  it("undo_shortcut_inside_the_window_does_not_undo_the_flow", () => {
    const { store } = setup();
    act(() => store.getState().apply((f) => setMeta(f, { goal: "one" })));
    openRaw();
    fireEvent.keyDown(button("Apply"), { key: "z", ctrlKey: true });
    expect(store.getState().draft.goal).toBe("one");
  });

  it("problems_of_the_flow_itself_are_shown", () => {
    const { store } = setup();
    act(() => {
      store.getState().apply((f) => ({ ...f, schemas: { s: { type: "string" } } }));
      store.getState().editSchemaText("s", "type: [");
    });
    openRaw();
    expect(within(dialog()).getByRole("alert")).toHaveTextContent("schemas.s:");
    expect(button("Copy")).toBeDisabled();
  });

  it("the_editor_has_the_focus_when_the_window_opens", async () => {
    setup();
    openRaw();
    await waitFor(() => expect(document.activeElement).toBe(dialog().querySelector(".cm-content")));
  });
});

describe("RAW window in a sandbox", () => {
  const sandbox = () => setup({ sandboxed: true, fsSupported: false }, { adapter: null });
  const editGoal = (store: ReturnType<typeof setup>["store"], goal: string) =>
    act(() => store.getState().apply((f) => setMeta(f, { goal })));
  const question = () => within(dialog()).queryByRole("group", { name: "Did flow.yaml download?" });

  it("copy_in_a_sandbox_counts_as_saved", async () => {
    vi.spyOn(clipboard, "copyText").mockResolvedValue(true);
    const { store } = sandbox();
    editGoal(store, "edited");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByRole("alertdialog", { name: "RAW" });
    expect(rawText()).toBe(edited("edited", 11));
    fireEvent.click(button("Copy"));
    expect(await within(dialog()).findByRole("status")).toHaveTextContent(
      "Copied revision 11. Paste it into your flow file.",
    );
    fireEvent.click(button("Close"));
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.getByText("rev 11 · flow.yaml")).toBeInTheDocument();
  });

  it("a_failed_copy_keeps_the_changes_unsaved", async () => {
    vi.spyOn(clipboard, "copyText").mockResolvedValue(false);
    const { store } = sandbox();
    editGoal(store, "edited");
    openRaw();
    fireEvent.click(button("Copy"));
    expect(await within(dialog()).findByRole("alert")).toHaveTextContent("Could not copy.");
    expect(store.getState().dirty).toBe(true);
  });

  it("download_in_a_sandbox_asks_whether_it_worked", () => {
    const spy = vi.spyOn(download, "downloadText").mockImplementation(() => {});
    const { store } = sandbox();
    editGoal(store, "edited");
    openRaw();
    fireEvent.click(button("Download"));
    expect(spy).toHaveBeenCalledWith("flow.yaml", edited("edited", 11));
    expect(within(question()!).getByRole("button", { name: "Yes" })).toBeInTheDocument();
    expect(within(question()!).getByRole("button", { name: "No, copy instead" })).toBeInTheDocument();
    expect(store.getState().dirty).toBe(true);
  });

  it("yes_marks_the_changes_as_saved", () => {
    vi.spyOn(download, "downloadText").mockImplementation(() => {});
    const { store } = sandbox();
    editGoal(store, "edited");
    openRaw();
    fireEvent.click(button("Download"));
    fireEvent.click(within(question()!).getByRole("button", { name: "Yes" }));
    expect(question()).toBeNull();
    expect(store.getState().dirty).toBe(false);
    expect(store.getState().baseline).toMatchObject({ goal: "edited", revision: 11 });
  });

  it("no_copies_instead_and_then_marks_them_as_saved", async () => {
    vi.spyOn(download, "downloadText").mockImplementation(() => {});
    const copy = vi.spyOn(clipboard, "copyText").mockResolvedValue(true);
    const { store } = sandbox();
    editGoal(store, "edited");
    openRaw();
    fireEvent.click(button("Download"));
    fireEvent.click(within(question()!).getByRole("button", { name: "No, copy instead" }));
    await within(dialog()).findByRole("status");
    expect(copy).toHaveBeenCalledWith(edited("edited", 11));
    expect(question()).toBeNull();
    expect(store.getState().dirty).toBe(false);
  });

  it("closing_without_an_answer_keeps_the_changes_and_uses_up_the_revision", () => {
    vi.spyOn(download, "downloadText").mockImplementation(() => {});
    const { store } = sandbox();
    editGoal(store, "edited");
    openRaw();
    fireEvent.click(button("Download"));
    expect(question()).not.toBeNull();
    fireEvent.click(button("Close"));
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
    editGoal(store, "again");
    openRaw();
    expect(rawText()).toBe(edited("again", 12));
  });

  it("typing_withdraws_the_question", () => {
    vi.spyOn(download, "downloadText").mockImplementation(() => {});
    const { store } = sandbox();
    editGoal(store, "edited");
    openRaw();
    fireEvent.click(button("Download"));
    expect(question()).not.toBeNull();
    typeRaw(edited("typed", 11));
    expect(question()).toBeNull();
  });

  it("download_without_changes_asks_nothing", () => {
    vi.spyOn(download, "downloadText").mockImplementation(() => {});
    sandbox();
    openRaw();
    fireEvent.click(button("Download"));
    expect(question()).toBeNull();
    expect(within(dialog()).getByRole("status")).toHaveTextContent(
      "Sent flow.yaml to your downloads. If no file appears, use Copy.",
    );
  });
});
