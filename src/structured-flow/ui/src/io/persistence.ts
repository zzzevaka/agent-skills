import { createStore, type StoreApi } from "zustand/vanilla";
import { invariantErrors } from "../domain/flow";
import { formatFromName, serializeFlow, type FileFormat } from "../domain/serialize";
import type { Flow } from "../domain/types";
import type { FlowState } from "../store/flowStore";
import type { FlowFileAdapter } from "./adapter";
import { LAST_FILE_KEY, blankInit, type Notice } from "./bootstrap";
import type { Deps } from "./deps";
import { basename, suggestedName } from "./fileName";

export type { Deps };
import { flowFromText, readFlowFrom } from "./readFlow";

export type ConflictChoice = "overwrite" | "reload" | "copy" | "cancel";

export interface Confirmation {
  title: string;
  body: string;
  confirmLabel: string;
  onConfirm(): Promise<void>;
}

export type RawMode = "flow" | "paste";

export interface PersistenceState {
  adapter: FlowFileAdapter | null;
  fsSupported: boolean;
  /** Files are out of reach: Open reads a picked file, Save shows the text to copy or download. */
  sandboxed: boolean;
  /** A flow is open or was created; otherwise the start screen shows. */
  started: boolean;
  notice: Notice | null;
  /** The file on disk is at another revision than this page was based on. */
  conflict: { diskRevision: number } | null;
  confirm: Confirmation | null;
  needsPermission: boolean;
  busy: boolean;
  /** The RAW window: closed, showing the flow, or empty for pasting a new flow. */
  raw: "closed" | RawMode;
  save(): Promise<void>;
  saveAs(): Promise<void>;
  newFlow(): Promise<void>;
  reload(): Promise<void>;
  openFile(): Promise<void>;
  resolveConflict(choice: ConflictChoice): Promise<void>;
  cancelConfirm(): void;
  dismissNotice(): void;
  openRaw(mode: RawMode): void;
  closeRaw(): void;
  /** Open a flow pasted as text: a clean start, not tied to any file. */
  openText(flow: Flow, format: FileFormat): void;
  /** In a sandbox, the exported text is the saved file: its flow becomes the new baseline. */
  markExported(): void;
}

export interface PersistenceInit {
  store: StoreApi<FlowState>;
  adapter: FlowFileAdapter | null;
  notice: Notice | null;
  needsPermission: boolean;
  started?: boolean;
  deps: Deps;
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));
const isNamed = (err: unknown, name: string) =>
  typeof err === "object" && err !== null && (err as { name?: unknown }).name === name;
const isAbort = (err: unknown) => isNamed(err, "AbortError");
/** A picker the browser will not show in this page at all. */
const isRefused = (err: unknown) => isNamed(err, "SecurityError");


/** The revision that replaces a file changed by another writer: above both its own and the page's. */
export const overwriteRevision = (diskRevision: number, nextRevision: number) =>
  Math.max(diskRevision + 1, nextRevision);

