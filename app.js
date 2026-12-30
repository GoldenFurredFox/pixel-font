/* Pixel Font Text Converter
 * Converts plain text (with optional inline &-formatting codes, same model
 * as Minecraft's own legacy color codes) into the overlapping negative-
 * advance codepoint sequence the Pixel Font resource pack renders as
 * pixel-art text. No Minecraft/Mojang texture assets are used here -
 * "shapes.json" only contains derived lit-pixel row/column positions, not
 * image data.
 *
 * ROW/retreat constants and the genChat/genSign/.../genMotd-adjacent output
 * generators live in shared.js (loaded before this file) since skin.js
 * reuses them unchanged.
 */

let SHAPES = null; // loaded from data/shapes.json

async function loadShapes() {
  const res = await fetch("data/shapes.json");
  SHAPES = await res.json();
}

function maskToRows(mask) {
  const out = [];
  for (let y = 0; y < 12; y++) if ((mask >> y) & 1) out.push(y);
  return out;
}

/** cols: array of int bitmasks (already trimmed of trailing blank columns). */
function buildCodepointString(cols, bold) {
  const maxx = cols.length - 1;
  if (maxx < 0) return "";
  const intra = bold ? B_INTRA : NB_INTRA;
  const inter = bold ? B_INTER : NB_INTER;
  let out = "";
  for (let x = 0; x <= maxx; x++) {
    const lit = maskToRows(cols[x]);
    if (lit.length > 0) {
      out += lit.map(y => ROWS[y]).join(intra);
      if (x < maxx) out += inter;
      else if (bold) out += NB_INTER;
    } else if (x < maxx) {
      out += COL_SKIP;
    }
  }
  return out;
}

/** Escape every char outside printable ASCII as \uXXXX (lowercase hex, zero-padded to
 * 4 digits) - e.g. the section sign becomes \u00a7. Printable ASCII passes through literally. */
function toEscapedAscii(str) {
  let out = "";
  for (const ch of str) {
    const cp = ch.codePointAt(0);
    if (cp >= 0x20 && cp <= 0x7e) {
      out += ch;
    } else {
      out += "\\u" + cp.toString(16).padStart(4, "0");
    }
  }
  return out;
}

/** Width in game-pixels this shape will advance (before the next character). */
function shapeWidth(cols, bold) {
  return cols.length + (bold ? 2 : 1);
}

const FALLBACK_WIDTH = { normal: 6, bold: 7 };
const SPACE_WIDTH = { normal: 4, bold: 5 };

/**
 * Look up a single character.
 * Returns { cols, hasEraChoice, changed } or null if there is no shape data
 * at all (character passes through literally in the output).
 */
function lookupChar(ch, era) {
  const code = ch.codePointAt(0).toString(16).padStart(4, "0");
  const entry = SHAPES[code];
  if (!entry) return null;
  if (entry.same) {
    return { cols: entry.same, hasEraChoice: false, changed: false };
  }
  const hasEraChoice = !!(entry.old && entry.new);
  const chosen = entry[era] || entry.old || entry.new;
  return { cols: chosen, hasEraChoice, changed: hasEraChoice };
}

/* ---------------- Legacy formatting-code parsing ---------------- */
/* Same model Minecraft itself uses: & (shown to the user instead of the
 * real section-sign, so it's easy to type) followed by one code character.
 * A color code (0-9a-f) sets the color AND resets bold/italic/underlined/
 * strikethrough to off, exactly like vanilla. A style code (l/o/n/m) turns
 * that one style on without touching anything else. r resets everything.
 * k (obfuscated) is deliberately NOT supported - see project notes - any
 * &k in the input is consumed (so it doesn't leak into the output as
 * literal text) but has no effect, and is reported as a warning.
 */

