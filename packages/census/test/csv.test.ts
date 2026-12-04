import { describe, expect, it } from "vitest";
import { csvField, parseCsv, printCsv } from "../src/pure/csv.js";

describe("csvField", () => {
  it("guards fields that start with = + - @ (11.6)", () => {
    expect(csvField("=SUM(A1)")).toBe("'=SUM(A1)");
    expect(csvField("+1")).toBe("'+1");
    expect(csvField("-3")).toBe("'-3");
    expect(csvField("@me")).toBe("'@me");
    expect(csvField("a=b")).toBe("a=b");
  });

  it("writes undefined as an empty field (11.4)", () => {
    expect(csvField(undefined)).toBe("");
    expect(csvField("")).toBe("");
  });
});

describe("printCsv", () => {
  it("uses LF line ends with a trailing LF and empty fields for undefined", () => {
    expect(printCsv([["a", undefined, "c"], ["d", "e", "f"]])).toBe("a,,c\nd,e,f\n");
    expect(printCsv([])).toBe("");
  });

  it("quotes iff a field contains , \" CR or LF and doubles inner quotes (11.5)", () => {
    expect(printCsv([["Volta Labs, Inc.", 'say "hi"', "a\rb", "a\nb", "plain"]])).toBe(
      '"Volta Labs, Inc.","say ""hi""","a\rb","a\nb",plain\n',
    );
  });

  it("applies the formula guard before quoting", () => {
    expect(printCsv([["=1,2"]])).toBe("\"'=1,2\"\n");
  });
});

describe("parseCsv", () => {
  it("parses LF and CRLF input, with or without a trailing line break", () => {
    expect(parseCsv("a,b\nc,d\n")).toEqual({ ok: true, rows: [["a", "b"], ["c", "d"]] });
    expect(parseCsv("a,b\r\nc,d")).toEqual({ ok: true, rows: [["a", "b"], ["c", "d"]] });
    expect(parseCsv("")).toEqual({ ok: true, rows: [] });
  });

  it("parses quoted fields with commas, quotes and line breaks (1.1)", () => {
    expect(parseCsv('"Volta Labs, Inc.",x\n"say ""hi""","a\r\nb"\n')).toEqual({
      ok: true,
      rows: [
        ["Volta Labs, Inc.", "x"],
        ['say "hi"', "a\r\nb"],
      ],
    });
  });

  it("keeps empty trailing fields", () => {
    expect(parseCsv("a,,\n")).toEqual({ ok: true, rows: [["a", "", ""]] });
  });

  it("reports the line where an unterminated quoted field started (11.8)", () => {
    const result = parseCsv('h1,h2\nok,"fine\nstill"\nbad,"never\nclosed\n');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.line).toBe(4);
    const first = parseCsv('"open');
    expect(first.ok === false && first.line).toBe(1);
  });

  it("round-trips printed rows", () => {
    const rows = [
      ["a", "", 'q"uote', "line\nbreak", "cr\r\nlf"],
      ["", "x"],
    ];
    expect(parseCsv(printCsv(rows))).toEqual({ ok: true, rows });
  });
});
