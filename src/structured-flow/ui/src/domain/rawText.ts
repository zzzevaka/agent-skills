/**
 * The flow as text typed or pasted into the RAW window: which format it is in,
 * what is wrong with it, and the same data in the other format.
 */
import { findErrors, parseFlow } from "./flow";
import { parseText, toYaml, type FileFormat } from "./serialize";
import type { Flow } from "./types";

export interface RawResult {
  /** Set only when `errors` is empty. */
  flow: Flow | null;
  errors: string[];
  /** False only when the text is not valid YAML or JSON at all. */
  parsed: boolean;
}

const FENCE_OPEN = /^```[\w-]*$/;

/**
 * Text copied from a chat often comes with a byte order mark or wrapped in a
 * Markdown code fence: read the flow inside.
 */
function unwrap(text: string): string {
  const bare = text.startsWith("﻿") ? text.slice(1) : text;
  const lines = bare.split("\n");
  let first = 0;
  while (first < lines.length && !lines[first].trim()) first++;
  let last = lines.length - 1;
  while (last > first && !lines[last].trim()) last--;
  if (last > first && FENCE_OPEN.test(lines[first].trim()) && lines[last].trim() === "```") {
    return lines.slice(first + 1, last).join("\n") + "\n";
  }
  return bare;
}

const isMapping = (value: unknown) =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A flow is an object, so JSON text starts with `{`; YAML pasted while JSON is chosen is still YAML. */
export function detectFormat(text: string, current: FileFormat): FileFormat {
  const body = unwrap(text);
  if (body.trimStart().startsWith("{")) return "json";
  if (current === "json") {
    try {
      if (isMapping(parseText(body, "yaml"))) return "yaml";
    } catch {
      // Not YAML either: probably JSON being typed.
    }
  }
  return current;
}

/** The first line of a parser message, without the code frame that follows it. */
const firstLine = (message: string) => message.split("\n")[0].replace(/:\s*$/, "");

export function readRaw(text: string, format: FileFormat): RawResult {
  let raw: unknown;
  try {
    raw = parseText(unwrap(text), format);
  } catch (err) {
    return { flow: null, errors: [firstLine((err as Error).message)], parsed: false };
  }
  const errors = findErrors(raw ?? null);
  return { flow: errors.length ? null : parseFlow(raw), errors, parsed: true };
}

/** The same data in the other format; throws when `text` cannot be parsed. */
export function convertRaw(text: string, from: FileFormat, to: FileFormat): string {
  if (from === to) return text;
  const raw = parseText(unwrap(text), from);
  return to === "json" ? JSON.stringify(raw, null, 2) + "\n" : toYaml(raw);
}
