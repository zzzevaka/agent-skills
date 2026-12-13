import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { json } from "@codemirror/lang-json";
import { yaml } from "@codemirror/lang-yaml";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { Annotation, Compartment, EditorState, type Extension } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { useEffect, useRef, useState } from "react";

export interface CodeEditorProps {
  value: string;
  language: "yaml" | "json" | "text";
  ariaLabel: string;
  onChange(value: string): void;
  /** Called before `onChange` when one edit replaced the whole text, as pasting over it does. */
  onReplaceAll?(): void;
  onBlur?(): void;
  /** Height the editor grows to before it scrolls. */
  maxHeight?: string;
}

/** Marks changes that came from the `value` prop, so they are not reported back. */
const External = Annotation.define<boolean>();

const highlight = HighlightStyle.define([
  { tag: tags.propertyName, color: "hsl(var(--hl-key))" },
  { tag: [tags.string, tags.special(tags.string)], color: "hsl(var(--hl-string))" },
  { tag: [tags.number, tags.bool, tags.null], color: "hsl(var(--hl-number))" },
  { tag: tags.comment, color: "hsl(var(--muted-foreground))", fontStyle: "italic" },
  { tag: [tags.keyword, tags.atom], color: "hsl(var(--hl-number))" },
]);

const theme = EditorView.theme({
  "&": {
    backgroundColor: "hsl(var(--muted))",
    color: "hsl(var(--foreground))",
    borderRadius: "calc(var(--radius) - 2px)",
    fontSize: "13px",
  },
  "&.cm-focused": { outline: "1px solid hsl(var(--ring))" },
  ".cm-content": {
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
    padding: "10px 4px",
    caretColor: "hsl(var(--foreground))",
  },
  ".cm-cursor": { borderLeftColor: "hsl(var(--foreground))" },
  ".cm-scroller": { overflow: "auto" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground": {
    backgroundColor: "hsl(var(--primary) / 0.3)",
  },
});

function languageExtension(language: CodeEditorProps["language"]): Extension {
  if (language === "yaml") return yaml();
  if (language === "json") return json();
  return [];
}

export function CodeEditor({
  value,
  language,
  ariaLabel,
  onChange,
  onReplaceAll,
  onBlur,
  maxHeight = "420px",
}: CodeEditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const latest = useRef({ value, language, onChange, onReplaceAll, onBlur });
  latest.current = { value, language, onChange, onReplaceAll, onBlur };
  const [languageSlot] = useState(() => new Compartment());

  useEffect(() => {
    const editor = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: latest.current.value,
        extensions: [
          history(),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          EditorView.lineWrapping,
          languageSlot.of(languageExtension(latest.current.language)),
          syntaxHighlighting(highlight),
          theme,
          EditorView.theme({ ".cm-scroller": { maxHeight } }),
          EditorView.contentAttributes.of({ "aria-label": ariaLabel }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged && !update.transactions.some((t) => t.annotation(External))) {
              const length = update.startState.doc.length;
              let replaced = false;
              update.changes.iterChangedRanges((from, to) => {
                replaced ||= from === 0 && to === length;
              });
              if (replaced) latest.current.onReplaceAll?.();
              latest.current.onChange(update.state.doc.toString());
            }
          }),
          EditorView.domEventHandlers({
            blur: () => {
              latest.current.onBlur?.();
            },
          }),
        ],
      }),
    });
    view.current = editor;
    return () => {
      editor.destroy();
      view.current = null;
    };
  }, [languageSlot, ariaLabel, maxHeight]);

  // Swapped in place: a new editor would lose the focus, the typed keys and the undo history.
  useEffect(() => {
    view.current?.dispatch({ effects: languageSlot.reconfigure(languageExtension(language)) });
  }, [languageSlot, language]);

  useEffect(() => {
    const editor = view.current;
    if (editor && editor.state.doc.toString() !== value) {
      editor.dispatch({
        changes: { from: 0, to: editor.state.doc.length, insert: value },
        annotations: External.of(true),
      });
    }
  }, [value]);

  return <div className="code-editor" ref={host} />;
}
