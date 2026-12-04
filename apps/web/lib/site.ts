// Site-wide metadata helpers: the metadataBase URL and the shared Open Graph image.
// Pure: the caller passes the SITE_URL environment value in.

export const DEFAULT_SITE_URL = "http://localhost:3000";

/** `SITE_URL` as a URL when it is an absolute http(s) URL, else the default. */
export function siteUrl(raw: string | undefined): URL {
  if (typeof raw === "string" && raw.trim() !== "") {
    try {
      const url = new URL(raw.trim());
      if (url.protocol === "https:" || url.protocol === "http:") return url;
    } catch {
      // fall through to the default
    }
  }
  return new URL(DEFAULT_SITE_URL);
}

/** public/og.png: the hero art with the headline "Is this job posting a ghost?" (1200×630). */
export const OG_IMAGE = Object.freeze({
  url: "/og.png",
  width: 1200,
  height: 630,
  alt: "Is this job posting a ghost? Apparition, over a moonlit night office with a candle lantern.",
});
