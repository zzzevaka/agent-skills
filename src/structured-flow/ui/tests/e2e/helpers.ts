import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/** The built viewer, as it is shipped. */
export const VIEWER = resolve(process.cwd(), "../../../skills/structured-flow/assets/flow-ui.html");
const SCRIPTS = resolve(process.cwd(), "../../../skills/structured-flow/scripts");

/** What the Python `validate.py` says about the flow file at `path`. */
export const validate = (path: string) =>
  execFileSync("python3", [join(SCRIPTS, "validate.py"), "-p", path], { encoding: "utf-8" }).trim();

export function workspace(): string {
  return mkdtempSync(join(tmpdir(), "structured-flow-e2e-"));
}
