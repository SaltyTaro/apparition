import { describe, expect, it } from "vitest";
import { buildMask, HREF_KEYS, maskDeep, maskKey, maskText, withMask } from "../lib/mask";
import type { MaskEntity } from "../lib/mask";

// Unit tests for demo mask mode (Requirements 24.3, 24.4, 24.5, 24.6, 24.7, 24.10, 24.11).

const ACME: MaskEntity = { key: maskKey("greenhouse", "acme"), names: ["Acme"] };
const ACME_LABS: MaskEntity = { key: maskKey("lever", "acmelabs"), names: ["Acme Labs"] };
const GLOBEX: MaskEntity = { key: maskKey("ashby", "globex"), names: ["Globex", "globex"] };

/** Appends keys the registry hasn't seen, as server/caches.ts does. */
function appendKeys(registry: string[], keys: readonly string[]): void {
  for (const k of keys) if (!registry.includes(k)) registry.push(k);
}

describe("maskText", () => {
  it('replaces "Acme Labs" before "Acme" (24.6)', () => {
    const mask = buildMask([ACME, ACME_LABS], []);
    const labs = mask.labelFor(ACME_LABS.key);
    const acme = mask.labelFor(ACME.key);
    expect(labs).not.toBe(acme);
    expect(maskText(mask, "Acme Labs is hiring; Acme is too.")).toBe(
      `${labs} is hiring; ${acme} is too.`,
    );
  });

  it("does not re-scan inserted labels (24.6)", () => {
    // "Company" would match inside "Company A" if labels were re-scanned.
    const warn: string[] = [];
    const mask = buildMask([ACME, { key: "lever:co", names: ["Company"] }], [], {
      warn: (m) => warn.push(m),
    });
    const acme = mask.labelFor(ACME.key);
    const co = mask.labelFor("lever:co");
    expect(maskText(mask, "Acme and Company")).toBe(`${acme} and ${co}`);
  });

  it("matches case-insensitively and only on letter/digit boundaries", () => {
    const mask = buildMask([ACME], []);
    const acme = mask.labelFor(ACME.key);
    expect(maskText(mask, "ACME, acme. Acmeville")).toBe(`${acme}, ${acme}. Acmeville`);
  });
});

describe("labels", () => {
  it("gives distinct keys distinct labels and an unknown key a fallback (24.4)", () => {
    const mask = buildMask([ACME, ACME_LABS, GLOBEX], []);
    const labels = [ACME, ACME_LABS, GLOBEX].map((e) => mask.labelFor(e.key));
    expect(new Set(labels).size).toBe(3);
    expect(labels.every((l) => /^Company [A-Z]+$/.test(l))).toBe(true);
    expect(mask.labelFor("greenhouse:nobody")).toBe("Unknown company");
  });

  it("keeps a key's label across two buildMask calls with a shared registry order (24.5)", () => {
    const registry: string[] = [];
    const first = buildMask([GLOBEX, ACME], registry);
    appendKeys(registry, first.keys);

    const second = buildMask([ACME_LABS, ACME], registry);
    appendKeys(registry, second.keys);

    expect(second.labelFor(ACME.key)).toBe(first.labelFor(ACME.key));
    expect(second.labelFor(GLOBEX.key)).toBe(first.labelFor(GLOBEX.key));
    // Label numbers count every registry key, so the new key gets the next unused label.
    expect(second.labelFor(ACME_LABS.key)).toBe("Company C");
    expect(new Set(registry.map((k) => second.labelFor(k))).size).toBe(registry.length);
  });
});