const COLOR_NAMES = {
  "0": "black", "1": "dark_blue", "2": "dark_green", "3": "dark_aqua",
  "4": "dark_red", "5": "dark_purple", "6": "gold", "7": "gray",
  "8": "dark_gray", "9": "blue", "a": "green", "b": "aqua",
  "c": "red", "d": "light_purple", "e": "yellow", "f": "white",
};
const STYLE_CODES = { l: "bold", o: "italic", n: "underlined", m: "strikethrough" };

function freshState() {
  return { color: null, bold: false, italic: false, underlined: false, strikethrough: false };
}

/**
 * Tokenize input text into a flat list of tokens:
 *   { type: "char", ch, state }
 *   { type: "space", state }
 *   { type: "break" }   (a literal newline the user typed - a forced line break)
 * &-codes are consumed as state transitions and never appear as tokens.
 * `defaults` seeds the starting state (from the UI's default-style checkboxes).
 */
function tokenize(text, defaults) {
  const tokens = [];
  let state = { ...defaults };
  const obfuscateWarns = { count: 0 };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "&" && i + 1 < text.length) {
      const code = text[i + 1].toLowerCase();
      if (COLOR_NAMES[code]) {
        state = { color: COLOR_NAMES[code], bold: false, italic: false, underlined: false, strikethrough: false };
        i++;
        continue;
      }
      if (STYLE_CODES[code]) {
        state = { ...state, [STYLE_CODES[code]]: true };
        i++;
        continue;
      }
      if (code === "r") {
        state = freshState();
        i++;
        continue;
      }
      if (code === "k") {
        obfuscateWarns.count++;
        i++;
        continue; // consumed, no effect - obfuscated formatting isn't supported
      }
      // not a recognized code - "&" passes through literally below
    }
    if (ch === "\n") { tokens.push({ type: "break" }); continue; }
    if (ch === " ") { tokens.push({ type: "space", state }); continue; }
    tokens.push({ type: "char", ch, state });
  }
  tokens.obfuscateCount = obfuscateWarns.count;
  return tokens;
}

function tokenWidth(tok, era) {
  if (tok.type === "break") return 0;
  if (tok.type === "space") return tok.state.bold ? SPACE_WIDTH.bold : SPACE_WIDTH.normal;
  const info = lookupChar(tok.ch, era);
  if (!info) return tok.state.bold ? FALLBACK_WIDTH.bold : FALLBACK_WIDTH.normal;
  return shapeWidth(info.cols, tok.state.bold);
}

function sameFormatting(a, b) {
  return a.color === b.color && a.bold === b.bold && a.italic === b.italic &&
         a.underlined === b.underlined && a.strikethrough === b.strikethrough;
}

/**
 * Build a Minecraft JSON text-component array from a list of tokens
 * (no wrapping - "break" tokens become literal "\n" inside the current run).
 * Also collects warnings (unsupported chars) and the set of "changed"
 * characters actually used (for the era-comparison preview).
 */
function tokensToComponents(tokens, era) {
  const components = [];
  const warnings = [];
  const usedChanged = new Set();
  let runState = null;
  let runText = "";

  function flush() {
    if (runText === "") return;
    const comp = { text: runText };
    if (runState.color) comp.color = runState.color;
    if (runState.bold) comp.bold = true;
    if (runState.italic) comp.italic = true;
    if (runState.underlined) comp.underlined = true;
    if (runState.strikethrough) comp.strikethrough = true;
    components.push(comp);
    runText = "";
  }

  for (const tok of tokens) {
    if (tok.type === "break") { runText += "\n"; continue; }
    const state = tok.state;
    if (runState === null || !sameFormatting(runState, state)) {
      flush();
      runState = state;
    }
    if (tok.type === "space") { runText += " "; continue; }
    const info = lookupChar(tok.ch, era);
    if (!info) {
      runText += tok.ch;
      if (!warnings.includes(tok.ch)) warnings.push(tok.ch);
      continue;
    }
    if (info.changed) usedChanged.add(tok.ch);
    runText += buildCodepointString(info.cols, state.bold);
  }
  flush();
  if (components.length === 0) components.push({ text: "" });
  return { components, warnings, usedChanged };
}

