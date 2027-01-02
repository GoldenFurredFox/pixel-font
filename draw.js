/* Pixel Font Drawing Tool
 * A hand-drawn shape, converted with the same per-pixel-color component
 * builder (shared.js's colorGridToComponents/buildColorCodepointString) the
 * skin-face tool uses - the only difference is the shape comes from a
 * pencil/eraser grid instead of an uploaded skin image.
 *
 * Full 12x12 canvas: 12 columns wide, and all 12 rows of the glyph space
 * (indices 0-11) are drawable - no reserved margin rows, unlike the
 * skin-face tool's fixed rows 3-10. Local row y maps straight to ROWS[y].
 *
 * Each grid cell is either null (blank) or {hex, field}: `hex` is the exact
 * "#rrggbb" to paint it on screen, and `field` is what its JSON "color"
 * should hold - a legacy name when the pixel was drawn from the pre-1.16
 * palette, or a hex string when drawn in full-hex mode. The two can be
 * freely mixed across pixels (and strokes): each pixel remembers the mode
 * active when it was drawn, not a single mode for the whole shape.
 */

const GRID_COLS = 12;
const GRID_ROWS = 12;
const EDIT_ZOOM = 28;
const PREVIEW_ZOOM = 6;

let grid = Array.from({ length: GRID_ROWS }, () => Array(GRID_COLS).fill(null));
let currentTool = "pencil";
let isPainting = false;

// Advanced: pencil color. paletteMode is "legacy" (pre-1.16, 16 fixed
// colors) or "hex" (post-1.16, arbitrary color). pencilLegacyCode is one of
// "0".."9"/"a".."f"; pencilHex is used only in hex mode.
let paletteMode = "legacy";
let pencilLegacyCode = "f";
let pencilHex = "#ffffff";

function $(id) { return document.getElementById(id); }

/** The {hex, field} the pencil currently paints with, per paletteMode. */
function currentPencilCell() {
  if (paletteMode === "legacy") {
    const name = COLOR_NAMES[pencilLegacyCode];
    return { hex: COLOR_HEX[name], field: name };
  }
  return { hex: pencilHex, field: pencilHex };
}

/* ---------------- Grid -> visible column range ---------------- */

/** The first and last columns (inclusive) with any lit pixel, or null if the
 * grid is entirely blank. Both leading and trailing all-blank columns are
 * dropped entirely (rather than leading ones being drawn as skips) so the
 * shape's output is always flush, no matter where on the edit grid it was
 * drawn - only the shape itself, not its position in the 12x12 canvas, is
 * meaningful here. colorGridToComponents/buildColorCodepointString (shared.js)
 * do this same trim internally for the actual output; this is only for
 * sizing/drawing the preview canvas to match. */
function visibleColumnRange() {
  let minVisibleX = -1, maxVisibleX = -1;
  for (let x = 0; x < GRID_COLS; x++) {
    for (let y = 0; y < GRID_ROWS; y++) {
      if (grid[y][x]) { minVisibleX = x; break; }
    }
    if (minVisibleX !== -1) break;
  }
  if (minVisibleX === -1) return null;
  for (let x = GRID_COLS - 1; x >= 0; x--) {
    for (let y = 0; y < GRID_ROWS; y++) {
      if (grid[y][x]) { maxVisibleX = x; break; }
    }
    if (maxVisibleX !== -1) break;
  }
  return { minVisibleX, maxVisibleX };
}

/* ---------------- Editing canvas ---------------- */

function drawEditor() {
  const canvas = $("canvas-edit");
  canvas.width = GRID_COLS * EDIT_ZOOM;
  canvas.height = GRID_ROWS * EDIT_ZOOM;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (let y = 0; y < GRID_ROWS; y++) {
    for (let x = 0; x < GRID_COLS; x++) {
      const cell = grid[y][x];
      if (cell) {
        ctx.fillStyle = cell.hex;
        ctx.fillRect(x * EDIT_ZOOM, y * EDIT_ZOOM, EDIT_ZOOM, EDIT_ZOOM);
      }
    }
  }
  ctx.strokeStyle = "#3c3f48";
  ctx.lineWidth = 1;
  for (let i = 0; i <= GRID_COLS; i++) {
    ctx.beginPath();
    ctx.moveTo(i * EDIT_ZOOM + 0.5, 0);
    ctx.lineTo(i * EDIT_ZOOM + 0.5, canvas.height);
    ctx.stroke();
  }
  for (let i = 0; i <= GRID_ROWS; i++) {
    ctx.beginPath();
    ctx.moveTo(0, i * EDIT_ZOOM + 0.5);
    ctx.lineTo(canvas.width, i * EDIT_ZOOM + 0.5);
    ctx.stroke();
  }
}

