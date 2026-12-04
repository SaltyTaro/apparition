import { describe, expect, it } from "vitest";

import { DEFAULT_SITE_URL, OG_IMAGE, siteUrl } from "../lib/site";

describe("site metadata (G15)", () => {
  it("uses SITE_URL when it is an absolute http(s) URL, else the default", () => {
    expect(siteUrl("https://apparition.example").href).toBe("https://apparition.example/");
    expect(siteUrl(undefined).href).toBe(`${DEFAULT_SITE_URL}/`);
    expect(siteUrl("  ").href).toBe(`${DEFAULT_SITE_URL}/`);
    expect(siteUrl("not a url").href).toBe(`${DEFAULT_SITE_URL}/`);
    expect(siteUrl("javascript:alert(1)").href).toBe(`${DEFAULT_SITE_URL}/`);
  });

  it("describes a 1200×630 Open Graph image", () => {
    expect(OG_IMAGE).toMatchObject({ url: "/og.png", width: 1200, height: 630 });
  });
});