/** Greedy word-wrap a token list into arrays of tokens (one per line). */
function wrapTokens(tokens, widthBudget, era) {
  const lines = [];
  let line = [];
  let lineWidth = 0;
  let pendingSpace = null; // a space token held back until we know the next word fits

  function pushLine() {
    // trim a trailing held-back space
    lines.push(line);
    line = [];
    lineWidth = 0;
    pendingSpace = null;
  }

  // group into words (runs of non-space, non-break tokens) separated by spaces/breaks
  let i = 0;
  while (i < tokens.length) {
    const tok = tokens[i];
    if (tok.type === "break") { pushLine(); i++; continue; }
    if (tok.type === "space") { pendingSpace = tok; i++; continue; }
    // collect one word
    const word = [];
    while (i < tokens.length && tokens[i].type === "char") { word.push(tokens[i]); i++; }
    const wordWidth = word.reduce((s, t) => s + tokenWidth(t, era), 0);
    const spaceWidth = pendingSpace ? tokenWidth(pendingSpace, era) : 0;
    if (line.length > 0 && lineWidth + spaceWidth + wordWidth > widthBudget) {
      pushLine();
      line.push(...word);
      lineWidth = wordWidth;
    } else {
      if (pendingSpace) { line.push(pendingSpace); lineWidth += spaceWidth; }
      line.push(...word);
      lineWidth += wordWidth;
    }
    pendingSpace = null;
    // hard-break a single word that alone exceeds the budget
    while (lineWidth > widthBudget && line.length > 1) {
      let cut = line.length - 1;
      let w = line.reduce((s, t) => s + tokenWidth(t, era), 0);
      while (cut > 1) {
        const head = line.slice(0, cut);
        const hw = head.reduce((s, t) => s + tokenWidth(t, era), 0);
        if (hw <= widthBudget) break;
        cut--;
      }
      lines.push(line.slice(0, cut));
      line = line.slice(cut);
      lineWidth = line.reduce((s, t) => s + tokenWidth(t, era), 0);
    }
  }
  if (line.length > 0 || lines.length === 0) lines.push(line);
  return lines;
}

function chunk(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

/* ---------------- Canvas preview ---------------- */

function drawPreview(canvas, tokens, era) {
  const zoom = 4;
  const ctx = canvas.getContext("2d");
  let cursor = 0;
  const draws = []; // {x, cols, bold, color, underlined, strikethrough}
  let maxCursor = 0;
  for (const tok of tokens) {
    if (tok.type === "break") continue; // preview collapses to one line
    if (tok.type === "space") { cursor += tokenWidth(tok, era); continue; }
    const info = lookupChar(tok.ch, era);
    const bold = tok.state.bold;
    if (!info) { cursor += tokenWidth(tok, era); continue; }
    draws.push({ x: cursor, w: shapeWidth(info.cols, bold), cols: info.cols, bold, state: tok.state });
    cursor += shapeWidth(info.cols, bold);
    maxCursor = Math.max(maxCursor, cursor);
  }
  const widthPx = Math.max(maxCursor, 1) * zoom;
  const heightPx = 14 * zoom; // a little extra headroom for underline/strikethrough
  canvas.width = widthPx;
  canvas.height = heightPx;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, widthPx, heightPx);

  const COLOR_HEX = {
    black: "#000000", dark_blue: "#0000AA", dark_green: "#00AA00", dark_aqua: "#00AAAA",
    dark_red: "#AA0000", dark_purple: "#AA00AA", gold: "#FFAA00", gray: "#AAAAAA",
    dark_gray: "#555555", blue: "#5555FF", green: "#55FF55", aqua: "#55FFFF",
    red: "#FF5555", light_purple: "#FF55FF", yellow: "#FFFF55", white: "#FFFFFF",
  };

  for (const d of draws) {
    ctx.fillStyle = COLOR_HEX[d.state.color] || "#FFFFFF";
    const skew = d.state.italic ? 2 : 0; // crude italic lean, top shifted right
    for (let x = 0; x < d.cols.length; x++) {
      const rows = maskToRows(d.cols[x]);
      for (const y of rows) {
        const w = d.bold ? 2 : 1;
        const lean = skew * (1 - y / 11);
        ctx.fillRect((d.x + x + lean) * zoom, y * zoom, w * zoom, zoom);
      }
    }
    if (d.state.underlined) {
      ctx.fillRect(d.x * zoom, 12 * zoom, d.w * zoom, zoom * 0.6);
    }
    if (d.state.strikethrough) {
      ctx.fillRect(d.x * zoom, 6 * zoom, d.w * zoom, zoom * 0.6);
    }
  }
}

