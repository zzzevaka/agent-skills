import { formatFromName, type FileFormat } from "../domain/serialize";

export const basename = (path: string) => path.split(/[\\/]/).pop() || path;

/** A file name made from the flow name, for a flow that has no file yet. */
export function suggestedName(name: string, format: FileFormat): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `${slug || "flow"}.${format}`;
}

/** The name to give the flow's text in `format`: the open file's name, with the extension of `format`. */
export function exportName(source: string | null, flowName: string, format: FileFormat): string {
  if (!source) return suggestedName(flowName, format);
  const name = basename(source);
  if (formatFromName(name) === format) return name;
  return `${formatFromName(name) ? name.replace(/\.[^.]+$/, "") : name}.${format}`;
}
