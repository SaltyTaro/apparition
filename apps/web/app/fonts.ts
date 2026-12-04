// The three type families (Requirement 30.1), loaded through next/font/google: the files are
// downloaded at build time and served from our own origin, with `display: swap`.
//
// Kept in one file so the source can be swapped for `next/font/local` (files in app/fonts/) if a
// build machine has no network. Each font sets a CSS variable that styles/tokens.css reads:
// --font-fraunces → --font-display, --font-inter → --font-body,
// --font-jetbrains-mono → --font-mono.

import { Fraunces, Inter, JetBrains_Mono } from "next/font/google";

/** Display: headings and the score. Variable weight, plus the SOFT/WONK/opsz axes the costume uses. */
export const fraunces = Fraunces({
  subsets: ["latin"],
  display: "swap",
  axes: ["SOFT", "WONK", "opsz"],
  variable: "--font-fraunces",
});

/** Body text. */
export const inter = Inter({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-inter",
});

/** Evidence: dates, IDs, URLs and quotes. */
export const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-jetbrains-mono",
});

/** Class names that define the three --font-* variables; put on <html>. */
export const fontVariables = [fraunces.variable, inter.variable, jetbrainsMono.variable].join(" ");