describe("maskDeep", () => {
  it("keeps href unmasked and masks displayUrl and other text (24.3)", () => {
    const mask = buildMask([GLOBEX], []);
    const label = mask.labelFor(GLOBEX.key);
    const view = {
      title: "Globex · Software engineer",
      evidence: [
        {
          href: "https://jobs.ashbyhq.com/globex/123",
          sourceUrl: "https://jobs.ashbyhq.com/globex",
          displayUrl: "jobs.ashbyhq.com/globex/123",
          score: 62,
        },
      ],
    };
    const out = maskDeep(mask, view, HREF_KEYS);
    expect(out.title).toBe(`${label} · Software engineer`);
    expect(out.evidence[0]?.href).toBe("https://jobs.ashbyhq.com/globex/123");
    expect(out.evidence[0]?.sourceUrl).toBe("https://jobs.ashbyhq.com/globex");
    expect(out.evidence[0]?.displayUrl).toBe(`jobs.ashbyhq.com/${label}/123`);
    expect(out.evidence[0]?.score).toBe(62);
    // The input is not mutated.
    expect(view.title).toBe("Globex · Software engineer");
  });
});

describe("warnings", () => {
  it("leaves out a name shorter than 2 characters and warns with the key (24.10)", () => {
    const warn: string[] = [];
    const mask = buildMask([{ key: "greenhouse:x", names: [" X ", "Xenon"] }], [], {
      warn: (m) => warn.push(m),
    });
    expect(mask.replacements.map((r) => r.real)).toEqual(["Xenon"]);
    expect(warn).toHaveLength(1);
    expect(warn[0]).toContain("greenhouse:x");
    expect(maskText(mask, "X at Xenon")).toBe(`X at ${mask.labelFor("greenhouse:x")}`);
  });

  it("leaves out a name equal to a provider name and warns with the key", () => {
    const warn: string[] = [];
    const mask = buildMask([{ key: "ashby:ashby", names: [" Ashby ", "ashby"] }, ACME], [], {
      warn: (m) => warn.push(m),
    });
    expect(mask.replacements.map((r) => r.real)).toEqual(["Acme"]);
    expect(warn.length).toBeGreaterThan(0);
    expect(warn.every((m) => m.includes("ashby:ashby"))).toBe(true);
    expect(maskText(mask, "Greenhouse, Lever or Ashby")).toBe("Greenhouse, Lever or Ashby");
  });

  it('still masks "company" and 1–2 letter words but warns with the key (24.11)', () => {
    const warn: string[] = [];
    const mask = buildMask(
      [
        { key: "lever:company", names: ["Company"] },
        { key: "ashby:hq", names: ["HQ"] },
      ],
      [],
      { warn: (m) => warn.push(m) },
    );
    expect(mask.replacements.map((r) => r.real).sort()).toEqual(["Company", "HQ"]);
    expect(warn).toHaveLength(2);
    expect(warn.some((m) => m.includes("lever:company"))).toBe(true);
    expect(warn.some((m) => m.includes("ashby:hq"))).toBe(true);
    expect(maskText(mask, "HQ")).toBe(mask.labelFor("ashby:hq"));
  });

  it("does not warn for ordinary names", () => {
    const warn: string[] = [];
    buildMask([ACME, ACME_LABS, GLOBEX], [], { warn: (m) => warn.push(m) });
    expect(warn).toEqual([]);
  });
});

describe("withMask (24.7)", () => {
  it("adds mask=1 to an internal link without a query", () => {
    expect(withMask("/company/greenhouse/acme", true)).toBe("/company/greenhouse/acme?mask=1");
  });

  it("keeps an existing query and fragment", () => {
    expect(withMask("/board?sort=age&page=2#top", true)).toBe("/board?sort=age&page=2&mask=1#top");
  });

  it("replaces an existing mask parameter instead of duplicating it", () => {
    expect(withMask("/check?mask=0&url=x", true)).toBe("/check?url=x&mask=1");
  });

  it("leaves external links, fragments and unmasked links unchanged", () => {
    expect(withMask("https://boards.greenhouse.io/acme", true)).toBe(
      "https://boards.greenhouse.io/acme",
    );
    expect(withMask("#evidence", true)).toBe("#evidence");
    expect(withMask("/board?page=2", false)).toBe("/board?page=2");
  });
});
