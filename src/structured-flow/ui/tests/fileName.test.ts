import { exportName, suggestedName } from "../src/io/fileName";

describe("file names", () => {
  it("suggested_names_come_from_the_flow_name", () => {
    expect(suggestedName("My flow", "yaml")).toBe("my-flow.yaml");
    expect(suggestedName("!!!", "json")).toBe("flow.json");
  });

  it("export_keeps_the_file_name_when_the_format_matches", () => {
    expect(exportName("dir/flow.yml", "x", "yaml")).toBe("flow.yml");
    expect(exportName("C:\\flows\\a.json", "x", "json")).toBe("a.json");
  });

  it("export_changes_the_extension_for_the_other_format", () => {
    expect(exportName("flow.yaml", "x", "json")).toBe("flow.json");
    expect(exportName("flow.json", "x", "yaml")).toBe("flow.yaml");
    expect(exportName("notes", "x", "yaml")).toBe("notes.yaml");
  });

  it("export_without_a_file_uses_the_flow_name", () => {
    expect(exportName(null, "My flow", "json")).toBe("my-flow.json");
  });
});
