import { describe, expect, it } from "vitest";

import { parseExamples } from "../lib/examples";

describe("content/examples.json (D10)", () => {
  it("keeps supported posting links with a label, in order", () => {
    const { examples, dropped } = parseExamples([
      { url: "https://jobs.lever.co/palantir/5168e8fd-fec1-4fea-b7a1-81bdaea65850", label: "Palantir" },
      { url: "https://job-boards.greenhouse.io/datadog/jobs/1497543", label: " Datadog " },
      { url: "https://jobs.ashbyhq.com/linear/d3bc1ced-3ce4-4086-a050-555055dbb1ff", label: "Linear" },
    ]);
    expect(dropped).toBe(0);
    expect(examples).toEqual([
      { provider: "lever", board: "palantir", companyName: "Palantir", postingId: "5168e8fd-fec1-4fea-b7a1-81bdaea65850" },
      { provider: "greenhouse", board: "datadog", companyName: "Datadog", postingId: "1497543" },
      { provider: "ashby", board: "linear", companyName: "Linear", postingId: "d3bc1ced-3ce4-4086-a050-555055dbb1ff" },
    ]);
  });

  it("drops entries without a supported posting link or a label", () => {
    const { examples, dropped } = parseExamples([
      { url: "https://www.linkedin.com/jobs/view/1", label: "Nope" },
      { url: "https://job-boards.greenhouse.io/datadog/jobs/1497543", label: "" },
      { label: "No url" },
      "just a string",
    ]);
    expect(examples).toEqual([]);
    expect(dropped).toBe(4);
    expect(parseExamples({ url: "x" })).toEqual({ examples: [], dropped: 0 });
  });
});
