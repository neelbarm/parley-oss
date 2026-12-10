// Ownership: The artifact reader's pure helpers and bodies: the markdown lede rule, json as key and value lines, csv's number columns.
import { fireEvent, render, screen } from "@testing-library/react-native";
import { CsvBody, JsonBody } from "../components/report/ArtifactBodies";
import { jsonLines, numericColumns, splitLede } from "../components/report/artifactReader";
import { makeActions, makeState, Providers } from "./harness";

const wrap = (n: React.ReactNode) => <Providers state={makeState()} actions={makeActions()}>{n}</Providers>;

describe("splitLede", () => {
  it("takes one plain paragraph of at most 280 characters after the title as the lede", () => {
    expect(splitLede("Back the Mac up every night.\n\n## Plan\n- a")).toEqual({ lede: "Back the Mac up every night.", rest: "## Plan\n- a" });
  });
  it("takes nothing when the first block is a heading, a list, long, or carries markup", () => {
    for (const md of ["## Plan\n\ntext", "- a\n- b\n\nx", `${"word ".repeat(80)}\n\nx`, "see [x](https://a.test)\n\nmore", "**bold** start\n\nmore", "only one block"]) expect(splitLede(md).lede).toBeNull();
    expect(splitLede("## Plan\n\ntext").rest).toBe("## Plan\n\ntext");
  });
});

describe("json and csv", () => {
  it("flattens json to key and value lines with no braces, numbering lists", () => {
    const lines = jsonLines('{"event":{"start_time":"9:00","attendees":["Ana","Bo"]}}')!;
    expect(lines.length).toBeGreaterThanOrEqual(3);
    expect(lines.map((l) => `${l.key}${l.value}`).join("")).not.toMatch(/[{}]/);
    expect(jsonLines("not json")).toBeNull();
  });
  it("opens json as lines and As written shows the mono source", async () => {
    await render(wrap(<JsonBody source={'{"a":1,"b":{"c":"x"}}'} />));
    expect(screen.getByTestId("json-lines")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("json-as-written"));
    expect(screen.queryByTestId("json-lines")).toBeNull();
    expect(screen.getByText("As written", { exact: false })).toBeTruthy();
  });
  it("finds the number columns of a csv", () => {
    expect(numericColumns(["Item", "Cost", "Note"], [["NAS", "$300", "ok"], ["Drives", "$380", "total"]])).toEqual([false, true, false]);
    expect(numericColumns(["a"], [[""]])).toEqual([false]);
  });
  it("draws a csv with its numbers right-aligned", async () => {
    await render(wrap(<CsvBody rows={[["Item", "Cost"], ["NAS", "$300"], ["Drives", "$380"]]} />));
    const cost = screen.getByText("$300");
    expect(JSON.stringify(cost.props.style)).toContain('"textAlign":"right"');
    expect(JSON.stringify(screen.getByText("NAS").props.style)).not.toContain('"textAlign":"right"');
  });
});
