/* Pixel Font Skin Face Tool
 * Fetches a player's skin from crafthead.net (CORS-enabled - verified by
 * reading its source: it sets Access-Control-Allow-Origin: * on every
 * response, https://github.com/nodecraft/crafthead/blob/main/src/worker/index.ts),
 * crops the 8x8 face (and, if present, the second-layer "hat" box),
 * flattens the hat over the base with ordinary canvas alpha compositing,
 * and emits one colored text component per visible pixel using the same
 * row/retreat codepoints (U+F0A0-U+F0B0) and the same shared.js output
 * generators as the main text converter. 1.16+ only - hex text color
 * ("color":"#RRGGBB") doesn't exist before that.
 */

const ALPHA_THRESHOLD = 16; // out of 255; below this, a pixel counts as "not there"
const FACE_SIZE = 8;

function $(id) { return document.getElementById(id); }

function hex2(n) { return n.toString(16).padStart(2, "0"); }
function pixelHex(r, g, b) { return "#" + hex2(r) + hex2(g) + hex2(b); }

/** Load an image cross-origin so its pixels can be read back via canvas. */
function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Couldn't load the skin image (bad username/UUID, or crafthead is down)."));
    img.src = url;
  });
}

/** Draws `img`'s [sx,sy,8,8] region onto a fresh 8x8 canvas and returns its ImageData. */
function cropTo8x8(img, sx, sy) {
  const c = document.createElement("canvas");
  c.width = FACE_SIZE;
  c.height = FACE_SIZE;
  const ctx = c.getContext("2d");
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(img, sx, sy, FACE_SIZE, FACE_SIZE, 0, 0, FACE_SIZE, FACE_SIZE);
  return ctx.getImageData(0, 0, FACE_SIZE, FACE_SIZE);
}

/** Composites `overlay` ImageData on top of `base` ImageData (ordinary
 * alpha-over compositing, via canvas - so it's the browser's own
 * premultiplied-alpha-correct blend, not a hand-rolled approximation) and
 * returns the flattened ImageData. */
function compositeOver(base, overlay) {
  const c = document.createElement("canvas");
  c.width = FACE_SIZE;
  c.height = FACE_SIZE;
  const ctx = c.getContext("2d");
  ctx.imageSmoothingEnabled = false;
  const baseCanvas = document.createElement("canvas");
  baseCanvas.width = FACE_SIZE; baseCanvas.height = FACE_SIZE;
  baseCanvas.getContext("2d").putImageData(base, 0, 0);
  ctx.drawImage(baseCanvas, 0, 0);
  const overlayCanvas = document.createElement("canvas");
  overlayCanvas.width = FACE_SIZE; overlayCanvas.height = FACE_SIZE;
  overlayCanvas.getContext("2d").putImageData(overlay, 0, 0);
  ctx.drawImage(overlayCanvas, 0, 0); // default "source-over" - alpha blend
  return ctx.getImageData(0, 0, FACE_SIZE, FACE_SIZE);
}

/** grid[y][x] = [r,g,b,a], from an 8x8 ImageData. */
function toGrid(imgData) {
  const grid = [];
  for (let y = 0; y < FACE_SIZE; y++) {
    const row = [];
    for (let x = 0; x < FACE_SIZE; x++) {
      const i = (y * FACE_SIZE + x) * 4;
      row.push([imgData.data[i], imgData.data[i + 1], imgData.data[i + 2], imgData.data[i + 3]]);
    }
    grid.push(row);
  }
  return grid;
}

/**
 * Builds the component array for an 8x8 pixel grid: one text component per
 * visible pixel, using rows 3-10 (U+F0A3-U+F0AA) top-to-bottom and the same
 * inter/intra-column retreat convention as the main shape algorithm
 * (including the blank-interior-column U+F0B0 fix, and trimming trailing
 * blank columns the same way a letter's blank edge columns get trimmed).
 * Raised one pixel from a strict cap-height placement (rows 4-11) per
 * explicit request, for a more vertically-centered look in the 12-row
 * glyph space (3 blank rows above, 1 below, rather than 4 above, 0 below).
 */
function gridToComponents(grid) {
  const columns = []; // columns[x] = [{y, hex}, ...] visible cells top-to-bottom
  for (let x = 0; x < FACE_SIZE; x++) {
    const col = [];
    for (let y = 0; y < FACE_SIZE; y++) {
      const [r, g, b, a] = grid[y][x];
      if (a >= ALPHA_THRESHOLD) col.push({ y, hex: pixelHex(r, g, b) });
    }
    columns.push(col);
  }

  let maxVisibleX = -1;
  for (let x = FACE_SIZE - 1; x >= 0; x--) {
    if (columns[x].length > 0) { maxVisibleX = x; break; }
  }

  const components = [];
  if (maxVisibleX === -1) return components; // fully transparent face - nothing to draw

  for (let x = 0; x <= maxVisibleX; x++) {
    const col = columns[x];
    if (col.length === 0) {
      components.push({ text: COL_SKIP });
      continue;
    }
    col.forEach((cell, i) => {
      const rowCodepoint = ROWS[3 + cell.y]; // rows 3..10 (one pixel higher than cap-height placement)
      let text = rowCodepoint;
      const isLastRowInColumn = i === col.length - 1;
      if (!isLastRowInColumn) {
        text += NB_INTRA;
      } else if (x < maxVisibleX) {
        text += NB_INTER;
      }
      // last visible row of the last visible column: no trailing retreat,
      // same rule as a normal letter's last column (native +2 advance
      // stands, giving the usual inter-character gap).
      components.push({ text, color: cell.hex });
    });
  }
  return components;
}

/* ---------------- Preview canvases ---------------- */

