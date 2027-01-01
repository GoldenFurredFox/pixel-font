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
