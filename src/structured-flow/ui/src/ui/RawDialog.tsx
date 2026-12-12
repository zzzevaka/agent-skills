import { Copy, Download, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { StoreApi } from "zustand";
import { convertRaw, detectFormat, readRaw } from "../domain/rawText";
import { serializeFlow, type FileFormat } from "../domain/serialize";
import { copyText } from "../io/clipboard";
import { downloadText } from "../io/download";
import { exportName } from "../io/fileName";
import type { PersistenceState, RawMode } from "../io/persistence";
import { useFlowStore, useFlowStoreApi } from "../store/flowStore";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CodeEditor } from "./CodeEditor";
import { ConfirmDialog } from "./ConfirmDialog";
import { usePersistence } from "./persistenceContext";
import { useBeforeUnload } from "./useShortcuts";

interface Props {
  api: StoreApi<PersistenceState>;
  mode: RawMode;
}

type Message = { kind: "status" | "error"; text: string };

const FORMATS: { value: FileFormat; label: string }[] = [
  { value: "yaml", label: "YAML" },
  { value: "json", label: "JSON" },
];

/**
 * The flow file as text, in YAML or JSON. Edits stay in the window until
 * Apply; Copy and Download export exactly what Save would write. In a sandbox
 * they are the only way to save, so there they also mark the changes as saved.
 */
