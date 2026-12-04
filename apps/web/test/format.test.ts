import { describe, expect, it } from "vitest";
import { formatCount } from "../lib/format";

describe("formatCount", () => {
  it("adds en-US thousands separators", () => {
    expect(formatCount(30815)).toBe("30,815");
    expect(formatCount(487)).toBe("487");
    expect(formatCount(1234567)).toBe("1,234,567");
  });
});
