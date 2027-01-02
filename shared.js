/* Shared constants and Minecraft command generators used by both the main
 * text converter (app.js) and the skin-face tool (skin.js). Load this
 * script before either of those.
 */

const ROWS = [];
for (let i = 0; i < 12; i++) ROWS.push(String.fromCodePoint(0xF0A0 + i));
const NB_INTER = "\uF0AC"; // -1
const NB_INTRA = "\uF0AD"; // -2
const B_INTER  = "\uF0AE"; // -3
const B_INTRA  = "\uF0AF"; // -4
const COL_SKIP = "\uF0B0"; // +1, for blank interior columns

/* ---------------- Legacy color tables ---------------- */
/* Shared by app.js (&-code parsing/preview/MOTD) and motd-image.js (nearest-
 * legacy-color matching for pre-1.16-safe MOTD drawings). */

const COLOR_NAMES = {
  "0": "black", "1": "dark_blue", "2": "dark_green", "3": "dark_aqua",
  "4": "dark_red", "5": "dark_purple", "6": "gold", "7": "gray",
  "8": "dark_gray", "9": "blue", "a": "green", "b": "aqua",
  "c": "red", "d": "light_purple", "e": "yellow", "f": "white",
};
const LEGACY_COLOR_CODE = Object.fromEntries(Object.entries(COLOR_NAMES).map(([k, v]) => [v, k]));
const COLOR_HEX = {
  black: "#000000", dark_blue: "#0000AA", dark_green: "#00AA00", dark_aqua: "#00AAAA",
  dark_red: "#AA0000", dark_purple: "#AA00AA", gold: "#FFAA00", gray: "#AAAAAA",
  dark_gray: "#555555", blue: "#5555FF", green: "#55FF55", aqua: "#55FFFF",
  red: "#FF5555", light_purple: "#FF55FF", yellow: "#FFFF55", white: "#FFFFFF",
};

/** Nearest of the 16 standard Minecraft colors to an arbitrary RGB triple,
 *  by simple squared Euclidean distance in RGB space. Used where a full-color
 *  source (an uploaded image, say) has to be approximated down to the legacy
 *  palette; not needed where a color was already picked directly from that
 *  palette (an exact match already exists - see HEX_TO_LEGACY_NAME below). */
function nearestLegacyColorName(r, g, b) {
  let bestName = null;
  let bestDist = Infinity;
  for (const [name, hex] of Object.entries(COLOR_HEX)) {
    const cr = parseInt(hex.slice(1, 3), 16);
    const cg = parseInt(hex.slice(3, 5), 16);
    const cb = parseInt(hex.slice(5, 7), 16);
    const dist = (r - cr) ** 2 + (g - cg) ** 2 + (b - cb) ** 2;
    if (dist < bestDist) {
      bestDist = dist;
      bestName = name;
    }
  }
  return bestName;
}

/** Exact hex -> legacy name lookup, for a color known to already be one of
 *  the 16 (e.g. picked directly from the legacy palette) - no "nearest"
 *  approximation or its rounding error involved. */
const HEX_TO_LEGACY_NAME = Object.fromEntries(
  Object.entries(COLOR_HEX).map(([name, hex]) => [hex.toLowerCase(), name])
);

/** Minecraft's 1.16+ extended hex-color legacy code: \u00a7x followed by six
 *  \u00a7<hexdigit> pairs, one per digit of the RRGGBB hex string. */
function trueColorCode(r, g, b) {
  const hex = ((r << 16) | (g << 8) | b).toString(16).padStart(6, "0");
  let out = "\u00a7x";
  for (const digit of hex) out += "\u00a7" + digit;
  return out;
}

function legacyColorCode(r, g, b) {
  const name = nearestLegacyColorName(r, g, b);
  return "\u00a7" + LEGACY_COLOR_CODE[name];
}

/* ---------------- Column-shape helpers ---------------- */
/* Shared by app.js (per-character shapes.json lookups) and draw.js
 * (user-drawn 8x8 shapes) - anything that reduces to "a bitmask of lit
 * rows per column" can use these. */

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

/* ---------------- Per-pixel-color grid helpers ---------------- */
/* Shared by skin.js (a player's 8x8 face, rows 3-10) and draw.js (the full
 * 12x12 drawing grid, rows 0-11): anything that reduces to "a grid of
 * per-pixel colors (or blank)" can use these, not just a single flat color
 * for the whole shape - each lit pixel gets its own component/color code,
 * using the same overlapping row-stacking trick as everywhere else.
 *
 * grid[y][x] is either null/falsy (blank) or, for a lit pixel, an object
 * {hex, field}: `hex` is a plain "#rrggbb" string (for rendering and for the
 * raw-text §-code builder below); `field` is whatever value that pixel's
 * JSON "color" property should hold - a legacy name ("white") if it was
 * drawn from the legacy palette, or a hex string if drawn in full-hex mode.
 * Keeping both per pixel (rather than one global mode) means a shape can
 * freely mix legacy- and hex-drawn pixels and each still renders/exports
 * correctly on its own terms. */

