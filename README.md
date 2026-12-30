# Pixel Font Text Converter

A static, client-side site with three pages:

- **index.html** &mdash; converts plain text into the overlapping
  negative-advance codepoint sequence the **Pixel Font** resource pack
  (`PixelFont-modern` / `PixelFont-legacy`) renders as pixel-perfect text in
  plain Minecraft chat, signs, scoreboards, titles, and boss bars
  &mdash; no mods, no server plugins.
- **skin.html** &mdash; fetches a real player's Minecraft skin and renders
  their 8&times;8 face as full-color pixel-font text, using the same
  codepoints with one colored text component per pixel. Needs 1.16+
  (hex text color). See its own section below.
- **draw.html** &mdash; a one-bit 8&times;8 pencil-and-eraser drawing grid,
  converted with the same column-bitmask codepoint builder the main
  converter uses per character, just fed a hand-drawn shape instead of a
  `shapes.json` lookup. No color, no fetch, nothing server-side.

No Minecraft/Mojang texture files are bundled or served anywhere in this
page. `data/shapes.json` contains only *derived* lit-pixel row/column
positions (small integers) for each character, worked out offline by
comparing the real client font files pixel-by-pixel &mdash; not image data,
and not redistributable Mojang assets.

This is a plain static site: `index.html`, `skin.html`, `draw.html`,
`style.css`, `shared.js`, `app.js`, `skin.js`, `draw.js`, and
`data/shapes.json`. No build step, no dependencies, nothing to compile.
The pages that need it fetch `data/shapes.json` with a relative path, so
it works served from a repo root or any subpath.

## What it does (and doesn't) do

- Converts arbitrary typed text, character by character, into the custom
  PUA codepoint sequence (`U+F0A0`&ndash;`U+F0B0`) the resource pack defines.
- Supports ~2400 characters: the full printable ASCII set, Latin-1 and
  Latin Extended-A, Greek, a slice of Cyrillic, and assorted symbols
  &mdash; everything covered by vanilla's `ascii.png` / `accented.png` /
  `nonlatin_european.png` providers in either the 1.13 or current font.
  Anything outside that (CJK, emoji, the rest of the Unicode BMP that
  only vanilla's `legacy_unicode`/`unifont` fallback covers) is out of
  scope for now and passes through as literal text with a warning.
- For the 114 characters confirmed to have a genuinely different drawn
  shape between 1.13 and the current version, you can pick which era's
  letterform to use (affects only those 114; everything else is
  identical either way). The preview renders both when your text
  contains one, so you can compare before choosing.
- Generates ready-to-paste commands for chat, signs (two NBT variants,
  pre-/post-1.20), scoreboard objectives, titles, boss bars, and a raw
  string for a server's MOTD.
- Supports per-letter color and formatting via the same inline `&`-code
  model Minecraft's own legacy color codes use: `&0`&ndash;`&9`/`&a`&ndash;`&f`
  for the 16 standard colors, `&l` bold, `&o` italic, `&n` underline, `&m`
  strikethrough, `&r` reset (a color code also resets active styles, same
  as vanilla). This needed no changes to the resource pack at all &mdash;
  bitmap-provider glyphs are tinted by the component's color exactly like
  ordinary text, and italic/underline/strikethrough are pure rendering
  flags with no effect on glyph advance. Obfuscated (`&k`) is deliberately
  **not** supported: real obfuscation randomly swaps the displayed glyph
  every tick, which would scramble the pack's carefully-tuned negative
  advances. Any `&k` in the input is silently dropped with a warning
  rather than passed through.
- The canvas preview is a direct simulation from the shape data (draws
  the intended pixel grid straight away) &mdash; it is NOT a replica of
  Minecraft's actual font renderer, so treat it as "this is the picture
  the pack is built to reproduce," not a pixel-exact screenshot
  emulator.

## Skin face tool (skin.html) &mdash; 1.16+ only

Fetches a player's actual skin by username or UUID and renders their 8&times;8
head as real-color pixel-font text: one colored text component per visible
pixel, drawn on rows 4&ndash;11 of the same 12-row glyph atlas (normal cap
height down to one pixel below the baseline, so it sits at normal-text
height). Generates both a "without hat" version (just the base face) and a
"with hat" version (the second-layer overlay alpha-composited over the base
and flattened to one opaque color per pixel first, since Minecraft's text
`color` field has no alpha channel).

**Why 1.16+ only, no exceptions:** accurate per-pixel skin colors need
Minecraft's hex text color (`"color":"#RRGGBB"`), added in 1.16 (20w17a).
Before that, text components only support the 16 named colors, so there's
no way to render arbitrary RGB values as text at all &mdash; not a
degraded fallback, just out of scope. The codepoints themselves
(`U+F0A0`&ndash;`U+F0B0`) are unchanged from the main converter and work
with either pack, since the mechanism difference between `modern` and
`legacy` is purely internal to each pack's `default.json` (bitmap-trick vs.
space provider) and never shows up in the generated codepoint string.

