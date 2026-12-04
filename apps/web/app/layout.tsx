// The root layout (Requirements 27.1, 28.2, 28.3, 28.6, 30.1, 24.7): fonts, the skip link, the
// header/nav/main/footer landmarks, the single Verdict_Announcer live region, mask mode for
// client components, and the night sky behind it all.
//
// CSP: proxy.ts sets a per-request nonce, and Next.js stamps it on its own inline scripts and
// styles. A nonce only exists for a request, so `connection()` opts every route into dynamic
// rendering; a statically prerendered page would carry no nonce and its scripts would be blocked.

import type { Metadata, Viewport } from "next";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { MaskProvider } from "../components/MaskProvider";
import { SiteFooter } from "../components/SiteFooter";
import { SiteHeader } from "../components/SiteHeader";
import { AnnouncerProvider } from "../components/VerdictAnnouncer";
import { fontVariables } from "./fonts";

import "../styles/tokens.css";
import "../styles/ghost.css";
import "../styles/components.css";
import "../styles/shell.css";
import "../styles/pages.css";
import "../styles/board.css";
import "../styles/check.css";
import "../styles/home.css";
import "../styles/census.css";
import { OG_IMAGE, siteUrl } from "../lib/site";

export const metadata: Metadata = {
  metadataBase: siteUrl(process.env.SITE_URL),
  title: {
    default: "Apparition: is this job posting a ghost?",
    template: "%s · Apparition",
  },
  description:
    "Paste a Greenhouse, Lever or Ashby job link and see the evidence on whether the role is likely a ghost job, with a source link for every fact.",
  applicationName: "Apparition",
  openGraph: { siteName: "Apparition", type: "website", images: [OG_IMAGE] },
};

export const viewport: Viewport = {
  themeColor: "#0b0d12",
  colorScheme: "dark",
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  await connection();
  return (
    <html lang="en" className={fontVariables}>
      <body>
        <a className="skip-link" href="#main">
          Skip to main content
        </a>
        {/* The night sky: moon wash, low fog and vignette. Decorative, behind all content. */}
        <div className="shell-sky" aria-hidden="true">
          <div className="shell-sky__moon" />
          <div className="shell-sky__fog" />
          <div className="shell-sky__vignette" />
        </div>
        <MaskProvider>
          <AnnouncerProvider>
            <SiteHeader />
            <main id="main" tabIndex={-1} className="site-main">
              {children}
            </main>
            <SiteFooter />
          </AnnouncerProvider>
        </MaskProvider>
      </body>
    </html>
  );
}
