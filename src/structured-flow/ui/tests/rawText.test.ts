import { parseFlow } from "../src/domain/flow";
import { convertRaw, detectFormat, readRaw } from "../src/domain/rawText";
import { serializeFlow } from "../src/domain/serialize";

const FLOW = parseFlow({
  name: "demo",
  goal: "g",
  revision: 3,
  stages: [
    { name: "a", prompt: "pa" },
    { name: "b", prompt: "pb", depends_on: ["a"] },
  ],
});
const YAML = serializeFlow(FLOW, "yaml");
const JSON_TEXT = serializeFlow(FLOW, "json");

describe("detectFormat", () => {
  it("text_starting_with_a_brace_is_json", () => {
    expect(detectFormat("﻿ \n{", "yaml")).toBe("json");
    expect(detectFormat("```json\n{\n```", "yaml")).toBe("json");
  });

  it("yaml_pasted_while_json_is_selected_is_yaml", () => {
    expect(detectFormat(YAML, "json")).toBe("yaml");
  });

  it("broken_json_stays_json_while_typing", () => {
    expect(detectFormat(JSON_TEXT.slice(1), "json")).toBe("json"); // the first brace was deleted
    expect(detectFormat("", "json")).toBe("json");
  });

  it("yaml_stays_yaml", () => {
    expect(detectFormat(YAML, "yaml")).toBe("yaml");
    expect(detectFormat("a: [", "yaml")).toBe("yaml");
  });
});

describe("readRaw", () => {
  it("reads_a_valid_flow", () => {
    expect(readRaw(YAML, "yaml")).toMatchObject({ errors: [], parsed: true, flow: { revision: 3 } });
    expect(readRaw(JSON_TEXT, "json").flow).toEqual(FLOW);
  });

  it.each([
    ["fence", "```yaml\n" + YAML + "```\n"],
    ["bom", "﻿" + YAML],
    ["fence_with_blank_lines_around", "\n```\n" + YAML + "```\n\n"],
  ])("reads_through_a_%s", (_name, text) => {
    expect(readRaw(text, "yaml")).toEqual(readRaw(YAML, "yaml"));
  });

  it("a_fence_inside_a_prompt_is_kept", () => {
    const flow = parseFlow({ name: "f", goal: "g", stages: [{ name: "a", prompt: "```\ncode\n```" }] });
    expect(readRaw(serializeFlow(flow, "yaml"), "yaml").flow).toEqual(flow);
  });

  it("a_syntax_error_is_one_line", () => {
    const result = readRaw("a: [", "yaml");
    expect(result).toMatchObject({ flow: null, parsed: false });
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatch(/^invalid YAML: .* at line 1, column 5$/);
  });

  it("a_json_syntax_error_is_reported", () => {
    const result = readRaw('{"name": ', "json");
    expect(result).toMatchObject({ flow: null, parsed: false });
    expect(result.errors[0]).toMatch(/^invalid JSON: /);
  });

  it("every_problem_is_listed", () => {
    const result = readRaw(
      "name: x\ngoal: g\ntypo: 1\nstages:\n  - {name: a, prompt: p, depends_on: [b]}\n",
      "yaml",
    );
    expect(result).toMatchObject({ flow: null, parsed: true });
    expect(result.errors).toEqual([
      "flow has unknown key 'typo'",
      "stage 'a' depends on 'b', which must be a previous stage",
    ]);
  });

  it("empty_text_is_not_a_flow", () => {
    expect(readRaw("", "yaml")).toMatchObject({ flow: null, parsed: true });
    expect(readRaw("", "yaml").errors).toEqual(["flow file must contain an object"]);
  });
});

describe("convertRaw", () => {
  it("conversion_keeps_the_data_even_when_it_is_not_a_valid_flow", () => {
    expect(JSON.parse(convertRaw("name: x\ntypo: 1\n", "yaml", "json"))).toEqual({ name: "x", typo: 1 });
    expect(convertRaw('{"name": "yes"}', "json", "yaml")).toBe('name: "yes"\n');
    expect(() => convertRaw("a: [", "yaml", "json")).toThrow(/invalid YAML/);
  });

  it("converting_a_flow_round_trips", () => {
    expect(readRaw(convertRaw(YAML, "yaml", "json"), "json").flow).toEqual(FLOW);
    expect(readRaw(convertRaw(JSON_TEXT, "json", "yaml"), "yaml").flow).toEqual(FLOW);
  });

  it("the_same_format_returns_the_text_unchanged", () => {
    expect(convertRaw("a:   1\n", "yaml", "yaml")).toBe("a:   1\n");
  });
});