export function createPersistence(init: PersistenceInit): StoreApi<PersistenceState> {
  const { store, deps } = init;

  return createStore<PersistenceState>()((set, get) => {
    const info = (text: string) => set({ notice: { kind: "info", text } });
    const fail = (text: string) => set({ notice: { kind: "error", text } });

    const isOpen = (name: string) => {
      const { source } = store.getState();
      return source !== null && basename(source) === name;
    };

    const enterSandbox = () => set({ sandboxed: true, fsSupported: false });

    const rememberFile = (adapter: FlowFileAdapter) => deps.rememberHandle(LAST_FILE_KEY, adapter);

    const adopt = (adapter: FlowFileAdapter | null, source: string, format: FileFormat) => {
      set({ adapter });
      store.getState().setFile({ source, format });
    };

    /** Load `adapter`'s file into the page (asking for permission if needed). */
    const loadFrom = async (adapter: FlowFileAdapter) => {
      if ((await deps.hasPermission(adapter, "read")) !== "granted") {
        if ((await deps.requestPermission(adapter, "read")) !== "granted") {
          throw new Error(`Permission to read ${adapter.name} was not granted`);
        }
      }
      const { flow, format } = await readFlowFrom(adapter, store.getState().format);
      store.getState().replaceFromDisk(flow, { sameFile: true });
      store.getState().setFile({ source: store.getState().source ?? adapter.name, format });
      set({ needsPermission: false, started: true });
      return flow;
    };

    const guarded = async (work: () => Promise<void>) => {
      if (get().busy) return;
      set({ busy: true });
      try {
        await work();
      } catch (err) {
        if (!isAbort(err)) fail(message(err));
      } finally {
        set({ busy: false });
      }
    };

    /** Run `work`, after confirming when that would throw away unsaved edits. */
    const discardingEdits = async (title: string, work: () => Promise<void>) => {
      if (!store.getState().dirty) return guarded(work);
      set({
        confirm: {
          title,
          body: "Your unsaved changes will be lost.",
          confirmLabel: "Discard changes",
          onConfirm: async () => {
            set({ confirm: null });
            await guarded(work);
          },
        },
      });
    };

    const writeCopy = async () => {
      const { draft, format } = store.getState();
      const savedFrom = draft;
      const candidate: Flow = { ...draft, revision: store.getState().nextRevision() };
      const errors = invariantErrors(candidate);
      if (errors.length) return fail(errors.join("; "));
      let adapter: FlowFileAdapter;
      try {
        adapter = await deps.saveAs(suggestedName(candidate.name, format), serializeFlow(candidate, format));
      } catch (err) {
        if (!isRefused(err)) throw err;
        enterSandbox();
        return get().openRaw("flow");
      }
      const savedFormat = formatFromName(adapter.name) ?? format;
      store.getState().markSaved(candidate, savedFrom);
      adopt(adapter, adapter.name, savedFormat);
      await rememberFile(adapter);
      info(`Saved ${adapter.name} (revision ${candidate.revision})`);
    };

    /** Writing needs a permission the browser may ask for again after a reload. */
    const ensureWritable = async (adapter: FlowFileAdapter) => {
      if (adapter.kind !== "handle") return;
      if ((await deps.hasPermission(adapter, "readwrite")) === "granted") return;
      if ((await deps.requestPermission(adapter, "readwrite")) !== "granted") {
        throw new Error(`Permission to write ${adapter.name} was not granted`);
      }
    };

    const afterSave = (adapter: FlowFileAdapter, saved: Flow, savedFrom: Flow) => {
      store.getState().markSaved(saved, savedFrom);
      info(
        adapter.kind === "download"
          ? `Downloaded ${adapter.name} (revision ${saved.revision}). Put it in place of the original file.`
          : `Saved ${adapter.name} (revision ${saved.revision})`,
      );
    };

    const doSave = async () => {
      const state = store.getState();
      if (!state.dirty || state.errors.length) return;
      let adapter = get().adapter;

      if (!adapter) {
        if (get().sandboxed) return get().openRaw("flow");
        if (!get().fsSupported) {
          adapter = deps.downloadAdapter(
            state.source ? basename(state.source) : suggestedName(state.draft.name, state.format),
          );
        } else {
          return writeCopy();
        }
      }

      await ensureWritable(adapter);
      const savedFrom = state.draft;
      const result = await deps.saveFlow({
        adapter,
        draft: savedFrom,
        baselineRevision: state.baseline.revision,
        revision: state.nextRevision(),
        format: state.format,
      });
      if (result.ok) return afterSave(adapter, result.saved, savedFrom);
      if (result.reason === "conflict") return set({ conflict: { diskRevision: result.diskRevision } });
      fail(result.reason === "invalid" ? result.errors.join("; ") : result.message);
    };

    return {
      adapter: init.adapter,
      fsSupported: deps.fsSupported,
      sandboxed: deps.sandboxed ?? false,
      started: init.started ?? false,
      notice: init.notice,
      conflict: null,
      confirm: null,
      needsPermission: init.needsPermission,
      busy: false,
      raw: "closed",

      save: () => guarded(doSave),
      saveAs: () => guarded(writeCopy),

      reload: async () => {
        const adapter = get().adapter;
        if (!adapter || adapter.kind !== "handle") return;
        await discardingEdits("Reload from file?", async () => {
          const flow = await loadFrom(adapter);
          info(`Reloaded ${adapter.name} (revision ${flow.revision})`);
        });
      },

      openFile: async () => {
        await discardingEdits("Open another file?", async () => {
          let adapter: FlowFileAdapter | null = null;
          if (get().fsSupported) {
            try {
              adapter = await deps.connectFile();
            } catch (err) {
              if (!isRefused(err)) throw err;
              enterSandbox();
            }
          }
          if (adapter) {
            const { flow, format } = await readFlowFrom(adapter, store.getState().format);
            store.getState().replaceFromDisk(flow, { sameFile: isOpen(adapter.name) });
            adopt(adapter, adapter.name, format);
            set({ started: true });
            await rememberFile(adapter);
            info(`Opened ${adapter.name} (revision ${flow.revision})`);
            return;
          }
          const file = await deps.pickFile();
          if (!file) return;
          const { flow, format } = flowFromText(file.text, file.name, store.getState().format);
          store.getState().replaceFromDisk(flow, { sameFile: isOpen(file.name) });
          adopt(null, file.name, format);
          set({ started: true });
          info(
            get().sandboxed
              ? `Opened ${file.name}. This page cannot write files here: Save shows the text to copy or download.`
              : `Opened ${file.name}. This browser cannot save in place: Save downloads a copy.`,
          );
        });
      },

      newFlow: async () => {
        await discardingEdits("Start a new flow?", async () => {
          const blank = blankInit();
          store.getState().replaceFromDisk(blank.flow);
          store.getState().setFile({ source: blank.source, format: blank.format });
          set({ adapter: null, notice: null, needsPermission: false, started: true });
        });
      },

      resolveConflict: async (choice) => {
        const conflict = get().conflict;
        if (!conflict) return;
        set({ conflict: null });
        if (choice === "cancel") return;
        const adapter = get().adapter;
        if (choice === "copy") return guarded(writeCopy);
        if (!adapter) return;
        if (choice === "reload") {
          return guarded(async () => {
            const flow = await loadFrom(adapter);
            info(`Reloaded ${adapter.name} (revision ${flow.revision})`);
          });
        }
        await guarded(async () => {
          await ensureWritable(adapter);
          const state = store.getState();
          const savedFrom = state.draft;
          const result = await deps.saveFlow({
            adapter,
            draft: savedFrom,
            baselineRevision: state.baseline.revision,
            revision: overwriteRevision(conflict.diskRevision, state.nextRevision()),
            format: state.format,
            skipCheck: true,
          });
          if (result.ok) afterSave(adapter, result.saved, savedFrom);
          else fail(result.reason === "invalid" ? result.errors.join("; ") : (result as { message: string }).message);
        });
      },

      cancelConfirm: () => set({ confirm: null }),
      dismissNotice: () => set({ notice: null }),
      // An info notice would cover the window's buttons; an error stays until it is dismissed.
      openRaw: (mode) => set((s) => ({ raw: mode, notice: s.notice?.kind === "error" ? s.notice : null })),
      closeRaw: () => set({ raw: "closed" }),

      openText: (flow, format) => {
        store.getState().replaceFromDisk(flow);
        store.getState().setFile({ source: null, format });
        set({ adapter: null, notice: null, needsPermission: false, raw: "closed", started: true });
      },

      markExported: () => {
        if (store.getState().dirty) store.getState().markSaved(store.getState().exportedFlow());
      },
    };
  });
}
