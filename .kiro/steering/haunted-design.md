---
inclusion: fileMatch
fileMatchPattern: "apps/web/**"
---

# Haunted design system

## Principle: the spookiness carries information

A posting's **ghostliness scales with its evidence score**. It is a data encoding, not decoration.

| score | band | opacity of card art | blur | drift | flicker |
|---|---|---|---|---|---|
| 0–24 | Alive | 1.0 | none | none | none |
| 25–49 | Restless | ~0.8 | slight | slow | none |
| 50–74 | Haunted | ~0.55 | medium | medium | rare |
| 75–100 | Likely ghost | ~0.35 | strong | wide | occasional |

Interpolate continuously from the score; the table gives anchor points.

## Interaction

- **The cursor is a lantern**: a warm radial light that follows the pointer and reveals the
  evidence on the card beneath it.
- **Keyboard focus is also the lantern**: focusing a card lights it and reveals its evidence.
  Everything the lantern shows must be reachable by keyboard and screen reader.
- A **"Show only the living"** toggle hides postings in the Haunted and Likely ghost bands (it keeps Alive and Restless).

## Accessibility (non-negotiable)

- **Every visual state also has a text label and the numeric score** (e.g. "Haunted · 62").
  Never rely on opacity, blur or colour alone.
- **Text contrast is at least 4.5:1, even on ghost cards.** Ghost effects apply to the card's
  **background art layer**, never to the text layer. Don't put `opacity` or `filter` on an
  element that contains text.
- **`prefers-reduced-motion: reduce` turns off drift and flicker** (static opacity and blur may remain).
- Flicker stays under 3 flashes per second.

## Palette

| token | value | use |
|---|---|---|
| `--night-ink` | `#0b0d12` | page background |
| `--candle-amber` | `#f4b860` | lantern light, focus rings, primary actions |
| `--ectoplasm` | `#d7ffe9` | ghost glow, highlights |
| `--slate-text` | muted slate, e.g. `#c3cad6` | body text on dark (check 4.5:1) |

No gore, no blood, no skulls on people. Friendly spectres, candles, fog, moonlight.

## Type

- Display: **Fraunces** (serif) for headings and the score.
- Body: **Inter**.
- Evidence (dates, IDs, URLs, quotes): **JetBrains Mono**.

## Demo mask mode

`?mask=1` replaces every company name (and board token in visible URLs) with "Company A",
"Company B", … in a stable order, for the demo video (no third-party trademarks allowed in it).
The mask applies to all visible text, titles and alt text; the evidence links still work.

## Voice

All copy follows `product.md`: evidence, not accusations. The voice-guard hook blocks
"fake / scam / fraud / liar / lying" in `apps/web/**` and `content/**`.