function cellFromEvent(evt) {
  const canvas = $("canvas-edit");
  const rect = canvas.getBoundingClientRect();
  const scaleX = canvas.width / rect.width;
  const scaleY = canvas.height / rect.height;
  const px = (evt.clientX - rect.left) * scaleX;
  const py = (evt.clientY - rect.top) * scaleY;
  const x = Math.floor(px / EDIT_ZOOM);
  const y = Math.floor(py / EDIT_ZOOM);
  if (x < 0 || x >= GRID_COLS || y < 0 || y >= GRID_ROWS) return null;
  return { x, y };
}

function paintAt(evt) {
  const cell = cellFromEvent(evt);
  if (!cell) return;
  const existing = grid[cell.y][cell.x];
  const next = currentTool === "pencil" ? currentPencilCell() : null;
  const changed = next === null
    ? existing !== null
    : !existing || existing.hex !== next.hex || existing.field !== next.field;
  if (changed) {
    grid[cell.y][cell.x] = next;
    update();
  }
}

function wireEditor() {
  const canvas = $("canvas-edit");
  canvas.addEventListener("mousedown", (e) => { isPainting = true; paintAt(e); });
  canvas.addEventListener("mousemove", (e) => { if (isPainting) paintAt(e); });
  window.addEventListener("mouseup", () => { isPainting = false; });
  canvas.addEventListener("mouseleave", () => { /* keep painting state; mouseup on window ends it */ });
}

function wireTools() {
  document.querySelectorAll(".tool-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tool-btn").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      currentTool = btn.dataset.tool;
    });
  });
  $("btn-clear").addEventListener("click", () => {
    grid = Array.from({ length: GRID_ROWS }, () => Array(GRID_COLS).fill(null));
    update();
  });
}

/** Wires the Advanced panel: palette-mode switch, the 16 legacy swatches,
 * and the hex color input. Purely sets pencil state for future strokes -
 * never touches already-drawn pixels (see the module comment above). */
function wireAdvanced() {
  const modeSelect = $("opt-palette-mode");
  const legacyRow = $("legacy-palette-row");
  const hexRow = $("hex-palette-row");
  modeSelect.addEventListener("change", () => {
    paletteMode = modeSelect.value;
    legacyRow.classList.toggle("hidden", paletteMode !== "legacy");
    hexRow.classList.toggle("hidden", paletteMode !== "hex");
  });
  document.querySelectorAll(".color-swatch[data-code]").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".color-swatch[data-code]").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      pencilLegacyCode = btn.dataset.code;
    });
  });
  $("opt-pencil-hex").addEventListener("input", () => {
    pencilHex = $("opt-pencil-hex").value;
  });
}

/* ---------------- Preview (full 12-row context) ---------------- */

function drawPreview() {
  const canvas = $("canvas-preview");
  const range = visibleColumnRange();
  const widthCols = range ? (range.maxVisibleX - range.minVisibleX + 1) : 1;
  canvas.width = widthCols * PREVIEW_ZOOM;
  canvas.height = 14 * PREVIEW_ZOOM; // 12 rows + a little headroom, same as the main tool
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (!range) return;
  for (let x = range.minVisibleX; x <= range.maxVisibleX; x++) {
    for (let y = 0; y < GRID_ROWS; y++) {
      const cell = grid[y][x];
      if (cell) {
        ctx.fillStyle = cell.hex;
        ctx.fillRect((x - range.minVisibleX) * PREVIEW_ZOOM, y * PREVIEW_ZOOM, PREVIEW_ZOOM, PREVIEW_ZOOM);
      }
    }
  }
}

/* ---------------- Output ---------------- */

function update() {
  drawEditor();
  drawPreview();

  const components = colorGridToComponents(grid, GRID_ROWS, GRID_COLS, 0);
  const safeComponents = components.length ? components : [{ text: "" }];
  $("out-chat").value = genChat(safeComponents);
  $("out-sign-new").value = genSign([safeComponents], "new");
  $("out-sign-old").value = genSign([safeComponents], "old");
  $("out-scoreboard").value = genScoreboard(safeComponents);
  $("out-title").value = genTitle(safeComponents);
  $("out-bossbar").value = genBossbar(safeComponents);
  $("out-motd").value = buildColorCodepointString(grid, GRID_ROWS, GRID_COLS, 0);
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
      btn.classList.add("copied");
      const original = btn.textContent;
      btn.textContent = "Copied!";
      setTimeout(() => { btn.classList.remove("copied"); btn.textContent = original; }, 1200);
    });
  });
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

(function init() {
  wireEditor();
  wireTools();
  wireAdvanced();
  wireCopyButtons();
  wireTabs();
  wireNavTooltips();
  update();
})();
