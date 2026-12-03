import { describe, expect, it } from "vitest";
import {
  formatPostingUrl,
  isBoardSegment,
  parsePostingUrl,
} from "../src/parse-url.js";
import type { PostingRef } from "../src/types.js";

const UUID = "0a1b2c3d-4e5f-6789-abcd-ef0123456789";
const UUID_UPPER = UUID.toUpperCase();

describe("parsePostingUrl: Greenhouse hosts (Req 3.1)", () => {
  it.each(["boards.greenhouse.io", "job-boards.greenhouse.io"])(
    "parses %s/{token}/jobs/{id}",
    (host) => {
      expect(parsePostingUrl(`https://${host}/acme/jobs/4012345`)).toEqual({
        provider: "greenhouse",
        board: "acme",
        id: "4012345",
      });
    },
  );

  it("accepts ids of 1 and 20 digits and rejects 21 digits or non-digits", () => {
    const base = "https://boards.greenhouse.io/acme/jobs/";
    expect(parsePostingUrl(`${base}7`)?.id).toBe("7");
    expect(parsePostingUrl(`${base}${"9".repeat(20)}`)?.id).toBe(
      "9".repeat(20),
    );
    expect(parsePostingUrl(`${base}${"9".repeat(21)}`)).toBeNull();
    expect(parsePostingUrl(`${base}12a`)).toBeNull();
    expect(parsePostingUrl(`${base}`)).toBeNull();
  });

  it("rejects other Greenhouse path shapes", () => {
    expect(parsePostingUrl("https://boards.greenhouse.io/acme")).toBeNull();
    expect(
      parsePostingUrl("https://boards.greenhouse.io/acme/jobs"),
    ).toBeNull();
    expect(
      parsePostingUrl("https://boards.greenhouse.io/acme/job/123"),
    ).toBeNull();
    expect(
      parsePostingUrl("https://boards.greenhouse.io/acme/jobs/123/apply"),
    ).toBeNull();
    expect(
      parsePostingUrl("https://boards.greenhouse.io//jobs/123"),
    ).toBeNull();
  });
});

describe("parsePostingUrl: Lever hosts (Req 3.3)", () => {
  it.each(["jobs.lever.co", "jobs.eu.lever.co"])(
    "parses %s/{company}/{uuid} and /apply",
    (host) => {
      const expected = { provider: "lever", board: "acme", id: UUID };
      expect(parsePostingUrl(`https://${host}/acme/${UUID}`)).toEqual(expected);
      expect(parsePostingUrl(`https://${host}/acme/${UUID}/apply`)).toEqual(
        expected,
      );
    },
  );

  it("rejects /application, extra segments and non-UUID ids", () => {
    expect(
      parsePostingUrl(`https://jobs.lever.co/acme/${UUID}/application`),
    ).toBeNull();
    expect(
      parsePostingUrl(`https://jobs.lever.co/acme/${UUID}/apply/x`),
    ).toBeNull();
    expect(parsePostingUrl("https://jobs.lever.co/acme/12345")).toBeNull();
    expect(
      parsePostingUrl(`https://jobs.lever.co/acme/${UUID.replace(/-/g, "")}`),
    ).toBeNull();
    expect(parsePostingUrl("https://jobs.lever.co/acme")).toBeNull();
  });
});

describe("parsePostingUrl: Ashby host (Req 3.4)", () => {
  it("parses /{org}/{uuid} and /{org}/{uuid}/application", () => {
    const expected = { provider: "ashby", board: "acme", id: UUID };
    expect(parsePostingUrl(`https://jobs.ashbyhq.com/acme/${UUID}`)).toEqual(
      expected,
    );
    expect(
      parsePostingUrl(`https://jobs.ashbyhq.com/acme/${UUID}/application`),
    ).toEqual(expected);
  });

  it("rejects /apply and non-UUID ids", () => {
    expect(
      parsePostingUrl(`https://jobs.ashbyhq.com/acme/${UUID}/apply`),
    ).toBeNull();
    expect(
      parsePostingUrl("https://jobs.ashbyhq.com/acme/not-a-uuid"),
    ).toBeNull();
  });
});

