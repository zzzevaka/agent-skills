import { expect, test, type FrameLocator, type Page } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { VIEWER, validate, workspace } from "./helpers";

const FLOW = `name: demo
goal: Demo goal
stages:
  - name: first
    prompt: Do the first thing
  - name: second
    prompt: Do the second thing
    depends_on: [first]
`;

/**
 * The viewer the way another app previews it: in a sandboxed frame. It is
 * served from localhost, a secure context, so the file pickers exist and
 * refuse, as they do in real use.
 */
async function openSandbox(page: Page, sandbox: string): Promise<FrameLocator> {
  const viewer = readFileSync(VIEWER, "utf-8");
  await page.route("http://localhost/**", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: new URL(route.request().url()).pathname === "/flow-ui.html"
        ? viewer
        : `<!doctype html><title>host</title>
           <iframe sandbox="${sandbox}" src="/flow-ui.html" style="width:1200px;height:700px;border:0"></iframe>
           <textarea id="outside" aria-label="Outside"></textarea>`,
    }),
  );
  await page.goto("http://localhost/");
  return page.frameLocator("iframe");
}

/** What another app would get from the clipboard. */
async function clipboardText(page: Page): Promise<string> {
  const outside = page.getByRole("textbox", { name: "Outside" });
  await outside.fill("");
  await outside.click();
  await page.keyboard.press("ControlOrMeta+V");
  return outside.inputValue();
}

async function putOnClipboard(page: Page, text: string) {
  const outside = page.getByRole("textbox", { name: "Outside" });
  await outside.fill(text);
  await outside.selectText();
  await page.keyboard.press("ControlOrMeta+C");
  await outside.fill("");
}

async function openFile(page: Page, frame: FrameLocator, folder: string) {
  const path = join(folder, "flow.yaml");
  writeFileSync(path, FLOW);
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    frame.getByRole("button", { name: "Open file" }).click(),
  ]);
  await chooser.setFiles(path);
  await expect(frame.getByTestId("content")).toBeVisible();
}

async function rename(page: Page, frame: FrameLocator, name: string) {
  await frame.getByRole("button", { name: "Edit flow name" }).click();
  await frame.getByRole("textbox", { name: "Flow name" }).fill(name);
  await page.keyboard.press("Enter");
}

const raw = (frame: FrameLocator) => frame.getByRole("alertdialog", { name: "RAW" });
const saveButton = (frame: FrameLocator) => frame.getByRole("button", { name: "Save", exact: true });

test("open a file, edit it and copy it out", async ({ page }) => {
  const folder = workspace();
  const frame = await openSandbox(page, "allow-scripts");
  await expect(frame.getByText(/cannot write files here/)).toBeVisible();
  await openFile(page, frame, folder);
  await rename(page, frame, "from-sandbox");

  await saveButton(frame).click();
  await raw(frame).getByRole("button", { name: "Copy" }).click();
  await expect(raw(frame).getByRole("status")).toHaveText("Copied revision 1. Paste it into your flow file.");

  const copied = join(folder, "copied.yaml");
  writeFileSync(copied, await clipboardText(page));
  expect(validate(copied)).toContain("Flow file is valid");
  expect(readFileSync(copied, "utf-8")).toMatch(/^name: from-sandbox\n[\s\S]*\nrevision: 1\n$/);

  await raw(frame).getByRole("button", { name: "Close", exact: true }).click();
  await expect(saveButton(frame)).toHaveCount(0);
});

test("paste text and copy it as JSON", async ({ page }) => {
  const frame = await openSandbox(page, "allow-scripts");
  await putOnClipboard(page, FLOW);
  await frame.getByRole("button", { name: "Paste text" }).click();
  await expect(raw(frame).getByRole("textbox", { name: "RAW text" })).toBeFocused();
  await page.keyboard.press("ControlOrMeta+V"); // without clicking into the editor first
  await raw(frame).getByRole("button", { name: "Apply" }).click();
  await expect(frame.getByRole("heading", { level: 1 })).toHaveText("demo");
  await expect(saveButton(frame)).toHaveCount(0);

  await frame.getByRole("button", { name: "RAW", exact: true }).click();
  await raw(frame).getByRole("tab", { name: "JSON" }).click();
  await raw(frame).getByRole("button", { name: "Copy" }).click();
  await expect(raw(frame).getByRole("status")).toContainText("Copied revision 0");
  const copied = join(workspace(), "copied.json");
  writeFileSync(copied, await clipboardText(page));
  expect(validate(copied)).toContain("Flow file is valid");
  expect(JSON.parse(readFileSync(copied, "utf-8"))).toMatchObject({ name: "demo", revision: 0 });
});

test("a blocked download does not lose changes", async ({ page }) => {
  const frame = await openSandbox(page, "allow-scripts");
  await openFile(page, frame, workspace());
  await rename(page, frame, "kept");
  let downloads = 0;
  page.on("download", () => downloads++);

  await saveButton(frame).click();
  await raw(frame).getByRole("button", { name: "Download" }).click();
  const question = raw(frame).getByRole("group", { name: "Did flow.yaml download?" });
  await expect(question).toBeVisible();
  await page.waitForTimeout(500);
  expect(downloads).toBe(0);
  await question.getByRole("button", { name: "No, copy instead" }).click();
  await expect(raw(frame).getByRole("status")).toContainText("Copied revision 1");
  expect(await clipboardText(page)).toContain("name: kept");
});

test("a download works where it is allowed", async ({ page }) => {
  const folder = workspace();
  const frame = await openSandbox(page, "allow-scripts allow-downloads");
  await openFile(page, frame, folder);
  await rename(page, frame, "downloaded");
  await saveButton(frame).click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    raw(frame).getByRole("button", { name: "Download" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("flow.yaml");
  const path = join(folder, "out.yaml");
  await download.saveAs(path);
  expect(validate(path)).toContain("Flow file is valid");
  expect(readFileSync(path, "utf-8")).toContain("name: downloaded");

  await raw(frame).getByRole("button", { name: "Yes" }).click();
  await raw(frame).getByRole("button", { name: "Close", exact: true }).click();
  await expect(saveButton(frame)).toHaveCount(0);
  await expect(frame.getByText("rev 1 · flow.yaml")).toBeVisible();
});

test("copying a command works", async ({ page }) => {
  const frame = await openSandbox(page, "allow-scripts");
  await frame.getByRole("button", { name: "New flow" }).click();
  await frame.getByRole("button", { name: "How to run?" }).click();
  await frame.getByRole("button", { name: "Copy install command" }).click();
  await expect(frame.getByRole("button", { name: "Copy install command: copied" })).toBeVisible();
  expect(await clipboardText(page)).toContain("npx skills add");
});