function drawGridPreview(canvas, grid) {
  const zoom = 16;
  canvas.width = FACE_SIZE * zoom;
  canvas.height = FACE_SIZE * zoom;
  const ctx = canvas.getContext("2d");
  for (let y = 0; y < FACE_SIZE; y++) {
    for (let x = 0; x < FACE_SIZE; x++) {
      const [r, g, b, a] = grid[y][x];
      if (a < ALPHA_THRESHOLD) {
        ctx.fillStyle = "#000";
        ctx.fillRect(x * zoom, y * zoom, zoom, zoom);
        continue;
      }
      ctx.fillStyle = `rgba(${r},${g},${b},${a / 255})`;
      ctx.fillRect(x * zoom, y * zoom, zoom, zoom);
    }
  }
}

/* ---------------- Sign output (2 signs, 4 rows each, "with hat") -------- */

function genSkinSign(grid) {
  // Each sign line draws 4 rows of the 8x8 face as its own mini component
  // run (same per-pixel-component approach as gridToComponents, but scoped
  // to a 4-row band so it fits a sign's 4 lines).
  function bandComponents(rowStart) {
    const lines = [];
    for (let dy = 0; dy < 4; dy++) {
      const y = rowStart + dy;
      const line = [];
      let lastVisibleX = -1;
      for (let x = FACE_SIZE - 1; x >= 0; x--) {
        if (grid[y][x][3] >= ALPHA_THRESHOLD) { lastVisibleX = x; break; }
      }
      for (let x = 0; x <= lastVisibleX; x++) {
        const [r, g, b, a] = grid[y][x];
        if (a < ALPHA_THRESHOLD) {
          line.push({ text: x < lastVisibleX ? COL_SKIP : "" });
        } else {
          line.push({ text: ROWS[4] + (x < lastVisibleX ? NB_INTER : ""), color: pixelHex(r, g, b) });
          // ^ a single-row band only ever draws ONE row per column, so we
          // reuse row-slot 4 purely as "a lit pixel at this vertical
          // position in its own line" - the sign line itself provides the
          // vertical separation, not the row codepoint's own ascent.
        }
      }
      lines.push(line);
    }
    return lines;
  }
  const topHalf = bandComponents(0);
  const bottomHalf = bandComponents(4);
  const signTop = genSign(topHalf, "new");
  const signBottom = genSign(bottomHalf, "new");
  return `# Top half (rows 1-4):\n${signTop}\n\n# Bottom half (rows 5-8):\n${signBottom}`;
}

/* ---------------- Main flow ---------------- */

let currentHatless = null;
let currentHat = null;
let hasHatLayer = false;

async function fetchAndRender() {
  const name = $("input-username").value.trim();
  const status = $("fetch-status");
  if (!name) { status.textContent = "Type a username or UUID first."; return; }
  status.textContent = "Fetching\u2026";
  $("preview-panel").style.display = "none";
  $("output-panel").style.display = "none";

  try {
    const url = `https://crafthead.net/skin/${encodeURIComponent(name)}`;
    const img = await loadImage(url);
    hasHatLayer = img.naturalHeight >= 64;

    const baseData = cropTo8x8(img, 8, 8);
    currentHatless = toGrid(baseData);

    if (hasHatLayer) {
      const hatData = cropTo8x8(img, 40, 8);
      const composited = compositeOver(baseData, hatData);
      currentHat = toGrid(composited);
      $("hat-note").textContent = "The second-layer \"hat\" box (x=40\u201347, y=8\u201315) " +
        "alpha-composited over the base face, then flattened to one opaque color per pixel " +
        "(Minecraft's text color field has no alpha channel, so this has to happen before " +
        "conversion, not at render time).";
    } else {
      currentHat = currentHatless;
      $("hat-note").textContent = "This skin is a legacy 64\u00d732 texture with no second " +
        "layer at all, so there's no hat data to composite - this is identical to the " +
        "hatless version.";
    }

    drawGridPreview($("canvas-hatless"), currentHatless);
    drawGridPreview($("canvas-hat"), currentHat);
    $("preview-panel").style.display = "";

    const compHatless = gridToComponents(currentHatless);
    const compHat = gridToComponents(currentHat);

    $("out-chat-hatless").value = genChat(compHatless.length ? compHatless : [{ text: "" }]);
    $("out-chat-hat").value = genChat(compHat.length ? compHat : [{ text: "" }]);
    $("out-sign").value = genSkinSign(currentHat);
    $("out-title").value = genTitle(compHat.length ? compHat : [{ text: "" }]);
    $("out-bossbar").value = genBossbar(compHat.length ? compHat : [{ text: "" }]);
    $("out-scoreboard").value = genScoreboard(compHat.length ? compHat : [{ text: "" }]);
    $("output-panel").style.display = "";

    status.textContent = `Loaded ${img.naturalWidth}\u00d7${img.naturalHeight} skin for "${name}".`;
  } catch (e) {
    status.textContent = "Error: " + e.message;
  }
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
  document.querySelectorAll(".copy-btn[data-target]").forEach(btn => {
    btn.addEventListener("click", async () => {
      const target = $(btn.dataset.target);
      try {
        await navigator.clipboard.writeText(target.value);
      } catch (e) {
        target.select();
        document.execCommand("copy");
      }
      const original = btn.textContent;
      btn.textContent = "Copied!";
      setTimeout(() => { btn.textContent = original; }, 1200);
    });
  });
}

(function init() {
  wireTabs();
  wireCopyButtons();
  wireNavTooltips();
  $("btn-fetch").addEventListener("click", fetchAndRender);
  $("input-username").addEventListener("keydown", (e) => { if (e.key === "Enter") fetchAndRender(); });
})();