export function RawDialog({ api, mode }: Props) {
  const store = useFlowStoreApi();
  const fileFormat = useFlowStore((s) => s.format);
  const source = useFlowStore((s) => s.source);
  const storeErrors = useFlowStore((s) => s.errors);
  const draft = useFlowStore((s) => s.draft);
  const dirty = useFlowStore((s) => s.dirty);
  const revision = useFlowStore((s) => s.exportedFlow().revision);
  const exported = useMemo(() => ({ ...draft, revision }), [draft, revision]);

  const sandboxed = usePersistence(api, (s) => s.sandboxed);
  const adapter = usePersistence(api, (s) => s.adapter);
  const exportSaves = sandboxed && adapter === null;

  const content = useRef<HTMLDivElement>(null);
  const [format, setFormat] = useState<FileFormat>(fileFormat);
  /** The text as typed, or null while it is the generated one. */
  const [typed, setTyped] = useState<string | null>(null);
  /** The whole text was replaced: it may be a version another writer saved. */
  const [pasted, setPasted] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);
  /** Name of a file whose download cannot be verified: ask whether it arrived. */
  const [unconfirmed, setUnconfirmed] = useState<string | null>(null);

  const generated = useMemo(
    () => (mode === "paste" ? "" : serializeFlow(exported, format)),
    [mode, exported, format],
  );
  const text = typed ?? generated;
  const edited = typed !== null && typed !== generated;
  const result = useMemo(() => (edited ? readRaw(text, format) : null), [edited, text, format]);
  const problems = result ? result.errors : mode === "paste" ? [] : storeErrors;
  const unparsable = result !== null && !result.parsed;
  const flow = result?.flow ?? null;
  const fileName = exportName(source, exported.name, format);
  const exportBlocked = edited ? "Apply your edits first" : problems.length ? "Fix the problems first" : null;

  const change = (next: string) => {
    const nextFormat = detectFormat(next, format);
    if (nextFormat !== format) setFormat(nextFormat);
    setTyped(next);
    setMessage(null);
    setUnconfirmed(null);
  };

  const switchFormat = (next: FileFormat) => {
    if (next === format) return;
    if (edited) {
      try {
        setTyped(convertRaw(text, format, next));
      } catch {
        return; // the tab is disabled while the text cannot be parsed
      }
    } else {
      setTyped(null);
    }
    setFormat(next);
  };

  const apply = () => {
    if (!flow) return;
    if (mode === "paste") return api.getState().openText(flow, format);
    store.getState().applyRaw(flow, { pasted });
    setTyped(null);
    setPasted(false);
    setMessage(null);
  };

  const close = () => (edited ? setConfirmClose(true) : api.getState().closeRaw());

  const copy = async () => {
    const copied = await copyText(text);
    if (!copied) {
      setMessage({ kind: "error", text: "Could not copy. Select the text and copy it yourself." });
      return;
    }
    setUnconfirmed(null);
    if (exportSaves) api.getState().markExported();
    else store.getState().noteExported();
    const hint = exportSaves ? ". Paste it into your flow file." : "";
    setMessage({ kind: "status", text: `Copied revision ${exported.revision}${hint}` });
  };

  const save = () => {
    downloadText(fileName, text);
    store.getState().noteExported();
    if (!exportSaves) {
      setMessage({ kind: "status", text: `Downloaded ${fileName} (revision ${exported.revision})` });
    } else if (dirty) {
      setMessage(null);
      setUnconfirmed(fileName);
    } else {
      setMessage({ kind: "status", text: `Sent ${fileName} to your downloads. If no file appears, use Copy.` });
    }
  };

  const confirmDownload = () => {
    api.getState().markExported();
    setUnconfirmed(null);
    setMessage({ kind: "status", text: `Saved as revision ${exported.revision}` });
  };

  useBeforeUnload(edited);

  // The page's own shortcuts would act on the flow behind the window. They listen on the document,
  // and a click beside the window leaves the focus outside it, so catch the keys there first.
  const onSave = useRef(() => {});
  onSave.current = () => {
    if (!confirmClose) apply();
  };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      const key = event.key.toLowerCase();
      if (key === "s") {
        event.preventDefault();
        event.stopPropagation();
        onSave.current();
      } else if ((key === "z" || key === "y") && !(event.target as Element).closest?.(".cm-editor")) {
        event.stopPropagation(); // the editor keeps its own undo
      }
    };
    document.addEventListener("keydown", onKey, { capture: true });
    return () => document.removeEventListener("keydown", onKey, { capture: true });
  }, []);

  return (
    <AlertDialog open onOpenChange={(open) => !open && close()}>
      <AlertDialogContent
        ref={content}
        className="max-h-[94svh] max-w-4xl grid-cols-[minmax(0,1fr)] gap-3 overflow-y-auto"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          content.current?.querySelector<HTMLElement>(".cm-content")?.focus();
        }}
      >
        <AlertDialogHeader className="flex-row items-center justify-between gap-2 space-y-0">
          <AlertDialogTitle>RAW</AlertDialogTitle>
          <Button variant="ghost" size="icon" className="size-8" aria-label="Close RAW" title="Close" onClick={close}>
            <X />
          </Button>
        </AlertDialogHeader>
        <AlertDialogDescription className="sr-only">
          {mode === "paste"
            ? "Paste the text of a flow file, then apply it to open the flow."
            : "The text of the flow file. Edit it and apply, or copy it out."}
        </AlertDialogDescription>

        <div className="flex flex-wrap items-center gap-2">
          <Tabs value={format} onValueChange={(value) => switchFormat(value as FileFormat)}>
            <TabsList aria-label="Format">
              {FORMATS.map((f) => (
                <TabsTrigger key={f.value} value={f.value} disabled={unparsable && f.value !== format}>
                  {f.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          {mode === "flow" && (
            <div className="ml-auto flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={exportBlocked !== null}
                title={exportBlocked ?? "Copy the text"}
                onClick={() => void copy()}
              >
                <Copy aria-hidden="true" />
                Copy
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={exportBlocked !== null}
                title={exportBlocked ?? `Download ${fileName}`}
                onClick={save}
              >
                <Download aria-hidden="true" />
                Download
              </Button>
            </div>
          )}
        </div>

        <CodeEditor
          value={text}
          language={format}
          ariaLabel="RAW text"
          onChange={change}
          onReplaceAll={() => setPasted(true)}
          maxHeight="55svh"
        />

        {problems.length > 0 && (
          <div
            role="alert"
            className="max-h-28 overflow-y-auto rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive"
          >
            <ul className="list-disc space-y-0.5 pl-4">
              {problems.map((problem, index) => (
                <li key={index}>{problem}</li>
              ))}
            </ul>
          </div>
        )}
        {unconfirmed !== null && (
          <div
            role="group"
            aria-label={`Did ${unconfirmed} download?`}
            className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-sm"
          >
            <span className="mr-auto">{`Did ${unconfirmed} download? This page cannot tell.`}</span>
            <Button variant="outline" size="sm" onClick={() => void copy()}>
              No, copy instead
            </Button>
            <Button size="sm" onClick={confirmDownload}>
              Yes
            </Button>
          </div>
        )}
        {message && (
          <p
            role={message.kind === "error" ? "alert" : "status"}
            className={message.kind === "error" ? "text-sm text-destructive" : "text-sm text-muted-foreground"}
          >
            {message.text}
          </p>
        )}

        <AlertDialogFooter>
          <Button variant="outline" onClick={close}>
            Close
          </Button>
          <Button disabled={!flow} title="Apply (Ctrl+S)" onClick={apply}>
            Apply
          </Button>
        </AlertDialogFooter>

        {confirmClose && (
          <ConfirmDialog
            title="Close without applying?"
            confirmLabel="Discard edits"
            onCancel={() => setConfirmClose(false)}
            onConfirm={() => api.getState().closeRaw()}
          >
            <p>Your edits in this window will be lost.</p>
          </ConfirmDialog>
        )}
      </AlertDialogContent>
    </AlertDialog>
  );
}