/* ---------------- MOTD (app.js-specific; genChat/genSign/genBookNew/
 * genBookOld/genScoreboard/genTitle/genBossbar live in shared.js) ---------------- */

const LEGACY_COLOR_CODE = Object.fromEntries(Object.entries(COLOR_NAMES).map(([k, v]) => [v, k]));

function genMotd(tokens) {
  // Best-effort legacy-formatted string (section-sign codes). Obfuscation
  // never appears here since it's never in the parsed state to begin with.
  let out = "";
  let state = null;
  for (const tok of tokens) {
    if (tok.type === "break") { out += "\n"; continue; }
    const s = tok.state;
    if (state === null || !sameFormatting(state, s)) {
      out += "\u00a7r";
      if (s.color) out += "\u00a7" + LEGACY_COLOR_CODE[s.color];
      if (s.bold) out += "\u00a7l";
      if (s.italic) out += "\u00a7o";
      if (s.underlined) out += "\u00a7n";
      if (s.strikethrough) out += "\u00a7m";
      state = s;
    }
    if (tok.type === "space") { out += " "; continue; }
    const info = lookupChar(tok.ch, "new");
    out += info ? buildCodepointString(info.cols, s.bold) : tok.ch;
  }
  return out;
}

/* ---------------- UI wiring ---------------- */

function $(id) { return document.getElementById(id); }

function currentDefaults() {
  return {
    color: null,
    bold: $("opt-bold").checked,
    italic: $("opt-italic").checked,
    underlined: $("opt-underline").checked,
    strikethrough: $("opt-strikethrough").checked,
  };
}