**Data source:** skins are fetched from
[crafthead.net](https://crafthead.net), a long-running, open-source
([nodecraft/crafthead](https://github.com/nodecraft/crafthead)),
CORS-enabled Minecraft avatar service that resolves a username to a UUID
and the real skin texture server-side and hands back the raw skin PNG.
This is *not* calling Mojang's API directly: `api.mojang.com` and
`sessionserver.mojang.com` are documented to not set
`Access-Control-Allow-Origin`, so a static page can't call them from the
browser and then read pixel data back out of the result (the canvas comes
back "tainted" without that header, and `getImageData` throws). Verified
by reading crafthead's own source
(`src/worker/index.ts`, `decorateHeaders()`): it unconditionally sets
`Access-Control-Allow-Origin: *` on every response, image endpoints
included, which is exactly what's needed here. No Minecraft/Mojang texture
file is bundled anywhere in this page &mdash; the skin PNG is fetched live,
in the visitor's own browser, each time they click Fetch, and nothing is
uploaded or cached by this site.

**Face/hat coordinates:** standard 64&times;64 skin layout, confirmed
against an independent skin-format reference &mdash; base head front face
at `(8,8)`&ndash;`(16,16)`, hat overlay front face at `(40,8)`&ndash;`(48,16)`,
both 8&times;8. Legacy 64&times;32 skins (no second layer at all) are
detected by image height and the "with hat" version just falls back to
being identical to the hatless one, with a note shown in the UI.

## Drawing tool (draw.html)

A one-bit, 8&times;8 pencil/eraser grid. Click and drag to paint (pencil turns a
pixel on, eraser turns it off; a Clear button resets the whole grid). The
grid is converted with the exact same `buildCodepointString` column-bitmask
builder the main converter uses for every typed character &mdash; it just
gets a hand-drawn shape instead of a `shapes.json` lookup, so there's no
color, no formatting, and no fetch involved at all.

**Row placement:** the shape sits on rows 3&ndash;10 of the 12-row glyph
atlas &mdash; 3 blank rows above it, 1 blank row below &mdash; the same
general vertical slot the skin-face tool's player heads occupy (that tool
uses rows 4&ndash;11; this one is offset by one row to match what was asked
for here specifically). The preview panel renders the full 12-row space so
you can see the placement directly, not just the 8&times;8 editing grid.

**Blank columns:** a fully blank column that has a lit column somewhere to
its right still gets drawn as a skip (so later columns keep their correct
horizontal position) &mdash; it just isn't drawn as any visible pixels. Only
*trailing* blank columns (everything after the last column that has
anything in it) are dropped entirely, same trimming convention the skin
tool uses.

**Output:** since the whole shape collapses to one self-contained text run
(no per-pixel color to track), it reuses chat/sign/scoreboard/title/boss
bar/MOTD generation exactly like typing one very wide "character" into the
main converter would &mdash; the sign output only ever needs the sign's
first line, since the row-stacking trick already encodes all 8 rows
vertically within that one line (the skin tool splits its sign output
across physical lines instead, which is a design specific to needing a
different color per row of pixels, not a requirement of the sign format
itself).

## Known caveats

- Sign line-wrapping uses an estimated pixel-width budget computed
  from our own glyph-advance math, which is exact for anything our shape
  database covers, but an approximation for other glyphs
  (spaces/unsupported characters have an assumed width). If a wrapped
  line looks subtly off in-game, adjust the width field and reconvert.
- The MOTD output is confirmed working in-game: it's a plain string (no
  JSON text component support in `server.properties`), and the
  server-list-ping path transmits it intact and renders it through the
  overridden default font on a client with the pack installed. On a
  client without the pack, those same codepoints just show as
  blank/placeholder glyphs in the server list instead &mdash; harmless,
  but worth knowing if you're mixing in plain readable text (via a
  literal line break) that you want legible to everyone regardless of
  whether they have the pack yet.
- Scoreboard objective display name length limits are server/version
  dependent and not enforced here.