describe("parsePostingUrl: gh_jid on other hosts (Req 3.2)", () => {
  it("returns a Greenhouse ref without board", () => {
    const ref = parsePostingUrl(
      "https://careers.example.com/jobs?gh_jid=4012345",
    );
    expect(ref).toEqual({ provider: "greenhouse", id: "4012345" });
    expect(ref).not.toHaveProperty("board");
  });

  it("ignores other query params and the fragment", () => {
    expect(
      parsePostingUrl(
        "https://example.com/open-roles?utm_source=x&gh_jid=42&gh_src=abc#apply",
      ),
    ).toEqual({ provider: "greenhouse", id: "42" });
  });

  it("uses only the first gh_jid value", () => {
    expect(
      parsePostingUrl("https://example.com/?gh_jid=11&gh_jid=22")?.id,
    ).toBe("11");
    expect(
      parsePostingUrl("https://example.com/?gh_jid=abc&gh_jid=22"),
    ).toBeNull();
  });

  it("rejects missing, empty, non-digit and over-long gh_jid values", () => {
    expect(parsePostingUrl("https://example.com/jobs/123")).toBeNull();
    expect(parsePostingUrl("https://example.com/?gh_jid=")).toBeNull();
    expect(parsePostingUrl("https://example.com/?gh_jid=12x")).toBeNull();
    expect(
      parsePostingUrl(`https://example.com/?gh_jid=${"1".repeat(21)}`),
    ).toBeNull();
  });

  it("ignores gh_jid on a Supported_Host", () => {
    expect(
      parsePostingUrl("https://boards.greenhouse.io/acme?gh_jid=123"),
    ).toBeNull();
    expect(
      parsePostingUrl("https://boards.greenhouse.io/acme/jobs/5?gh_jid=123")
        ?.id,
    ).toBe("5");
  });
});

describe("parsePostingUrl: normalization (Req 3.5–3.7)", () => {
  it("trims surrounding whitespace", () => {
    expect(
      parsePostingUrl(`  \n\thttps://jobs.lever.co/acme/${UUID} \n`)?.id,
    ).toBe(UUID);
  });

  it("accepts http as well as https", () => {
    expect(
      parsePostingUrl("http://boards.greenhouse.io/acme/jobs/1")?.board,
    ).toBe("acme");
  });

  it("matches upper-case and mixed-case hosts", () => {
    expect(
      parsePostingUrl("https://BOARDS.GREENHOUSE.IO/acme/jobs/1")?.provider,
    ).toBe("greenhouse");
    expect(
      parsePostingUrl(`HTTPS://Jobs.Lever.Co/acme/${UUID}`)?.provider,
    ).toBe("lever");
    expect(
      parsePostingUrl(`https://JOBS.ASHBYHQ.COM/acme/${UUID}`)?.provider,
    ).toBe("ashby");
  });

  it("accepts exactly one trailing slash", () => {
    expect(
      parsePostingUrl("https://boards.greenhouse.io/acme/jobs/1/")?.id,
    ).toBe("1");
    expect(
      parsePostingUrl(`https://jobs.lever.co/acme/${UUID}/apply/`)?.id,
    ).toBe(UUID);
    expect(
      parsePostingUrl("https://boards.greenhouse.io/acme/jobs/1//"),
    ).toBeNull();
  });

  it("ignores query strings and fragments on Supported_Hosts", () => {
    expect(
      parsePostingUrl(`https://jobs.lever.co/acme/${UUID}?lever-source=x#top`)
        ?.id,
    ).toBe(UUID);
    expect(
      parsePostingUrl("https://boards.greenhouse.io/acme/jobs/1#app")?.id,
    ).toBe("1");
  });

  it("preserves the board's case", () => {
    expect(
      parsePostingUrl("https://boards.greenhouse.io/AcmeCo/jobs/1")?.board,
    ).toBe("AcmeCo");
    expect(
      parsePostingUrl(`https://jobs.ashbyhq.com/Acme.Labs_x-1/${UUID}`)?.board,
    ).toBe("Acme.Labs_x-1");
  });

  it("lower-cases upper-case UUIDs", () => {
    expect(
      parsePostingUrl(`https://jobs.lever.co/acme/${UUID_UPPER}`)?.id,
    ).toBe(UUID);
    expect(
      parsePostingUrl(`https://jobs.ashbyhq.com/acme/${UUID_UPPER}/application`)
        ?.id,
    ).toBe(UUID);
  });
});