function update() {
  const text = $("input-text").value;
  const era = $("opt-era").value;
  const defaults = currentDefaults();
  const tokens = tokenize(text, defaults);

  const { components, warnings, usedChanged } = tokensToComponents(tokens, era);

  // warnings box
  const wbox = $("warning-box");
  const msgs = [];
  if (warnings.length) {
    msgs.push("No shape data for: " + warnings.map(c => `"${c}" (U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4,"0")})`).join(", ") +
      " — passed through as literal text; it'll only render if a merged vanilla font provides it.");
  }
  if (tokens.obfuscateCount) {
    msgs.push(`${tokens.obfuscateCount} &k (obfuscated) code${tokens.obfuscateCount > 1 ? "s" : ""} found and ignored — obfuscated formatting isn't supported, since the scrambling could break the pack's glyph spacing.`);
  }
  if (msgs.length) {
    wbox.classList.remove("hidden");
    wbox.textContent = msgs.join(" ");
  } else {
    wbox.classList.add("hidden");
  }

  // preview
  drawPreview($("canvas-main"), tokens, era);
  const otherEra = era === "new" ? "old" : "new";
  const comparePanel = $("preview-compare");
  if (usedChanged.size > 0) {
    comparePanel.classList.remove("hidden");
    $("preview-compare-label").textContent =
      (otherEra === "new" ? "Current (post-Jappa)" : "Pre-Jappa (1.13)") + ", for comparison";
    drawPreview($("canvas-compare"), tokens, otherEra);
  } else {
    comparePanel.classList.add("hidden");
  }

  // chat
  $("out-chat").value = genChat(components);

  // sign
  const signWidth = parseInt($("sign-width").value, 10) || 90;
  const signLineTokens = wrapTokens(tokens, signWidth, era);
  const signLineComponents = signLineTokens.map(lt => tokensToComponents(lt, era).components);
  const signGroupsNew = chunk(signLineComponents, 4).map(g => genSign(g, "new"));
  const signGroupsOld = chunk(signLineComponents, 4).map(g => genSign(g, "old"));
  $("out-sign-new").value = signGroupsNew.join("\n\n");
  $("out-sign-old").value = signGroupsOld.join("\n\n");

  // book
  const bookWidth = parseInt($("book-width").value, 10) || 114;
  const bookLinesPerPage = parseInt($("book-lines").value, 10) || 14;
  const bookLineTokens = wrapTokens(tokens, bookWidth, era);
  const pageGroups = chunk(bookLineTokens, bookLinesPerPage);
  const pageComponents = pageGroups.map(pageLines => {
    // join a page's lines into one component run-list with "\n" between them
    const merged = [];
    pageLines.forEach((lt, i) => {
      if (i > 0) merged.push({ type: "break" });
      merged.push(...lt);
    });
    return tokensToComponents(merged, era).components;
  });
  $("out-book-new").value = genBookNew(pageComponents);
  $("out-book-old").value = genBookOld(pageComponents);

  // raw codepoint string - only expressible as a single flat string when the whole
  // input is one uniform style (no &-codes, no default-styling checkboxes)
  const rawNote = $("raw-disabled-note");
  const rawContent = $("raw-content");
  const onlyComponent = components.length === 1 ? components[0] : null;
  const isPlainRun = !!onlyComponent && !onlyComponent.color && !onlyComponent.bold &&
    !onlyComponent.italic && !onlyComponent.underlined && !onlyComponent.strikethrough;
  if (isPlainRun) {
    rawNote.classList.add("hidden");
    rawContent.classList.remove("hidden");
    const rawText = onlyComponent.text;
    $("out-raw-codepoints").value = rawText;
    $("out-raw-escaped").value = toEscapedAscii(rawText);
  } else {
    rawNote.classList.remove("hidden");
    rawContent.classList.add("hidden");
    $("out-raw-codepoints").value = "";
    $("out-raw-escaped").value = "";
  }

  // other
  $("out-scoreboard").value = genScoreboard(components);
  $("out-title").value = genTitle(components);
  $("out-bossbar").value = genBossbar(components);
  $("out-motd").value = genMotd(tokens);
}

function wireTabs() {
  document.querySelectorAll(".tab-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab-btn").forEach(b => b.classList.remove("active"));
      document.querySelectorAll(".tab-content").forEach(c => c.classList.remove("active"));
      btn.classList.add("active");
      $("tab-" + btn.dataset.tab).classList.add("active");
    });
  });
}

function wireCopyButtons() {
  document.querySelectorAll(".copy-btn").forEach(btn => {
    btn.addEventListener("click", async () => {
      const target = $(btn.dataset.target);
      try {
        await navigator.clipboard.writeText(target.value);
      } catch (e) {
        target.select();
        document.execCommand("copy");
      }
      btn.classList.add("copied");
      const original = btn.textContent;
      btn.textContent = "Copied!";
      setTimeout(() => { btn.classList.remove("copied"); btn.textContent = original; }, 1200);
    });
  });
}

function wireInputs() {
  ["input-text", "opt-bold", "opt-italic", "opt-underline", "opt-strikethrough", "opt-era",
   "chat-version", "sign-width", "book-width", "book-lines"]
    .forEach(id => {
      const el = $(id);
      el.addEventListener("input", update);
      el.addEventListener("change", update);
    });
}

(async function init() {
  await loadShapes();
  wireTabs();
  wireCopyButtons();
  wireInputs();
  update();
})();
