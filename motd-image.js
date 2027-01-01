/* Pixel Font MOTD Image Tool
 * Upload a 266x21 image, split it into the two overlapping MOTD text lines,
 * and produce a ready-to-paste `motd=` value in two color modes. Uses the
 * same ROWS/retreat-codepoint constants, maskToRows/buildCodepointString,
 * and COLOR_NAMES/COLOR_HEX/LEGACY_COLOR_CODE tables as the rest of the
 * site (shared.js, loaded before this file).
 *
 * Row mapping (confirmed against a 266x21 reference image showing the exact
 * 3-row overlap band as a white stripe at source rows 9-11):
 *   - Line 1 reads source rows 0-11 directly (all 12 of its own glyph rows,
 *     INCLUDING the shared band).
 *   - Line 2 reads ONLY source rows 12-20, placed at its own glyph rows
 *     3-11. Line 2's glyph rows 0-2 are always left blank and never read
 *     from the source image at all - that band belongs to line 1
 *     exclusively, since line 2 renders on top of line 1 on screen and
 *     would otherwise paint over whatever line 1 put there.
 */

const REQUIRED_WIDTH = 266;
const REQUIRED_HEIGHT = 21;
const ALPHA_THRESHOLD = 10;

function $(id) { return document.getElementById(id); }

/** Nearest of the 16 standard Minecraft colors to an arbitrary RGB triple,
 *  by simple squared Euclidean distance in RGB space. */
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

/**
 * Builds one MOTD line's codepoint string with inline color codes.
 * cols: array of 12-bit masks (already globally trimmed - see below).
 * colorAt(x, y): returns {r,g,b} for a lit pixel.
 * mode: "true" or "legacy".
 */
function buildMotdLine(cols, colorAt, mode) {
  const maxx = cols.length - 1;
  if (maxx < 0) return "";
  let out = "";
  let lastColorKey = null; // dedupe consecutive runs of the same color
  for (let x = 0; x <= maxx; x++) {
    const lit = maskToRows(cols[x]);
    if (lit.length > 0) {
      for (let k = 0; k < lit.length; k++) {
        const y = lit[k];
        const { r, g, b } = colorAt(x, y);
        const colorKey = mode === "true" ? `${r},${g},${b}` : nearestLegacyColorName(r, g, b);
        if (colorKey !== lastColorKey) {
          out += mode === "true" ? trueColorCode(r, g, b) : legacyColorCode(r, g, b);
          lastColorKey = colorKey;
        }
        out += ROWS[y];
        if (k < lit.length - 1) out += NB_INTRA;
        else if (x < maxx) out += NB_INTER;
      }
    } else if (x < maxx) {
      out += COL_SKIP;
    }
  }
  return out;
}

function drawPreview(canvas, line1Cols, line2Cols, colorAt1, colorAt2, width) {
  const zoom = 4;
  const ctx = canvas.getContext("2d");
  canvas.width = width * zoom;
  canvas.height = REQUIRED_HEIGHT * zoom;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  for (let x = 0; x < width; x++) {
    const lit1 = maskToRows(line1Cols[x] || 0);
    for (const y of lit1) {
      const { r, g, b } = colorAt1(x, y);
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(x * zoom, y * zoom, zoom, zoom);
    }
    const lit2 = maskToRows(line2Cols[x] || 0);
    for (const y of lit2) {
      const { r, g, b } = colorAt2(x, y);
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(x * zoom, (y + 9) * zoom, zoom, zoom);
    }
  }
}