describe("parsePostingUrl: % in segments (Req 3.8)", () => {
  it("does not percent-decode board or id segments", () => {
    expect(
      parsePostingUrl("https://boards.greenhouse.io/ac%6De/jobs/1"),
    ).toBeNull();
    expect(
      parsePostingUrl("https://boards.greenhouse.io/acme/jobs/%31"),
    ).toBeNull();
    expect(
      parsePostingUrl("https://boards.greenhouse.io/acme/%6Aobs/1"),
    ).toBeNull();
    expect(parsePostingUrl(`https://jobs.lever.co/a%20b/${UUID}`)).toBeNull();
    expect(
      parsePostingUrl(
        `https://jobs.ashbyhq.com/acme/${UUID.replace("a", "%61")}`,
      ),
    ).toBeNull();
  });

  it("rejects characters the URL parser percent-encodes", () => {
    expect(parsePostingUrl(`https://jobs.lever.co/acmé/${UUID}`)).toBeNull();
    expect(
      parsePostingUrl("https://boards.greenhouse.io/ac me/jobs/1"),
    ).toBeNull();
  });
});

describe("parsePostingUrl: rejected inputs (Req 3.9)", () => {
  it("accepts a default port and rejects an explicit non-default one", () => {
    expect(
      parsePostingUrl("https://boards.greenhouse.io:443/acme/jobs/1")?.id,
    ).toBe("1");
    expect(
      parsePostingUrl("http://boards.greenhouse.io:80/acme/jobs/1")?.id,
    ).toBe("1");
    expect(
      parsePostingUrl("https://boards.greenhouse.io:8443/acme/jobs/1"),
    ).toBeNull();
    expect(
      parsePostingUrl("http://boards.greenhouse.io:443/acme/jobs/1"),
    ).toBeNull();
    expect(parsePostingUrl("https://example.com:8080/?gh_jid=1")).toBeNull();
  });

  it("rejects credentials", () => {
    expect(
      parsePostingUrl("https://user@boards.greenhouse.io/acme/jobs/1"),
    ).toBeNull();
    expect(
      parsePostingUrl("https://user:pw@boards.greenhouse.io/acme/jobs/1"),
    ).toBeNull();
    expect(
      parsePostingUrl("https://:pw@boards.greenhouse.io/acme/jobs/1"),
    ).toBeNull();
    expect(parsePostingUrl("https://user@example.com/?gh_jid=1")).toBeNull();
  });

  it("rejects non-http schemes", () => {
    expect(
      parsePostingUrl("ftp://boards.greenhouse.io/acme/jobs/1"),
    ).toBeNull();
    expect(parsePostingUrl("file:///acme/jobs/1?gh_jid=1")).toBeNull();
    expect(parsePostingUrl("javascript:alert(1)//?gh_jid=1")).toBeNull();
    expect(parsePostingUrl("data:text/plain,?gh_jid=1")).toBeNull();
    expect(parsePostingUrl("wss://jobs.lever.co/acme/" + UUID)).toBeNull();
  });

  it("rejects strings that are not absolute URLs", () => {
    expect(parsePostingUrl("")).toBeNull();
    expect(parsePostingUrl("   ")).toBeNull();
    expect(parsePostingUrl("boards.greenhouse.io/acme/jobs/1")).toBeNull();
    expect(parsePostingUrl("/acme/jobs/1?gh_jid=1")).toBeNull();
    expect(parsePostingUrl("https://")).toBeNull();
  });

  it("rejects strings longer than 2048 characters, before trimming", () => {
    const url = "https://boards.greenhouse.io/acme/jobs/1";
    expect(parsePostingUrl(url + "#".padEnd(2048 - url.length, "x"))?.id).toBe(
      "1",
    );
    expect(
      parsePostingUrl(url + "#".padEnd(2049 - url.length, "x")),
    ).toBeNull();
    expect(parsePostingUrl(url + " ".repeat(2049 - url.length))).toBeNull();
  });

  it("rejects unsupported hosts and lookalikes", () => {
    expect(
      parsePostingUrl("https://www.linkedin.com/jobs/view/123"),
    ).toBeNull();
    expect(parsePostingUrl("https://greenhouse.io/acme/jobs/1")).toBeNull();
    expect(
      parsePostingUrl("https://boards.greenhouse.io.evil.com/acme/jobs/1"),
    ).toBeNull();
    expect(parsePostingUrl(`https://lever.co/acme/${UUID}`)).toBeNull();
    expect(parsePostingUrl(`https://ashbyhq.com/acme/${UUID}`)).toBeNull();
  });

  it("rejects board segments that fail the Board_Segment_Rule", () => {
    expect(
      parsePostingUrl(`https://jobs.lever.co/${"a".repeat(101)}/${UUID}`),
    ).toBeNull();
    expect(
      parsePostingUrl(`https://jobs.lever.co/${"a".repeat(100)}/${UUID}`)
        ?.board,
    ).toHaveLength(100);
    expect(
      parsePostingUrl("https://boards.greenhouse.io/ac+me/jobs/1"),
    ).toBeNull();
    expect(
      parsePostingUrl("https://boards.greenhouse.io/ac~me/jobs/1"),
    ).toBeNull();
  });

  it.each([
    undefined,
    null,
    0,
    42,
    NaN,
    true,
    {},
    [],
    ["https://boards.greenhouse.io/a/jobs/1"],
    Symbol("x"),
    () => "x",
  ])("returns null for non-string input %s", (value) => {
    expect(parsePostingUrl(value)).toBeNull();
  });

  it("returns null for a URL object (not a string)", () => {
    expect(
      parsePostingUrl(new URL("https://boards.greenhouse.io/acme/jobs/1")),
    ).toBeNull();
  });

  it("does not throw on control characters or lone surrogates", () => {
    expect(() =>
      parsePostingUrl("https://boards.greenhouse.io/\u0000/jobs/1"),
    ).not.toThrow();
    expect(parsePostingUrl("https://example.com/?gh_jid=\uD800")).toBeNull();
    expect(parsePostingUrl("\uDFFF")).toBeNull();
  });
});