function colorGridToComponents(grid, rows, cols, rowOffset) {
  const columns = [];
  for (let x = 0; x < cols; x++) {
    const col = [];
    for (let y = 0; y < rows; y++) {
      const cell = grid[y][x];
      if (cell) col.push({ y, ...cell });
    }
    columns.push(col);
  }

  let minVisibleX = -1, maxVisibleX = -1;
  for (let x = 0; x < cols; x++) { if (columns[x].length) { minVisibleX = x; break; } }
  if (minVisibleX === -1) return [];
  for (let x = cols - 1; x >= 0; x--) { if (columns[x].length) { maxVisibleX = x; break; } }

  const components = [];
  for (let x = minVisibleX; x <= maxVisibleX; x++) {
    const col = columns[x];
    if (col.length === 0) {
      components.push({ text: COL_SKIP });
      continue;
    }
    col.forEach((cell, i) => {
      const rowCodepoint = ROWS[rowOffset + cell.y];
      let text = rowCodepoint;
      const isLastRowInColumn = i === col.length - 1;
      if (!isLastRowInColumn) {
        text += NB_INTRA;
      } else if (x < maxVisibleX) {
        text += NB_INTER;
      }
      components.push({ text, color: cell.field });
    });
  }
  return components;
}

/** Same trimmed-column walk as colorGridToComponents, but emits one flat
 *  string with inline §-color codes instead of a components array - for
 *  contexts (MOTD's server.properties value) that take raw legacy-formatted
 *  text rather than JSON text components. A pixel's own `field` decides its
 *  code: a legacy name uses the single-character §-code, a hex string uses
 *  the 1.16+ \u00a7x true-color sequence - so, like colorGridToComponents, a
 *  shape mixing legacy- and hex-drawn pixels still comes out correct. */
function buildColorCodepointString(grid, rows, cols, rowOffset) {
  const columns = [];
  for (let x = 0; x < cols; x++) {
    const col = [];
    for (let y = 0; y < rows; y++) {
      const cell = grid[y][x];
      if (cell) col.push({ y, ...cell });
    }
    columns.push(col);
  }

  let minVisibleX = -1, maxVisibleX = -1;
  for (let x = 0; x < cols; x++) { if (columns[x].length) { minVisibleX = x; break; } }
  if (minVisibleX === -1) return "";
  for (let x = cols - 1; x >= 0; x--) { if (columns[x].length) { maxVisibleX = x; break; } }

  let out = "";
  let lastColorKey = null;
  for (let x = minVisibleX; x <= maxVisibleX; x++) {
    const col = columns[x];
    if (col.length === 0) {
      if (x < maxVisibleX) out += COL_SKIP;
      continue;
    }
    col.forEach((cell, i) => {
      const colorKey = cell.field;
      if (colorKey !== lastColorKey) {
        if (String(cell.field).startsWith("#")) {
          const hex = cell.hex.replace("#", "");
          out += trueColorCode(parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16));
        } else {
          out += "\u00a7" + LEGACY_COLOR_CODE[cell.field];
        }
        lastColorKey = colorKey;
      }
      out += ROWS[rowOffset + cell.y];
      const isLastRowInColumn = i === col.length - 1;
      if (!isLastRowInColumn) out += NB_INTRA;
      else if (x < maxVisibleX) out += NB_INTER;
    });
  }
  return out;
}

/* ---------------- Output generators ---------------- */
/* Each takes a components array (an array of {text, color?, bold?, ...}
 * Minecraft text-component objects) and wraps it in the right command. */

function genChat(components) {
  return "/tellraw @s " + JSON.stringify(components);
}

function genSign(lineComponents, variant) {
  const padded = lineComponents.slice(0, 4);
  while (padded.length < 4) padded.push([{ text: "" }]);
  if (variant === "new") {
    const messages = padded.map(c => JSON.stringify(c));
    return `/give @s oak_sign[minecraft:lore=[],minecraft:block_entity_data={front_text:{messages:[${messages.join(",")}]}}] 1`;
  } else {
    const tagParts = padded.map((c, i) => `Text${i + 1}:'${JSON.stringify(JSON.stringify(c))}'`);
    return `/give @s oak_sign{BlockEntityTag:{${tagParts.join(",")}}} 1`;
  }
}

function genScoreboard(components) {
  return `/scoreboard objectives add pixelfont dummy ${JSON.stringify(components)}`;
}

function genTitle(components) {
  return `/title @s title ${JSON.stringify(components)}`;
}

function genBossbar(components) {
  return `/bossbar add pixelfont ${JSON.stringify(components)}`;
}


/* ---------------- Nav link tooltip (mouse-following) ---------------- */
/* The nav is identical on every page, so this lives here rather than being
 * duplicated in each page's own script. Any <a> with a data-tooltip
 * attribute gets a small label that follows the cursor while hovered,
 * instead of the browser's slow/fixed-position default title tooltip. */
function wireNavTooltips() {
  const targets = document.querySelectorAll(".page-nav a[data-tooltip]");
  if (targets.length === 0) return;
  const tip = document.createElement("div");
  tip.className = "nav-tooltip";
  document.body.appendChild(tip);
  function move(e) {
    tip.style.left = (e.clientX + 14) + "px";
    tip.style.top = (e.clientY + 18) + "px";
  }
  targets.forEach(a => {
    a.addEventListener("mouseenter", () => {
      tip.textContent = a.dataset.tooltip;
      tip.classList.add("visible");
    });
    a.addEventListener("mousemove", move);
    a.addEventListener("mouseleave", () => {
      tip.classList.remove("visible");
    });
  });
}