function handleImage(img) {
  if (img.width !== REQUIRED_WIDTH || img.height !== REQUIRED_HEIGHT) {
    const wbox = $("dimension-warning");
    wbox.textContent = `This image is ${img.width}x${img.height} - it needs to be exactly ` +
      `${REQUIRED_WIDTH}x${REQUIRED_HEIGHT}. Nothing was processed.`;
    wbox.classList.remove("hidden");
    $("preview-panel").classList.add("hidden");
    $("output-panel").classList.add("hidden");
    return;
  }
  $("dimension-warning").classList.add("hidden");

  const srcCanvas = document.createElement("canvas");
  srcCanvas.width = REQUIRED_WIDTH;
  srcCanvas.height = REQUIRED_HEIGHT;
  const srcCtx = srcCanvas.getContext("2d");
  srcCtx.drawImage(img, 0, 0);
  const imageData = srcCtx.getImageData(0, 0, REQUIRED_WIDTH, REQUIRED_HEIGHT);
  const data = imageData.data;

  function pixelAt(x, y) {
    const i = (y * REQUIRED_WIDTH + x) * 4;
    return { r: data[i], g: data[i + 1], b: data[i + 2], a: data[i + 3] };
  }

  // Build raw (untrimmed) per-column masks for both lines, over the full
  // 266-pixel width, plus per-pixel color lookup tables for each line.
  const line1Cols = new Array(REQUIRED_WIDTH).fill(0);
  const line2Cols = new Array(REQUIRED_WIDTH).fill(0);
  const colorTable1 = new Map(); // "x,y" -> {r,g,b}
  const colorTable2 = new Map();

  for (let x = 0; x < REQUIRED_WIDTH; x++) {
    let m1 = 0, m2 = 0;
    for (let y = 0; y < 12; y++) {
      const p = pixelAt(x, y);
      if (p.a > ALPHA_THRESHOLD) {
        m1 |= 1 << y;
        colorTable1.set(x + "," + y, { r: p.r, g: p.g, b: p.b });
      }
    }
    for (let ly = 3; ly < 12; ly++) {
      const sourceY = ly + 9; // ly=3 -> source row 12 ... ly=11 -> source row 20
      const p = pixelAt(x, sourceY);
      if (p.a > ALPHA_THRESHOLD) {
        m2 |= 1 << ly;
        colorTable2.set(x + "," + ly, { r: p.r, g: p.g, b: p.b });
      }
    }
    line1Cols[x] = m1;
    line2Cols[x] = m2;
  }

  // Global trailing trim: both lines must stay the SAME length so their
  // columns stay aligned - trim to the rightmost column where EITHER line
  // has any lit pixel at all (leading columns are already handled correctly
  // per-column by buildMotdLine's own COL_SKIP logic, same as the rest of
  // the site - only the trailing edge needs explicit, shared trimming).
  let maxVisibleX = -1;
  for (let x = REQUIRED_WIDTH - 1; x >= 0; x--) {
    if (line1Cols[x] !== 0 || line2Cols[x] !== 0) { maxVisibleX = x; break; }
  }

  if (maxVisibleX === -1) {
    $("dimension-warning").textContent = "No non-transparent pixels found in this image - nothing to draw.";
    $("dimension-warning").classList.remove("hidden");
    $("preview-panel").classList.add("hidden");
    $("output-panel").classList.add("hidden");
    return;
  }

  const trimmedWidth = maxVisibleX + 1;
  const line1Trimmed = line1Cols.slice(0, trimmedWidth);
  const line2Trimmed = line2Cols.slice(0, trimmedWidth);

  const colorAt1 = (x, y) => colorTable1.get(x + "," + y) || { r: 255, g: 255, b: 255 };
  const colorAt2 = (x, y) => colorTable2.get(x + "," + y) || { r: 255, g: 255, b: 255 };

  $("preview-panel").classList.remove("hidden");
  drawPreview($("canvas-preview"), line1Trimmed, line2Trimmed, colorAt1, colorAt2, trimmedWidth);

  // If every opaque pixel in the whole image is pure white, there's no
  // actual color data here - the image is a plain on/off mask that happens
  // to use white instead of some other "on" color. Treat that as intent: a
  // single flat (default, white) color map, and skip color-code insertion
  // entirely rather than still running every pixel through the nearest-
  // color/hex machinery for no visual benefit (white is already the
  // default color with no formatting codes at all). Checking the two color
  // tables covers every opaque pixel in the source image exactly once -
  // table1 reads source rows 0-11, table2 reads source rows 12-20, so
  // together they span all 21 rows with no gap and no double-count.
  const allColors = [...colorTable1.values(), ...colorTable2.values()];
  const isPureWhiteMonochrome = allColors.length > 0
    && allColors.every(c => c.r === 255 && c.g === 255 && c.b === 255);

  let line1True, line2True, line1Legacy, line2Legacy;
  if (isPureWhiteMonochrome) {
    const plain1 = buildCodepointString(line1Trimmed, false);
    const plain2 = buildCodepointString(line2Trimmed, false);
    line1True = line1Legacy = plain1;
    line2True = line2Legacy = plain2;
  } else {
    line1True = buildMotdLine(line1Trimmed, colorAt1, "true");
    line2True = buildMotdLine(line2Trimmed, colorAt2, "true");
    line1Legacy = buildMotdLine(line1Trimmed, colorAt1, "legacy");
    line2Legacy = buildMotdLine(line2Trimmed, colorAt2, "legacy");
  }

  // server.properties is one-key-per-line, so an actual embedded newline
  // character would truncate the motd= line early and corrupt the file -
  // the literal two-character escape sequence \n is what belongs on disk;
  // the server's own properties loader unescapes it back into a real line
  // break when it reads the file.
  const LITERAL_BACKSLASH_N = "\\n";
  $("out-true").value = line1True + LITERAL_BACKSLASH_N + line2True;
  $("out-legacy").value = line1Legacy + LITERAL_BACKSLASH_N + line2Legacy;
  $("output-panel").classList.remove("hidden");
}

function wireFileInput() {
  $("file-input").addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      handleImage(img);
      URL.revokeObjectURL(url);
    };
    img.onerror = () => {
      const wbox = $("dimension-warning");
      wbox.textContent = "Couldn't load that file as an image.";
      wbox.classList.remove("hidden");
      URL.revokeObjectURL(url);
    };
    img.src = url;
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

(function init() {
  wireFileInput();
  wireCopyButtons();
  wireNavTooltips();
})();