describe("isBoardSegment", () => {
  it("applies the Board_Segment_Rule", () => {
    expect(isBoardSegment("acme")).toBe(true);
    expect(isBoardSegment("A.b_c-9")).toBe(true);
    expect(isBoardSegment("...")).toBe(true);
    expect(isBoardSegment(".")).toBe(false);
    expect(isBoardSegment("..")).toBe(false);
    expect(isBoardSegment("")).toBe(false);
    expect(isBoardSegment("a".repeat(101))).toBe(false);
    expect(isBoardSegment("a%20b")).toBe(false);
    expect(isBoardSegment(42)).toBe(false);
  });
});

describe("formatPostingUrl (Req 3.11)", () => {
  it("formats each provider's canonical URL", () => {
    expect(
      formatPostingUrl({ provider: "greenhouse", board: "Acme", id: "123" }),
    ).toBe("https://job-boards.greenhouse.io/Acme/jobs/123");
    expect(
      formatPostingUrl({ provider: "lever", board: "acme", id: UUID }),
    ).toBe(`https://jobs.lever.co/acme/${UUID}`);
    expect(
      formatPostingUrl({ provider: "ashby", board: "acme", id: UUID }),
    ).toBe(`https://jobs.ashbyhq.com/acme/${UUID}`);
  });

  it("round-trips through parsePostingUrl", () => {
    const refs: PostingRef[] = [
      { provider: "greenhouse", board: "Acme.Co", id: "1" },
      { provider: "lever", board: "acme", id: UUID },
      { provider: "ashby", board: "a_b", id: UUID },
    ];
    for (const ref of refs)
      expect(parsePostingUrl(formatPostingUrl(ref))).toEqual(ref);
  });
});

describe("formatPostingUrl: null cases (Req 3.12)", () => {
  it("returns null when board is absent", () => {
    expect(formatPostingUrl({ provider: "greenhouse", id: "123" })).toBeNull();
  });

  it.each(["", ".", "..", "a b", "a/b", "a%2Fb", "a".repeat(101)])(
    "returns null for invalid board %j",
    (board) => {
      expect(
        formatPostingUrl({ provider: "lever", board, id: UUID }),
      ).toBeNull();
    },
  );

  it("returns null for an invalid Greenhouse id", () => {
    for (const id of ["", "12a", "1".repeat(21), "-1", UUID]) {
      expect(
        formatPostingUrl({ provider: "greenhouse", board: "acme", id }),
      ).toBeNull();
    }
  });

  it("returns null for an invalid Lever or Ashby id, including upper-case UUIDs", () => {
    for (const provider of ["lever", "ashby"] as const) {
      for (const id of [
        "123",
        UUID_UPPER,
        UUID.replace(/-/g, ""),
        `${UUID}x`,
      ]) {
        expect(formatPostingUrl({ provider, board: "acme", id })).toBeNull();
      }
    }
  });

  it("returns null for an unknown provider or a non-object ref", () => {
    // Deliberately bypass the type to check the runtime guard.
    expect(
      formatPostingUrl({
        provider: "workday",
        board: "acme",
        id: "1",
      } as unknown as PostingRef),
    ).toBeNull();
    expect(formatPostingUrl(null as unknown as PostingRef)).toBeNull();
    expect(formatPostingUrl("x" as unknown as PostingRef)).toBeNull();
  });
});
