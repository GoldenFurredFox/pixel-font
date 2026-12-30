/* Pixel Font Drawing Tool
 * A one-bit 8x8 hand-drawn shape, converted with the same column-bitmask
 * codepoint builder (shared.js's buildCodepointString) the main converter
 * uses for every typed character - the only difference is the shape comes
 * from a pencil/eraser grid instead of a shapes.json lookup.
 *
 * Row placement: the 12-row glyph space is indices 0-11. This tool uses
 * rows 3-10 (3 blank rows above, 1 blank row below) - the "normal head"
 * slot the skin-face tool's player heads occupy, per the project's own
 * convention, just centered slightly differently than the skin tool's
 * rows 4-11 to match what was asked for here specifically.
 */

const GRID_SIZE = 8;
const ROW_OFFSET = 3; // local row 0 -> global ROWS[3], local row 7 -> global ROWS[10]
const EDIT_ZOOM = 32;
const PREVIEW_ZOOM = 6;

let grid = Array.from({ length: GRID_SIZE }, () => Array(GRID_SIZE).fill(false));
let currentTool = "pencil";
let isPainting = false;

function $(id) { return document.getElementById(id); }

/* ---------------- Grid -> codepoint string ---------------- */

/** Builds the trimmed column-bitmask array: one entry per column up to (and
 * including) the last column that has any lit pixel; trailing all-blank
 * columns are dropped entirely rather than being drawn as a skip. */
function toCols() {
  let maxVisibleX = -1;
  for (let x = GRID_SIZE - 1; x >= 0; x--) {
    for (let y = 0; y < GRID_SIZE; y++) {
      if (grid[y][x]) { maxVisibleX = x; break; }
    }
    if (maxVisibleX !== -1) break;
  }
  if (maxVisibleX === -1) return [];
  const cols = [];
  for (let x = 0; x <= maxVisibleX; x++) {
    let mask = 0;
    for (let y = 0; y < GRID_SIZE; y++) {
      if (grid[y][x]) mask |= 1 << (ROW_OFFSET + y);
    }
    cols.push(mask);
  }
  return cols;
}

/* ---------------- Editing canvas ---------------- */

function drawEditor() {
  const canvas = $("canvas-edit");
  canvas.width = GRID_SIZE * EDIT_ZOOM;
  canvas.height = GRID_SIZE * EDIT_ZOOM;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#fff";
  for (let y = 0; y < GRID_SIZE; y++) {
    for (let x = 0; x < GRID_SIZE; x++) {
      if (grid[y][x]) ctx.fillRect(x * EDIT_ZOOM, y * EDIT_ZOOM, EDIT_ZOOM, EDIT_ZOOM);
    }
  }
  ctx.strokeStyle = "#3c3f48";
  ctx.lineWidth = 1;
  for (let i = 0; i <= GRID_SIZE; i++) {
    ctx.beginPath();
    ctx.moveTo(i * EDIT_ZOOM + 0.5, 0);
    ctx.lineTo(i * EDIT_ZOOM + 0.5, canvas.height);
    ctx.stroke();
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
  if (x < 0 || x >= GRID_SIZE || y < 0 || y >= GRID_SIZE) return null;
  return { x, y };
}

function paintAt(evt) {
  const cell = cellFromEvent(evt);
  if (!cell) return;
  const value = currentTool === "pencil";
  if (grid[cell.y][cell.x] !== value) {
    grid[cell.y][cell.x] = value;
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
    grid = Array.from({ length: GRID_SIZE }, () => Array(GRID_SIZE).fill(false));
    update();
  });
}

/* ---------------- Preview (full 12-row context) ---------------- */

function drawPreview(cols) {
  const canvas = $("canvas-preview");
  const widthCols = Math.max(cols.length, 1);
  canvas.width = widthCols * PREVIEW_ZOOM;
  canvas.height = 14 * PREVIEW_ZOOM; // 12 rows + a little headroom, same as the main tool
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#fff";
  for (let x = 0; x < cols.length; x++) {
    const lit = maskToRows(cols[x]);
    for (const y of lit) {
      ctx.fillRect(x * PREVIEW_ZOOM, y * PREVIEW_ZOOM, PREVIEW_ZOOM, PREVIEW_ZOOM);
    }
  }
}

/* ---------------- Output ---------------- */

function update() {
  drawEditor();
  const cols = toCols();
  const codepointString = buildCodepointString(cols, false);
  drawPreview(cols);

  const components = [{ text: codepointString }];
  $("out-chat").value = genChat(components);
  $("out-sign-new").value = genSign([components], "new");
  $("out-sign-old").value = genSign([components], "old");
  $("out-scoreboard").value = genScoreboard(components);
  $("out-title").value = genTitle(components);
  $("out-bossbar").value = genBossbar(components);
  $("out-motd").value = codepointString; // no color/formatting state to track here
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
  wireCopyButtons();
  wireTabs();
  update();
})();
