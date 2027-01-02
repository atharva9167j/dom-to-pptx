// src/utils.js

// canvas context for color normalization
let _ctx;
function getCtx() {
  if (!_ctx) _ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  return _ctx;
}

function getTableBorder(style, side, scale, node) {
  const widthStr = style[`border${side}Width`];
  const styleStr = style[`border${side}Style`];
  const colorStr = style[`border${side}Color`];

  const width = parseFloat(widthStr) || 0;
  if (width === 0 || styleStr === 'none' || styleStr === 'hidden') {
    return null;
  }

  let color = parseColor(colorStr, style);
  if (!color.hex || color.opacity === 0) return null;
  color = flattenColor(color, node, false);

  let dash = 'solid';
  if (styleStr === 'dashed') dash = 'dash';
  if (styleStr === 'dotted') dash = 'dot';

  return {
    pt: width * 0.75 * scale, // Convert px to pt
    color: color.hex,
    type: dash,
  };
}

/**
 * Extracts native table data for PptxGenJS.
 */
export function extractTableData(node, scale) {
  const rows = [];
  const colWidths = [];

  // 1. Calculate Column Widths based on the first row of cells
  // We look at the first <tr>'s children to determine visual column widths.
  // Note: This assumes a fixed grid. Complex colspan/rowspan on the first row
  // might skew widths, but getBoundingClientRect captures the rendered result.
  const firstRow = node.querySelector('tr');
  if (firstRow) {
    const cells = Array.from(firstRow.children);
    cells.forEach((cell) => {
      const rect = cell.getBoundingClientRect();
      const colspan = parseInt(cell.getAttribute('colspan')) || 1;
      const wIn = (rect.width * (1 / 96) * scale) / colspan;
      for (let i = 0; i < colspan; i++) {
        colWidths.push(wIn);
      }
    });
  }

  const tableStyle = window.getComputedStyle(node);
  const borderSpacing = tableStyle.borderSpacing.split(' ');
  const hSpace = parseFloat(borderSpacing[0]) || 0;
  const vSpace = parseFloat(borderSpacing[1] || borderSpacing[0]) || 0;
  const hSpacePt = hSpace * 0.75 * scale;
  const vSpacePt = vSpace * 0.75 * scale;

  // 2. Iterate Rows
  const trList = node.querySelectorAll('tr');
  trList.forEach((tr) => {
    const rowData = [];
    const cellList = Array.from(tr.children).filter((c) => ['td', 'th'].includes((c?.tagName || '').toLowerCase()));

    cellList.forEach((cell) => {
      const style = window.getComputedStyle(cell);
      const cellParts = collectTextParts(cell, style, scale);
      // Fallback to plain text if collectTextParts returns empty/invalid
      const cellText = cellParts && cellParts.length > 0 ? cellParts : cell.innerText.replace(/[\n\r\t]+/g, ' ').trim();

      // A. Text Style
      const textStyle = getTextStyle(style, scale);

      // B. Cell Background
      let bg = parseColor(style.backgroundColor, style);
      if ((!bg.hex || bg.opacity === 0) && style.backgroundImage && style.backgroundImage !== 'none') {
        const fallback = getGradientFallbackColor(style.backgroundImage, style);
        if (fallback) bg = parseColor(fallback, style);
      }
      // A transparent cell shows the color of its row, or else of its <thead>/<tbody>/<tfoot>.
      // The table's own background is exported as a separate shape behind the table.
      let bgSource = cell;
      while ((!bg.hex || bg.opacity === 0) && bgSource.parentElement && bgSource.parentElement !== node) {
        bgSource = bgSource.parentElement;
        const sourceStyle = window.getComputedStyle(bgSource);
        bg = parseColor(sourceStyle.backgroundColor, sourceStyle);
      }
      bg = flattenColor(bg, bgSource);
      const fill = bg.hex && bg.opacity > 0 ? { color: bg.hex } : null;

      // C. Alignment
      let align = 'left';
      if (style.textAlign === 'center') align = 'center';
      if (style.textAlign === 'right' || style.textAlign === 'end') align = 'right';

      let valign = 'top';
      if (style.verticalAlign === 'middle') valign = 'middle';
      if (style.verticalAlign === 'bottom') valign = 'bottom';

      // D. Padding (Margins in PPTX)
      // CSS Padding px -> PPTX Margin pt
      const padding = getPadding(style, scale);
      // getPadding returns [top, right, bottom, left] in inches relative to scale
      // Pass point values to the adapter for PptxGenJS's cell-margin API.
      const margin = createTableCellMargin(
        padding[0] * 72 + vSpacePt / 2, // top
        padding[1] * 72 + hSpacePt / 2, // right
        padding[2] * 72 + vSpacePt / 2, // bottom
        padding[3] * 72 + hSpacePt / 2 // left
      );

      // E. Borders
      const borderTop = getTableBorder(style, 'Top', scale, cell);
      const borderRight = getTableBorder(style, 'Right', scale, cell);
      const borderBottom = getTableBorder(style, 'Bottom', scale, cell);
      const borderLeft = getTableBorder(style, 'Left', scale, cell);

      // F. Text Direction
      const writingModeVert = getWritingModeVert(style.writingMode, style.textOrientation);
      const textDirection = mapVertToTextDirection(writingModeVert);

      // G. Construct Cell Object
      rowData.push({
        text: cellText,
        options: {
          color: textStyle.color,
          fontFace: textStyle.fontFace,
          fontSize: textStyle.fontSize,
          bold: textStyle.bold,
          italic: textStyle.italic,
          underline: textStyle.underline,

          fill: fill,
          align: align,
          valign: valign,
          margin: margin,

          rowspan: parseInt(cell.getAttribute('rowspan')) || null,
          colspan: parseInt(cell.getAttribute('colspan')) || null,

          border: [borderTop, borderRight, borderBottom, borderLeft],

          ...(textDirection && { textDirection }),
        },
      });
    });

    if (rowData.length > 0) {
      rows.push(rowData);
    }
  });

  return { rows, colWidths };
}

// Checks if any parent element has overflow: hidden which would clip this element
export function isClippedByParent(node) {
  let parent = node.parentElement;
  while (parent && parent !== document.body) {
    const style = window.getComputedStyle(parent);
    const overflow = style.overflow;
    if (overflow === 'hidden' || overflow === 'clip') {
      return true;
    }
    parent = parent.parentElement;
  }
  return false;
}

/**
 * Finds the nearest clipping ancestor for a given DOM node.
 * An ancestor clips if its overflow is hidden, clip, or auto/scroll.
 * Stops search at slideRoot if provided.
 * @param {Node} node
 * @param {HTMLElement} [slideRoot]
 * @returns {HTMLElement | null}
 */
export function getClippingAncestor(node, slideRoot = null) {
  let parent = node?.parentElement;
  while (parent && parent !== document.body) {
    const style = window.getComputedStyle(parent);
    const overflow = style.overflow;
    const overflowX = style.overflowX;
    const overflowY = style.overflowY;
    const isClip =
      overflow === 'hidden' ||
      overflow === 'clip' ||
      overflowX === 'hidden' ||
      overflowX === 'clip' ||
      overflowY === 'hidden' ||
      overflowY === 'clip';

    if (isClip) {
      return parent;
    }
    if (slideRoot && parent === slideRoot) {
      break;
    }
    parent = parent.parentElement;
  }
  return null;
}

// Helper to save gradient text: extracts the first color from a gradient string
export function getGradientFallbackColor(bgImage, style) {
  if (!bgImage || bgImage === 'none') return null;

  let resolvedBgImage = bgImage;
  if (style) {
    resolvedBgImage = resolveCssVariables(bgImage, style);
  }

  // 1. Extract content inside function(...)
  // Handles linear-gradient(...), radial-gradient(...), repeating-linear-gradient(...)
  const match = resolvedBgImage.match(/gradient\((.*)\)/);
  if (!match) return null;

  const content = match[1];

  // 2. Split by comma, respecting parentheses (to avoid splitting inside rgb(), oklch(), etc.)
  const parts = [];
  let current = '';
  let parenDepth = 0;

  for (const char of content) {
    if (char === '(') parenDepth++;
    if (char === ')') parenDepth--;
    if (char === ',' && parenDepth === 0) {
      parts.push(current.trim());
      current = '';
    } else {
      current += char;
    }
  }
  if (current) parts.push(current.trim());

  // 3. Find first part that is a color (skip angle/direction)
  for (const part of parts) {
    // Ignore directions (to right) or angles (90deg, 0.5turn)
    if (/^(to\s|[\d.]+(deg|rad|turn|grad))/.test(part)) continue;

    // Extract color: Remove trailing position (e.g. "red 50%" -> "red")
    // Regex matches whitespace + number + unit at end of string
    const colorPart = part.replace(/\s+(-?[\d.]+(%|px|em|rem|ch|vh|vw)?)$/, '');

    // Check if it's not just a number (some gradients might have bare numbers? unlikely in standard syntax)
    if (colorPart) return colorPart;
  }

  return null;
}

function mapDashType(style) {
  if (style === 'dashed') return 'dash';
  if (style === 'dotted') return 'dot';
  return 'solid';
}

/**
 * Analyzes computed border styles and determines the rendering strategy.
 */
export function getBorderInfo(style, scale) {
  const topColorObj = parseColor(style.borderTopColor, style);
  const rightColorObj = parseColor(style.borderRightColor, style);
  const bottomColorObj = parseColor(style.borderBottomColor, style);
  const leftColorObj = parseColor(style.borderLeftColor, style);

  const top = {
    width: parseFloat(style.borderTopWidth) || 0,
    style: style.borderTopStyle,
    color: topColorObj.hex,
    opacity: topColorObj.opacity,
  };
  const right = {
    width: parseFloat(style.borderRightWidth) || 0,
    style: style.borderRightStyle,
    color: rightColorObj.hex,
    opacity: rightColorObj.opacity,
  };
  const bottom = {
    width: parseFloat(style.borderBottomWidth) || 0,
    style: style.borderBottomStyle,
    color: bottomColorObj.hex,
    opacity: bottomColorObj.opacity,
  };
  const left = {
    width: parseFloat(style.borderLeftWidth) || 0,
    style: style.borderLeftStyle,
    color: leftColorObj.hex,
    opacity: leftColorObj.opacity,
  };

  const hasAnyBorder = top.width > 0 || right.width > 0 || bottom.width > 0 || left.width > 0;
  if (!hasAnyBorder) return { type: 'none' };

  // Check if all sides are uniform
  const isUniform =
    top.width === right.width &&
    top.width === bottom.width &&
    top.width === left.width &&
    top.style === right.style &&
    top.style === bottom.style &&
    top.style === left.style &&
    top.color === right.color &&
    top.color === bottom.color &&
    top.color === left.color;

  if (isUniform) {
    return {
      type: 'uniform',
      options: {
        width: top.width * 0.75 * scale,
        color: top.color,
        transparency: (1 - top.opacity) * 100,
        dashType: mapDashType(top.style),
      },
    };
  } else {
    return {
      type: 'composite',
      sides: { top, right, bottom, left },
    };
  }
}

/**
 * Generates an SVG image for composite borders that respects border-radius.
 */
export function generateCompositeBorderSVG(w, h, radius, sides) {
  radius = radius / 2; // Adjust for SVG rendering
  const clipId = 'clip_' + Math.random().toString(36).substr(2, 9);
  let borderRects = '';

  if (sides.top.width > 0 && sides.top.color) {
    borderRects += `<rect x="0" y="0" width="${w}" height="${sides.top.width}" fill="#${sides.top.color}" fill-opacity="${sides.top.opacity ?? 1}" />`;
  }
  if (sides.right.width > 0 && sides.right.color) {
    borderRects += `<rect x="${w - sides.right.width}" y="0" width="${sides.right.width}" height="${h}" fill="#${sides.right.color}" fill-opacity="${sides.right.opacity ?? 1}" />`;
  }
  if (sides.bottom.width > 0 && sides.bottom.color) {
    borderRects += `<rect x="0" y="${h - sides.bottom.width}" width="${w}" height="${sides.bottom.width}" fill="#${sides.bottom.color}" fill-opacity="${sides.bottom.opacity ?? 1}" />`;
  }
  if (sides.left.width > 0 && sides.left.color) {
    borderRects += `<rect x="0" y="0" width="${sides.left.width}" height="${h}" fill="#${sides.left.color}" fill-opacity="${sides.left.opacity ?? 1}" />`;
  }

  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
        <defs>
            <clipPath id="${clipId}">
                <rect x="0" y="0" width="${w}" height="${h}" rx="${radius}" ry="${radius}" />
            </clipPath>
        </defs>
        <g clip-path="url(#${clipId})">
            ${borderRects}
        </g>
    </svg>`;

  return 'data:image/svg+xml;base64,' + btoa(svg.trim());
}

/**
 * Generates an SVG data URL for a solid shape with non-uniform corner radii.
 */
export function generateCustomShapeSVG(w, h, color, opacity, radii) {
  let { tl, tr, br, bl } = radii;

  // Clamp radii using CSS spec logic (avoid overlap)
  const factor = Math.min(
    w / (tl + tr) || Infinity,
    h / (tr + br) || Infinity,
    w / (br + bl) || Infinity,
    h / (bl + tl) || Infinity
  );

  if (factor < 1) {
    tl *= factor;
    tr *= factor;
    br *= factor;
    bl *= factor;
  }

  const path = `
    M ${tl} 0
    L ${w - tr} 0
    A ${tr} ${tr} 0 0 1 ${w} ${tr}
    L ${w} ${h - br}
    A ${br} ${br} 0 0 1 ${w - br} ${h}
    L ${bl} ${h}
    A ${bl} ${bl} 0 0 1 0 ${h - bl}
    L 0 ${tl}
    A ${tl} ${tl} 0 0 1 ${tl} 0
    Z
  `;

  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
      <path d="${path}" fill="#${color}" fill-opacity="${opacity}" />
    </svg>`;

  return 'data:image/svg+xml;base64,' + btoa(svg.trim());
}

// --- REPLACE THE EXISTING parseColor FUNCTION ---
export function resolveCssVariables(value, style) {
  if (!value || typeof value !== 'string') return value;
  let resolved = value;
  let match;
  let iterations = 0;
  // Limit to 10 iterations to prevent infinite loop
  while ((match = resolved.match(/var\((--[a-zA-Z0-9_-]+)\)/)) && iterations < 10) {
    iterations++;
    const varName = match[1];
    const varValue = style.getPropertyValue(varName).trim();
    if (varValue) {
      resolved = resolved.replace(match[0], varValue);
    } else {
      break;
    }
  }
  return resolved;
}

export function parseColor(str, style) {
  if (!str) return { hex: null, opacity: 0 };
  let resolvedStr = str;
  if (style) {
    resolvedStr = resolveCssVariables(str, style);
  }
  if (resolvedStr === 'transparent' || resolvedStr.trim() === 'rgba(0, 0, 0, 0)') {
    return { hex: null, opacity: 0 };
  }

  const ctx = getCtx();
  ctx.fillStyle = str;
  const computed = ctx.fillStyle;

  // 1. Handle Hex Output (e.g. #ff0000) - Fast Path
  if (computed.startsWith('#')) {
    let hex = computed.slice(1);
    let opacity = 1;
    if (hex.length === 3)
      hex = hex
        .split('')
        .map((c) => c + c)
        .join('');
    if (hex.length === 4)
      hex = hex
        .split('')
        .map((c) => c + c)
        .join('');
    if (hex.length === 8) {
      opacity = parseInt(hex.slice(6), 16) / 255;
      hex = hex.slice(0, 6);
    }
    return { hex: hex.toUpperCase(), opacity };
  }

  // 2. Handle RGB/RGBA Output (standard) - Fast Path
  if (computed.startsWith('rgb')) {
    const match = computed.match(/[\d.]+/g);
    if (match && match.length >= 3) {
      const r = parseInt(match[0]);
      const g = parseInt(match[1]);
      const b = parseInt(match[2]);
      const a = match.length > 3 ? parseFloat(match[3]) : 1;
      const hex = ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1).toUpperCase();
      return { hex, opacity: a };
    }
  }

  // 3. Fallback: Browser returned a format we don't parse (oklch, lab, color(srgb...), etc.)
  // Use Canvas API to convert to sRGB
  ctx.clearRect(0, 0, 1, 1);
  ctx.fillRect(0, 0, 1, 1);
  const data = ctx.getImageData(0, 0, 1, 1).data;
  // data = [r, g, b, a]
  const r = data[0];
  const g = data[1];
  const b = data[2];
  const a = data[3] / 255;

  if (a === 0) return { hex: null, opacity: 0 };

  const hex = ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1).toUpperCase();
  return { hex, opacity: a };
}

export function flattenColor(color, node, startFromParent = true) {
  if (!color || !color.hex || color.opacity === 1 || color.opacity === 0) {
    return color;
  }

  let r = parseInt(color.hex.slice(0, 2), 16);
  let g = parseInt(color.hex.slice(2, 4), 16);
  let b = parseInt(color.hex.slice(4, 6), 16);
  let a = color.opacity;

  let current = node;
  if (startFromParent && node) {
    current = node.parentElement;
  }

  while (current && current !== document) {
    const style = window.getComputedStyle(current);
    const bgStr = style.backgroundColor;
    const bg = parseColor(bgStr, style);

    if (bg.hex && bg.opacity > 0) {
      const bgR = parseInt(bg.hex.slice(0, 2), 16);
      const bgG = parseInt(bg.hex.slice(2, 4), 16);
      const bgB = parseInt(bg.hex.slice(4, 6), 16);
      const bgA = bg.opacity;

      const aOut = a + bgA * (1 - a);
      if (aOut > 0) {
        r = (r * a + bgR * bgA * (1 - a)) / aOut;
        g = (g * a + bgG * bgA * (1 - a)) / aOut;
        b = (b * a + bgB * bgA * (1 - a)) / aOut;
        a = aOut;
      }

      if (a >= 1) {
        a = 1;
        break;
      }
    }
    current = current.parentElement;
  }

  if (a < 1) {
    const bgR = 255;
    const bgG = 255;
    const bgB = 255;
    const bgA = 1;

    const aOut = a + bgA * (1 - a);
    if (aOut > 0) {
      r = (r * a + bgR * bgA * (1 - a)) / aOut;
      g = (g * a + bgG * bgA * (1 - a)) / aOut;
      b = (b * a + bgB * bgA * (1 - a)) / aOut;
    }
  }

  const rHex = Math.round(r).toString(16).padStart(2, '0');
  const gHex = Math.round(g).toString(16).padStart(2, '0');
  const bHex = Math.round(b).toString(16).padStart(2, '0');
  const hex = (rHex + gHex + bHex).toUpperCase();

  return { hex, opacity: 1 };
}

export function getPadding(style, scale) {
  const pxToInch = 1 / 96;
  return [
    (parseFloat(style.paddingTop) || 0) * pxToInch * scale,
    (parseFloat(style.paddingRight) || 0) * pxToInch * scale,
    (parseFloat(style.paddingBottom) || 0) * pxToInch * scale,
    (parseFloat(style.paddingLeft) || 0) * pxToInch * scale,
  ];
}

/**
 * Creates PPTX text shape margin/inset array in points.
 *
 * NOTE: Upstream PptxGenJS consumes text shape/textbox margins as
 * [lIns, rIns, bIns, tIns] (left, right, bottom, top in points).
 * This helper accepts standard CSS box-model order (top, right, bottom, left)
 * and normalizes it to PptxGenJS's expected internal array order.
 *
 * @param {number} top - Top margin in points
 * @param {number} right - Right margin in points
 * @param {number} bottom - Bottom margin in points
 * @param {number} left - Left margin in points
 * @returns {[number, number, number, number]} Normalized margin array [left, right, bottom, top]
 */
export function createShapeMargin(top, right, bottom, left) {
  return [left, right, bottom, top];
}

/**
 * Adapts point margins to PptxGenJS's table-cell API. The serializer
 * interprets all sides as inches when the first value is below 1.
 *
 * @param {number} top - Top margin in points
 * @param {number} right - Right margin in points
 * @param {number} bottom - Bottom margin in points
 * @param {number} left - Left margin in points
 * @returns {[number, number, number, number]} Margins in the serializer's expected unit.
 */
export function createTableCellMargin(top, right, bottom, left) {
  const points = [top, right, bottom, left];
  return top >= 1 ? points : points.map((value) => value / 72);
}

export function getSoftEdges(filterStr, scale) {
  if (!filterStr || filterStr === 'none') return null;
  const match = filterStr.match(/blur\(([\d.]+)px\)/);
  if (match) return parseFloat(match[1]) * 0.75 * scale;
  return null;
}

export function getTextStyle(style, scale, includeMargins = true, inheritedOpacity = 1) {
  let colorObj = parseColor(style.color, style);
  let opacity = colorObj.opacity * inheritedOpacity;

  // Combine text color alpha with element-level opacity
  const elOpacity = parseFloat(style.opacity);
  if (!isNaN(elOpacity)) {
    opacity *= elOpacity;
  }

  const bgClip = style.webkitBackgroundClip || style.backgroundClip;
  if (colorObj.opacity === 0 && bgClip === 'text') {
    const fallback = getGradientFallbackColor(style.backgroundImage, style);
    if (fallback) colorObj = parseColor(fallback, style);
  }

  let lineSpacing = null;
  const fontSizePx = parseFloat(style.fontSize);
  const lhStr = style.lineHeight;

  if (lhStr && lhStr !== 'normal') {
    let lhPx = parseFloat(lhStr);

    // Edge Case: If browser returns a raw multiplier (e.g. "1.5")
    // we must multiply by font size to get the height in pixels.
    // (Note: getComputedStyle usually returns 'px', but inline styles might differ)
    if (/^[0-9.]+$/.test(lhStr)) {
      lhPx = lhPx * fontSizePx;
    }

    if (!isNaN(lhPx) && lhPx > 0) {
      // Convert Pixel Height to Point Height (1px = 0.75pt)
      // And apply the global layout scale.
      lineSpacing = lhPx * 0.75 * scale;
    }
  }

  // --- Spacing (Margins) ---
  // Convert CSS margins (px) to PPTX Paragraph Spacing (pt).
  let paraSpaceBefore = 0;
  let paraSpaceAfter = 0;

  if (includeMargins) {
    const mt = parseFloat(style.marginTop) || 0;
    const mb = parseFloat(style.marginBottom) || 0;

    if (mt > 0) paraSpaceBefore = mt * 0.75 * scale;
    if (mb > 0) paraSpaceAfter = mb * 0.75 * scale;
  }

  const transparency = Math.round((1 - opacity) * 100);

  // --- Text Stroke ---
  // Map -webkit-text-stroke to a PPTX text outline. Like Chromium, PowerPoint centers it on the glyph edges.
  // PptxGenJS writes the outline color without alpha, so fully transparent strokes are skipped.
  const strokeWidth = parseFloat(style.webkitTextStrokeWidth);
  const strokeColor = strokeWidth > 0 ? parseColor(style.webkitTextStrokeColor, style) : null;

  const fontFace = style.fontFamily.split(',')[0].replace(/['"]/g, '');
  // PptxGenJS has no per-run kerning option. Carry explicit CSS values
  // through the existing typeface normalization that restores letter spacing.
  const kerning = style.fontKerning === 'none' ? '__kern_400000' : style.fontKerning === 'normal' ? '__kern_0' : '';

  return {
    color: colorObj.hex || '000000',
    ...(transparency > 0 && { transparency }),
    fontFace: fontFace + kerning,
    fontSize: fontSizePx * 0.75 * scale,
    bold: parseInt(style.fontWeight) >= 600,
    italic: style.fontStyle === 'italic',
    underline: (style.textDecoration || '').includes('underline'),
    ...(style.textDecoration && style.textDecoration.includes('line-through') ? { strike: true } : {}),
    ...(style.verticalAlign === 'super' ? { superscript: true } : {}),
    ...(style.verticalAlign === 'sub' ? { subscript: true } : {}),
    // Only add if we have a valid value
    ...(lineSpacing && { lineSpacing }),
    ...(paraSpaceBefore > 0 && { paraSpaceBefore }),
    ...(paraSpaceAfter > 0 && { paraSpaceAfter }),
    // Map background color to highlight if present
    ...(parseColor(style.backgroundColor, style).hex
      ? { highlight: parseColor(style.backgroundColor, style).hex }
      : {}),
    // Mapping letter-spacing to charSpacing
    ...(style.letterSpacing && style.letterSpacing !== 'normal'
      ? { charSpacing: parseFloat(style.letterSpacing) * 0.75 * scale }
      : {}),
    // Mapping -webkit-text-stroke to outline (size in pt)
    ...(strokeColor?.hex && strokeColor.opacity > 0
      ? { outline: { size: strokeWidth * 0.75 * scale, color: strokeColor.hex } }
      : {}),
  };
}

/**
 * Determines if a given DOM node is primarily a text container.
 * Updated to correctly reject Icon elements so they are rendered as images.
 */
export function isTextContainer(node) {
  const hasText = node.textContent.trim().length > 0;
  if (!hasText) return false;

  const children = Array.from(node.children);
  if (children.length === 0) return true;

  const isSafeInline = (el) => {
    const tag = (el?.tagName || '').toLowerCase();
    // 1. Reject Web Components / Custom Elements
    if (tag.includes('-')) return false;
    // 2. Reject Explicit Images/SVGs
    if (tag === 'img' || tag === 'svg') return false;

    if (tag === 'i' || tag === 'span') {
      const cls = el.getAttribute('class') || '';
      if (
        typeof cls === 'string' &&
        (cls.includes('fa-') ||
          cls.includes('fas') ||
          cls.includes('far') ||
          cls.includes('fab') ||
          cls.includes('material-icons') ||
          cls.includes('bi-') ||
          cls.includes('icon'))
      ) {
        // Double-check: Must have pseudo-element content to be a CSS icon
        const before = window.getComputedStyle(el, '::before').content;
        const after = window.getComputedStyle(el, '::after').content;
        const hasContent = (c) => c && c !== 'none' && c !== 'normal' && c !== '""';

        if (hasContent(before) || hasContent(after)) return false;
      }
    }

    const style = window.getComputedStyle(el);
    const display = style.display;

    // Reject block displays and flex/grid items
    const isBlockDisplay = display === 'block' || display === 'flex' || display === 'grid' || display === 'table';
    if (isBlockDisplay) return false;

    const parentStyle = el.parentElement ? window.getComputedStyle(el.parentElement) : null;
    const parentDisplay = parentStyle ? parentStyle.display : '';
    const isFlexOrGridItem = parentDisplay.includes('flex') || parentDisplay.includes('grid');
    if (isFlexOrGridItem) return false;

    // 4. Standard Inline Tag Check
    const isInlineTag = [
      'span',
      'b',
      'strong',
      'em',
      'i',
      'a',
      'small',
      'mark',
      'code',
      'del',
      's',
      'strike',
      'sup',
      'sub',
      'kbd',
    ].includes(el.tagName.toLowerCase());
    const isInlineDisplay = display.includes('inline');

    if (!isInlineTag && !isInlineDisplay) return false;

    // 5. Structural Styling Check
    // If a child has a visible border or rounded corners, check whether it is inside a text block
    // where its parent container has direct text, or if it is semantic inline text (like <code>, <kbd>)
    // or inside a semantic container (<p>, <h1-h6>, <li>, <blockquote>).
    // Keeping it inside the text container preserves natural inline text flow.
    // However, standalone badges or pills (whose parent has no direct text and is not semantic text)
    // remain independent styled shapes.
    const hasDirectSiblingText =
      el.parentElement &&
      Array.from(el.parentElement.childNodes).some((n) => n.nodeType === 3 && n.textContent.trim().length > 0);

    const isCodeOrKbd = ['code', 'kbd', 'mark'].includes(tag);
    const isSemanticParent = ['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'li'].includes(
      (node.tagName || '').toLowerCase()
    );

    const borderRadius =
      parseFloat(style.borderRadius) ||
      parseFloat(style.borderTopLeftRadius) ||
      parseFloat(style.borderTopRightRadius) ||
      parseFloat(style.borderBottomLeftRadius) ||
      parseFloat(style.borderBottomRightRadius) ||
      0;
    const hasBorderRadius = borderRadius > 0;
    const hasBorder = parseFloat(style.borderWidth) > 0 && parseColor(style.borderColor, style).opacity > 0;

    if ((hasBorder || hasBorderRadius) && !hasDirectSiblingText && !isCodeOrKbd && !isSemanticParent) {
      return false;
    }

    const bgColor = parseColor(style.backgroundColor, style);
    const hasVisibleBg = bgColor.hex && bgColor.opacity > 0;

    // 6. Check for empty shapes (visual objects without text, like dots)
    const hasContent = el.textContent.trim().length > 0;
    if (!hasContent && (hasVisibleBg || hasBorder)) {
      return false;
    }

    return true;
  };

  return children.every(isSafeInline);
}

/**
 * Memoized text-container classifier to avoid repeated O(N * D) style tree traversals.
 * @param {Node} node - DOM node to test
 * @param {WeakMap<Node, boolean> | null} cache - Export-scoped WeakMap cache
 * @returns {boolean} Whether node is a text container
 */
export function isTextContainerCached(node, cache) {
  if (!cache) return isTextContainer(node);
  if (!cache.has(node)) cache.set(node, isTextContainer(node));
  return cache.get(node);
}

export function getTransformProperties(transformStr) {
  if (!transformStr || transformStr === 'none') {
    return { rotate: 0, flipH: false, flipV: false };
  }

  // 1. CSS Matrix / Matrix3D format: matrix(a, b, c, d, e, f)
  if (transformStr.includes('matrix')) {
    const raw = transformStr.substring(transformStr.indexOf('(') + 1, transformStr.lastIndexOf(')'));
    const vals = raw.split(',').map((s) => parseFloat(s.trim()));
    if (vals.length >= 4) {
      let a = vals[0];
      let b = vals[1];
      const c = vals[2];
      const d = vals[3];

      // 2D Affine determinant: ad - bc
      const det = a * d - b * c;
      let flipH = false;
      let flipV = false;

      // Negative determinant indicates reflection
      if (det < 0) {
        flipH = true;
        // Un-reflect horizontally to recover rotation angle: M * [ -1 0; 0 1 ]
        a = -a;
        b = -b;
      }

      let angle = Math.round(Math.atan2(b, a) * (180 / Math.PI));
      if (angle < 0) angle += 360;
      if (angle === 360 || Object.is(angle, -0)) angle = 0;

      return { rotate: angle, flipH, flipV };
    }
    return { rotate: 0, flipH: false, flipV: false };
  }

  // 2. Explicit CSS transform functions (e.g. inline style "rotate(8.18deg) scale(-1, 1)")
  let rotate = 0;
  let flipH = false;
  let flipV = false;

  const rotateMatch = transformStr.match(/rotate\(([^)]+)\)/);
  if (rotateMatch) {
    const val = rotateMatch[1].trim();
    if (val.endsWith('rad')) {
      rotate = Math.round(parseFloat(val) * (180 / Math.PI));
    } else if (val.endsWith('turn')) {
      rotate = Math.round(parseFloat(val) * 360);
    } else {
      rotate = Math.round(parseFloat(val));
    }
  }

  const scaleMatch = transformStr.match(/scale(?:X|Y)?\(([^)]+)\)/);
  if (scaleMatch) {
    const vals = scaleMatch[1].split(',').map((s) => parseFloat(s.trim()));
    if (vals.length === 1) {
      if (scaleMatch[0].startsWith('scaleX') && vals[0] < 0) flipH = true;
      else if (scaleMatch[0].startsWith('scaleY') && vals[0] < 0) flipV = true;
      else if (vals[0] < 0) {
        flipH = true;
        flipV = true;
      }
    } else if (vals.length >= 2) {
      if (vals[0] < 0) flipH = true;
      if (vals[1] < 0) flipV = true;
    }
  }

  if (rotate < 0) rotate = (rotate % 360) + 360;
  if (rotate >= 360) rotate = rotate % 360;
  if (Object.is(rotate, -0)) rotate = 0;

  return { rotate, flipH, flipV };
}

export function getWritingModeVert(writingMode, textOrientation) {
  const isUpright = textOrientation === 'upright';

  switch (writingMode) {
    case 'vertical-rl':
      return isUpright ? 'wordArtVertRtl' : 'eaVert';
    case 'vertical-lr':
      return isUpright ? 'wordArtVert' : 'mongolianVert';
    case 'sideways-rl':
      return 'vert';
    case 'sideways-lr':
      return 'vert270';
    default:
      return null;
  }
}

export function mapVertToTextDirection(vertVal) {
  if (!vertVal) return null;
  if (vertVal === 'eaVert' || vertVal === 'mongolianVert') return 'vert';
  if (vertVal === 'wordArtVertRtl') return 'wordArtVert';
  if (['vert', 'vert270', 'wordArtVert', 'horz'].includes(vertVal)) return vertVal;
  return null;
}

/**
 * Converts an SVG node to a PNG data URL (rasterized)
 */
export function svgToPng(node) {
  return new Promise((resolve) => {
    const clone = node.cloneNode(true);
    const rect = node.getBoundingClientRect();
    const width = rect.width || 300;
    const height = rect.height || 150;

    inlineSvgStyles(node, clone);
    clone.setAttribute('width', width);
    clone.setAttribute('height', height);
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');

    const xml = new XMLSerializer().serializeToString(clone);
    const svgUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`;
    const img = new Image();
    img.crossOrigin = 'Anonymous';
    img.onload = () => {
      const canvas = document.createElement('canvas');
      const scale = 3;
      canvas.width = width * scale;
      canvas.height = height * scale;
      const ctx = canvas.getContext('2d');
      ctx.scale(scale, scale);
      ctx.drawImage(img, 0, 0, width, height);
      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = () => resolve(null);
    img.src = svgUrl;
  });
}

/**
 * Converts an SVG node to an SVG data URL (preserves vector format)
 * This allows "Convert to Shape" in PowerPoint
 */
export function svgToSvg(node) {
  return new Promise((resolve) => {
    try {
      const clone = node.cloneNode(true);
      const rect = node.getBoundingClientRect();
      const width = rect.width || 300;
      const height = rect.height || 150;

      inlineSvgStyles(node, clone);
      clone.setAttribute('width', width);
      clone.setAttribute('height', height);
      clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');

      // Ensure xmlns:xlink is present for any xlink:href attributes
      if (clone.querySelector('[*|href]') || clone.innerHTML.includes('xlink:')) {
        clone.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
      }

      const xml = new XMLSerializer().serializeToString(clone);
      // Use base64 encoding for better compatibility with PowerPoint
      const svgUrl = `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(xml)))}`;
      resolve(svgUrl);
    } catch (e) {
      console.warn('SVG serialization failed:', e);
      resolve(null);
    }
  });
}

/**
 * Helper to inline computed styles into an SVG clone
 */
function inlineSvgStyles(source, target) {
  const computed = window.getComputedStyle(source);
  const properties = [
    'fill',
    'stroke',
    'stroke-width',
    'stroke-linecap',
    'stroke-linejoin',
    'opacity',
    'font-family',
    'font-size',
    'font-weight',
  ];

  if (computed.fill === 'none') target.setAttribute('fill', 'none');
  else if (computed.fill) target.style.fill = computed.fill;

  if (computed.stroke === 'none') target.setAttribute('stroke', 'none');
  else if (computed.stroke) target.style.stroke = computed.stroke;

  properties.forEach((prop) => {
    if (prop !== 'fill' && prop !== 'stroke') {
      const val = computed[prop];
      if (val && val !== 'auto') target.style[prop] = val;
    }
  });

  for (let i = 0; i < source.children.length; i++) {
    if (target.children[i]) inlineSvgStyles(source.children[i], target.children[i]);
  }
}

// PptxGenJS replaces a 0 with its default (blur 8pt, offset 4pt). This is written to the file as 0.
const ALMOST_ZERO = 1e-6;

/**
 * Returns the first drop shadow of a computed box-shadow. Inset shadows, transparent ones and
 * rings (only a spread, like "0 0 0 1px") have no PPTX outer shadow and are skipped.
 */
export function getVisibleShadow(shadowStr, scale) {
  if (!shadowStr || shadowStr === 'none') return null;
  const shadows = shadowStr.split(/,(?![^()]*\))/);
  for (let s of shadows) {
    s = s.trim();
    if (/\sinset$/.test(s)) continue;
    // The color comes first and can have any syntax, e.g. "oklab(0 0 0 / 0.5)"
    const match = s.match(/^([a-z#].*?)\s+(-?[\d.]+)px\s+(-?[\d.]+)px\s+([\d.]+)px/i);
    if (match) {
      const x = parseFloat(match[2]);
      const y = parseFloat(match[3]);
      const blur = parseFloat(match[4]);
      const colorObj = parseColor(match[1]);
      if (colorObj.opacity === 0 || (x === 0 && y === 0 && blur === 0)) continue;
      const distance = Math.sqrt(x * x + y * y);
      let angle = Math.round(Math.atan2(y, x) * (180 / Math.PI));
      if (angle < 0) angle += 360;
      return {
        type: 'outer',
        // An angle of 0 would become 270
        angle: angle || 359,
        blur: blur * 0.75 * scale || ALMOST_ZERO,
        offset: distance * 0.75 * scale || ALMOST_ZERO,
        color: colorObj.hex || '000000',
        opacity: colorObj.opacity,
      };
    }
  }
  return null;
}

const roundTo2 = (n) => Math.round(n * 100) / 100;
const roundTo3 = (n) => Math.round(n * 1000) / 1000;

const RADIANS_PER_UNIT = { deg: Math.PI / 180, grad: Math.PI / 200, rad: 1, turn: Math.PI * 2 };

/**
 * Returns the start and end point of a CSS gradient line, in pixels of a w x h box.
 * @see https://www.w3.org/TR/css-images-3/#linear-gradient-syntax
 * @param {string} direction - Angle ("135deg") or side ("to right"), empty for the CSS default ("to bottom")
 */
function getGradientLine(direction, w, h) {
  // Vector along the line. In SVG the y axis points down, in CSS 0deg points up and 90deg right.
  let dx = 0;
  let dy = 1;

  const angle = direction.match(/^(-?[\d.]+)(deg|grad|rad|turn)$/);
  if (angle) {
    const radians = parseFloat(angle[1]) * RADIANS_PER_UNIT[angle[2]];
    dx = Math.sin(radians);
    dy = -Math.cos(radians);
  } else if (direction.startsWith('to ')) {
    // Browsers report corners in the order "to right bottom", authors write "to bottom right"
    const sides = direction.split(/\s+/);
    dx = sides.includes('right') - sides.includes('left');
    dy = sides.includes('bottom') - sides.includes('top');
    if (dx && dy) {
      // The middle color of a corner gradient runs through the two other corners
      dx *= h;
      dy *= w;
    }
  }

  // The line is as long as needed to reach the start and end color exactly in the corners
  const half = (Math.abs(dx) * w + Math.abs(dy) * h) / (2 * (dx * dx + dy * dy)) || 0;

  return {
    x1: w / 2 - dx * half,
    y1: h / 2 - dy * half,
    x2: w / 2 + dx * half,
    y2: h / 2 + dy * half,
  };
}

/**
 * Parses a CSS color stop like "red", "red 50%", "red 20px" or "red 10% 30%".
 * A position alone ("25%") is a hint: it says where the two colors around it are mixed half and half.
 * @returns {Array<{color?: string, position?: string}>} One stop for each position, hints have no color
 */
function parseColorStop(part) {
  const match = part.match(/^(.*?)((?:(?:^|\s+)-?[\d.]+(?:%|px)?){1,2})$/);
  if (!match) return [{ color: part }];
  const color = match[1] || undefined;
  return match[2]
    .trim()
    .split(/\s+/)
    .map((position) => ({ color, position }));
}

/**
 * Replaces the CSS positions of the stops ("50%", "20px" or none) with fractions of the gradient line.
 * @see https://www.w3.org/TR/css-images-3/#color-stop-fixup
 */
function resolveStopPositions(stops, lineLength) {
  const last = stops.length - 1;
  stops[0].position ??= '0%';
  stops[last].position ??= '100%';

  let previous = 0;
  stops.forEach((stop, idx) => {
    if (stop.position === undefined) return;
    const value = parseFloat(stop.position);
    stop.position = stop.position.endsWith('%') ? value / 100 : value / lineLength || 0;
    if (idx === 0) return;

    // A stop can't be before an earlier one
    const start = stops[previous].position;
    stop.position = Math.max(stop.position, start);

    // Spread the stops without a position evenly between the two around them
    const step = (stop.position - start) / (idx - previous);
    for (let i = previous + 1; i < idx; i++) {
      stops[i].position = start + step * (i - previous);
    }
    previous = idx;
  });
}

/**
 * Returns the color space in which CSS mixes the colors of a gradient, like "srgb" or "oklch longer hue".
 */
function getMixingMethod(method, stops) {
  // https://www.w3.org/TR/css-color-4/#interpolation-space
  const isModern = stops.some(({ color }) => /^(?:(?:ok)?(?:lab|lch)|color)\(/i.test(color));
  const result = method || (isModern ? 'oklab' : 'srgb');
  if (result === 'srgb') return result;
  // The browser has to mix the colors. If it can't, sRGB is the best we have.
  return globalThis.CSS?.supports?.('color', `color-mix(in ${result}, red, blue)`) ? result : 'srgb';
}

/**
 * Mixes the colors of two stops like CSS does, `weight` is the part of the second one.
 */
function mixStopColors(a, b, weight, method) {
  // Nothing is left to see of a fully transparent color, so it takes the other one
  if (weight === 0) return { rgb: a.opacity ? a.rgb : b.rgb, opacity: a.opacity };
  if (weight === 1) return { rgb: b.opacity ? b.rgb : a.rgb, opacity: b.opacity };

  if (method !== 'srgb') {
    return readColor(`color-mix(in ${method}, ${a.color}, ${b.color} ${weight * 100}%)`);
  }
  // CSS multiplies the colors with their opacity before it mixes them
  const opacity = a.opacity * (1 - weight) + b.opacity * weight;
  const rgb = a.rgb.map((c, i) => (c * a.opacity * (1 - weight) + b.rgb[i] * b.opacity * weight) / opacity);
  return { rgb, opacity };
}

function readColor(color) {
  const { hex, opacity } = parseColor(color);
  return { rgb: (hex || '000000').match(/../g).map((c) => parseInt(c, 16)), opacity };
}

/**
 * Reads the colors of the stops and adds stops where SVG would mix two colors differently than CSS. SVG mixes them
 * evenly in sRGB and ignores the opacity, so "red, transparent" would get darker before it's gone.
 * @returns {Array<{position: number, rgb: number[], opacity: number}>}
 */
function toSvgStops(stops, method) {
  const colors = [];
  stops.forEach(({ color, position }) => {
    if (color) colors.push({ color, position, ...readColor(color) });
    else colors[colors.length - 1].hint = position;
  });

  return colors.flatMap((stop, idx) => {
    const next = colors[idx + 1];
    if (!next || stop.position === next.position) return [stop];

    const length = next.position - stop.position;
    const middle = stop.hint === undefined ? 0.5 : (stop.hint - stop.position) / length;
    const isEven = middle === 0.5 && method === 'srgb';
    if (isEven && stop.opacity === next.opacity) return [stop];

    const steps = isEven && !(stop.opacity && next.opacity) ? 1 : 16;
    const mixed = Array.from({ length: steps + 1 }, (_, i) => {
      const weight = i / steps;
      // https://www.w3.org/TR/css-images-3/#color-interpolation-hint, solved for the position
      const part = middle > 0 ? weight ** (Math.log(middle) / Math.log(0.5)) : 0;
      return { position: stop.position + length * part, ...mixStopColors(stop, next, weight, method) };
    });
    // With the hint at the next stop all of them are there, so the first color has to stay until then
    return middle === 1 ? [stop, ...mixed] : mixed;
  });
}

/**
 * Generates an SVG image for gradients, supporting degrees and keywords.
 */
export function generateGradientSVG(w, h, bgString, radius, border) {
  try {
    const match = bgString.match(/linear-gradient\((.*)\)/);
    if (!match) return null;
    const content = match[1];

    // Split by comma, ignoring commas inside parentheses (e.g. rgba())
    const parts = content.split(/,(?![^()]*\))/).map((p) => p.trim());
    if (parts.length < 2) return null;

    // 1. Read the optional first argument: a direction, a color space, or both
    // (e.g. "135deg", "to right bottom", "to right in oklab")
    let stopsStartIndex = 0;
    let direction = '';
    let method = '';
    const firstPart = parts[0].toLowerCase();
    if (/^(to |in |-?[\d.]+(deg|grad|rad|turn)\b)/.test(firstPart)) {
      stopsStartIndex = 1;
      method = firstPart.match(/\bin ([a-z\d-]+(?: \w+ hue)?)/)?.[1] ?? '';
      direction = firstPart.replace(`in ${method}`, '').trim();
    }

    // 2. Place the gradient line in the box
    const { x1, y1, x2, y2 } = getGradientLine(direction, w, h);

    // 3. Process Color Stops
    const stops = parts.slice(stopsStartIndex).flatMap(parseColorStop);
    resolveStopPositions(stops, Math.hypot(x2 - x1, y2 - y1));

    // SVG only knows stops from 0% to 100%, so make the line longer if there are others
    const from = Math.min(0, stops[0].position);
    const to = Math.max(1, stops[stops.length - 1].position);
    const pointAt = (position) => ({
      x: roundTo2(x1 + (x2 - x1) * position),
      y: roundTo2(y1 + (y2 - y1) * position),
    });
    const start = pointAt(from);
    const end = pointAt(to);

    let stopsXML = '';
    toSvgStops(stops, getMixingMethod(method, stops)).forEach(({ position, rgb, opacity }) => {
      const offset = roundTo2(((position - from) / (to - from)) * 100) + '%';
      const color = `rgb(${rgb.map(Math.round).join(', ')})`;
      stopsXML += `<stop offset="${offset}" stop-color="${color}" stop-opacity="${roundTo3(opacity)}"/>`;
    });

    let strokeAttr = '';
    if (border) {
      strokeAttr = `stroke="#${border.color}" stroke-width="${border.width}"`;
    }

    let tl = 0,
      tr = 0,
      br = 0,
      bl = 0;
    if (typeof radius === 'object' && radius !== null) {
      tl = radius.tl || 0;
      tr = radius.tr || 0;
      br = radius.br || 0;
      bl = radius.bl || 0;
    } else {
      tl = tr = br = bl = radius || 0;
    }

    const factor = Math.min(
      w / (tl + tr) || Infinity,
      h / (tr + br) || Infinity,
      w / (br + bl) || Infinity,
      h / (bl + tl) || Infinity
    );

    if (factor < 1) {
      tl *= factor;
      tr *= factor;
      br *= factor;
      bl *= factor;
    }

    // Generate absolute path based on radius bounds
    const pathD = `M ${tl} 0 L ${w - tr} 0 A ${tr} ${tr} 0 0 1 ${w} ${tr} L ${w} ${h - br} A ${br} ${br} 0 0 1 ${w - br} ${h} L ${bl} ${h} A ${bl} ${bl} 0 0 1 0 ${h - bl} L 0 ${tl} A ${tl} ${tl} 0 0 1 ${tl} 0 Z`;

    const svg = `
      <svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
          <defs>
            <linearGradient id="grad" gradientUnits="userSpaceOnUse" x1="${start.x}" y1="${start.y}" x2="${end.x}" y2="${end.y}">
              ${stopsXML}
            </linearGradient>
          </defs>
          <path d="${pathD}" fill="url(#grad)" ${strokeAttr} />
      </svg>`;

    return 'data:image/svg+xml;base64,' + btoa(svg.trim());
  } catch (e) {
    console.warn('Gradient generation failed:', e);
    return null;
  }
}

export function generateBlurredSVG(w, h, color, radius, blurPx) {
  const padding = blurPx * 3;
  const fullW = w + padding * 2;
  const fullH = h + padding * 2;
  const x = padding;
  const y = padding;
  let shapeTag;
  const isCircle = radius >= Math.min(w, h) / 2 - 1 && Math.abs(w - h) < 2;

  if (isCircle) {
    const cx = x + w / 2;
    const cy = y + h / 2;
    const rx = w / 2;
    const ry = h / 2;
    shapeTag = `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="#${color}" filter="url(#f1)" />`;
  } else {
    shapeTag = `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${radius}" ry="${radius}" fill="#${color}" filter="url(#f1)" />`;
  }

  const svg = `
  <svg xmlns="http://www.w3.org/2000/svg" width="${fullW}" height="${fullH}" viewBox="0 0 ${fullW} ${fullH}">
    <defs>
      <filter id="f1" x="-50%" y="-50%" width="200%" height="200%">
        <feGaussianBlur in="SourceGraphic" stdDeviation="${blurPx}" />
      </filter>
    </defs>
    ${shapeTag}
  </svg>`;

  return {
    data: 'data:image/svg+xml;base64,' + btoa(svg.trim()),
    padding: padding,
  };
}

// src/utils.js

// ... (keep all existing exports) ...

/**
 * Traverses the target DOM and collects all unique font-family names used.
 */
export function getUsedFontFamilies(root) {
  const families = new Set();

  function scan(node) {
    if (node.nodeType === 1) {
      // Element
      const style = window.getComputedStyle(node);
      const fontList = style.fontFamily.split(',');
      // The first font in the stack is the primary one
      const primary = fontList[0].trim().replace(/['"]/g, '');
      if (primary) families.add(primary);
    }
    for (const child of node.childNodes) {
      scan(child);
    }
  }

  // Handle array of roots or single root
  const elements = Array.isArray(root) ? root : [root];
  elements.forEach((el) => {
    const node = typeof el === 'string' ? document.querySelector(el) : el;
    if (node) scan(node);
  });

  return families;
}

// Helper to extract a clean URL from a CSS `src` string. Exported so
// getFontsFromStyleSheets can be unit-tested against synthetic CSSOM.
function extractFontUrl(srcStr) {
  // Look for url("..."), url('...'), or url(...).
  // Prefer woff/ttf/otf; fall back to whatever is available.
  const matches = srcStr.match(/url\((['"]?)(.*?)\1\)/g);
  if (!matches) return null;

  let chosenUrl = null;
  for (const match of matches) {
    const urlRaw = match.replace(/url\((['"]?)(.*?)\1\)/, '$2');
    // Skip data URIs for now (unless we want to support base64 embedding).
    if (urlRaw.startsWith('data:')) continue;

    if (urlRaw.includes('.ttf') || urlRaw.includes('.otf') || urlRaw.includes('.woff')) {
      chosenUrl = urlRaw;
      break;
    }
    if (!chosenUrl) chosenUrl = urlRaw;
  }
  return chosenUrl;
}

/**
 * Extract PowerPoint speaker-notes text from a slide root element.
 *
 * DOM convention: any descendant of the slide root carrying a
 * `data-pptx-notes` attribute contributes its text content to the
 * slide's speaker-notes pane. Elements without the attribute are
 * ignored; elements with the attribute but no text content are ignored
 * (so a stray empty `<template data-pptx-notes>` is harmless).
 *
 * Multiple annotated elements concatenate in document order, separated
 * by a blank line.
 *
 * Three usage patterns work interchangeably:
 *
 *   <template data-pptx-notes>
 *     Speaker notes here. `<template>` content is inert in the DOM so
 *     the notes never render on-slide.
 *   </template>
 *
 *   <div data-pptx-notes hidden>
 *     Also fine. `hidden` keeps the div off-slide visually.
 *   </div>
 *
 *   <p data-pptx-notes style="display: none">
 *     Any element, hidden however you prefer.
 *   </p>
 *
 * If the annotated element is visible (no `hidden`, no CSS `display:
 * none`), its text will appear both on the slide and in the notes pane.
 * That is user error, not a defect of this extractor.
 *
 * @param {Element} root
 * @returns {string} Notes text, trimmed. Empty string if no notes.
 */
export function extractSpeakerNotesFromElement(root) {
  if (!root || typeof root.querySelectorAll !== 'function') return '';
  const nodes = root.querySelectorAll('[data-pptx-notes]');
  const parts = [];
  for (const node of Array.from(nodes)) {
    // <template> stores its markup in a DocumentFragment on `.content`;
    // its own `.textContent` is empty. Fall back to `.textContent` for
    // every other element type.
    const isTemplate = (node?.tagName || '').toLowerCase() === 'template';
    const raw = isTemplate && node.content ? node.content.textContent : node.textContent;
    if (!raw) continue;
    const trimmed = raw.trim();
    if (trimmed) parts.push(trimmed);
  }
  return parts.join('\n\n');
}

/**
 * Scans document.styleSheets to find @font-face URLs for the requested families.
 * Returns an array of { name, url } objects.
 * Walk a list of CSSStyleSheet-like objects and collect @font-face
 * declarations whose family matches usedFamilies.
 *
 * Recurses into @import rules so that a `theme.css` containing
 * `@import url('./fonts.css');` still surfaces the @font-face
 * declarations inside `fonts.css`. Without this, a common CSS
 * organisation (imports for shared type stacks) silently produces an
 * empty embedded-font list.
 *
 * Extracted from getAutoDetectedFonts so it can be exercised in unit
 * tests without depending on document.styleSheets.
 *
 * @param {Set<string>} usedFamilies
 * @param {ArrayLike<CSSStyleSheet>} styleSheets
 * @returns {Array<{name: string, url: string, weight: string, style: string}>}
 */
/**
 * Resolves a potentially relative CSS URL against an owning stylesheet href
 * while defensively anchoring relative base URLs against document.baseURI or
 * window.location.href to prevent `TypeError: Invalid base URL` in headless / jsdom environments.
 *
 * @param {string} url - Target asset URL
 * @param {string | null | undefined} rawBase - Owning stylesheet href or base path
 * @returns {string} Fully-qualified or resolved URL string
 */
export function resolveCssUrl(url, rawBase) {
  if (!url || !rawBase) return url;
  try {
    const docBase =
      (typeof document !== 'undefined' && document.baseURI) ||
      (typeof window !== 'undefined' && window.location && window.location.href) ||
      undefined;
    const absoluteBase = docBase ? new URL(rawBase, docBase).href : rawBase;
    return new URL(url, absoluteBase).href;
  } catch {
    return url;
  }
}

/**
 * Scans raw CSS text for `@import` statements and extracts resolved stylesheet URLs.
 * Supports both `@import url(...)` and bare string `@import "..."` syntax.
 *
 * @param {string} cssText - Raw CSS content
 * @param {string} [baseHref] - Stylesheet base URL for resolving relative import paths
 * @returns {string[]} Array of unique resolved import URLs
 */
export function parseImportUrlsFromCssText(cssText, baseHref) {
  if (!cssText) return [];
  const importRegex = /@import\s+(?:url\(\s*['"]?([^'")]+)['"]?\s*\)|['"]([^'"]+)['"])/gi;
  const urls = [];
  let match;
  while ((match = importRegex.exec(cssText)) !== null) {
    const rawUrl = match[1] || match[2];
    if (rawUrl) {
      const trimmed = rawUrl.trim();
      const resolved = resolveCssUrl(trimmed, baseHref);
      if (resolved && !urls.includes(resolved)) {
        urls.push(resolved);
      }
    }
  }
  return urls;
}

/**
 * Parses @font-face declarations from raw CSS text string.
 * Used as a fallback when document.styleSheets[i].cssRules is blocked by CORS.
 */
export function parseFontFacesFromCssText(cssText, usedFamilies, baseHref) {
  const foundFonts = [];
  const processedUrls = new Set();

  const fontFaceRegex = /@font-face\s*\{([^}]+)\}/gi;
  let match;
  while ((match = fontFaceRegex.exec(cssText)) !== null) {
    const block = match[1];
    const familyMatch = /font-family\s*:\s*['"]?([^;'"]+)['"]?/i.exec(block);
    if (!familyMatch) continue;
    const familyName = familyMatch[1].trim();

    let matchedFamily = null;
    if (usedFamilies.has(familyName)) {
      matchedFamily = familyName;
    } else {
      for (const fam of usedFamilies) {
        if (fam.toLowerCase() === familyName.toLowerCase()) {
          matchedFamily = fam;
          break;
        }
      }
    }
    if (!matchedFamily) continue;

    const srcMatch = /src\s*:\s*([^;]+)/i.exec(block);
    if (!srcMatch) continue;

    let url = extractFontUrl(srcMatch[1]);
    // Relative URLs in fetched CSS text are relative to the stylesheet href,
    // not the document; resolve them when the caller provides the base.
    if (url && baseHref) {
      url = resolveCssUrl(url, baseHref);
    }
    if (url && !processedUrls.has(url)) {
      processedUrls.add(url);
      const weightMatch = /font-weight\s*:\s*([^;]+)/i.exec(block);
      const styleMatch = /font-style\s*:\s*([^;]+)/i.exec(block);
      const weight = weightMatch ? weightMatch[1].trim() : '400';
      const fontStyle = styleMatch ? styleMatch[1].trim().toLowerCase() : 'normal';

      foundFonts.push({ name: matchedFamily, url, weight, style: fontStyle });
    }
  }
  return foundFonts;
}

export function getFontsFromStyleSheets(usedFamilies, styleSheets, blockedHrefs = null) {
  const foundFonts = [];
  const processedUrls = new Set();
  const visitedSheets = new Set(); // Guard against cyclic @import graphs.

  const walk = (sheet) => {
    if (!sheet || visitedSheets.has(sheet)) return;
    visitedSheets.add(sheet);

    let rules;
    try {
      rules = sheet.cssRules || sheet.rules;
    } catch (e) {
      // SecurityError is common for cross-origin sheets (Google Fonts etc.);
      // record sheet.href for asynchronous fetch fallback.
      if (sheet.href && blockedHrefs) {
        blockedHrefs.add(sheet.href);
      }
      console.warn('Cannot scan stylesheet for fonts (CORS restriction):', sheet.href, e && e.message);
      return;
    }
    if (!rules) return;

    for (const rule of Array.from(rules)) {
      // CSSImportRule (type === 3): recurse into the imported sheet so
      // that `@import url('./fonts.css')` in a top-level stylesheet
      // still surfaces its @font-face rules.
      if (rule.constructor.name === 'CSSImportRule' || rule.type === 3) {
        walk(rule.styleSheet);
        continue;
      }

      if (rule.constructor.name === 'CSSFontFaceRule' || rule.type === 5) {
        const familyName = rule.style.getPropertyValue('font-family').replace(/['"]/g, '').trim();

        if (!usedFamilies.has(familyName)) continue;

        const src = rule.style.getPropertyValue('src');
        let url = extractFontUrl(src);

        // Browsers return @font-face src URLs exactly as written in the CSS.
        // For external stylesheets (e.g. assets/deck.css declaring
        // src: url('fonts/x.woff2')) those URLs are relative to the
        // stylesheet, but a later fetch() resolves them against the document
        // base — a silent embed failure and system-font fallback. Resolve
        // against the owning stylesheet's href when it has one; hrefless
        // (inline <style>) sheets already resolve correctly at fetch time.
        if (url) {
          const base = (rule.parentStyleSheet && rule.parentStyleSheet.href) || sheet.href;
          if (base) {
            url = resolveCssUrl(url, base);
          }
        }

        if (url && !processedUrls.has(url)) {
          processedUrls.add(url);
          // Preserve font-weight and font-style so downstream grouping can
          // classify each @font-face declaration into one of PowerPoint's
          // four embedded-font slots (regular / bold / italic / boldItalic).
          const weight = rule.style.getPropertyValue('font-weight').trim() || '400';
          const fontStyle = (rule.style.getPropertyValue('font-style').trim() || 'normal').toLowerCase();
          foundFonts.push({ name: familyName, url: url, weight: weight, style: fontStyle });
        }
      }
    }
  };

  for (const sheet of Array.from(styleSheets || [])) {
    walk(sheet);
  }

  return foundFonts;
}

/**
 * Scans document.styleSheets and document links to find @font-face URLs for the requested
 * families. Returns an array of { name, url, weight, style } objects.
 * Includes asynchronous fetch fallback for cross-origin stylesheets (e.g. Google Fonts
 * included without crossorigin="anonymous").
 */
export async function getAutoDetectedFonts(usedFamilies) {
  const blockedHrefs = new Set();
  const fontEntries = getFontsFromStyleSheets(usedFamilies, document.styleSheets, blockedHrefs);

  if (typeof document !== 'undefined') {
    const links = document.querySelectorAll('link[rel="stylesheet"]');
    links.forEach((link) => {
      if (link.href && (link.href.includes('fonts.googleapis.com') || link.href.includes('fonts.gstatic.com'))) {
        blockedHrefs.add(link.href);
      }
    });
  }

  if (blockedHrefs.size > 0 && typeof fetch !== 'undefined') {
    const visitedHrefs = new Set();
    const existingUrls = new Set(fontEntries.map((f) => f.url));

    const fetchSheetRecursively = async (href) => {
      if (!href || visitedHrefs.has(href)) return;
      visitedHrefs.add(href);
      try {
        const res = await fetch(href);
        if (!res.ok) return;
        const cssText = await res.text();
        const fonts = parseFontFacesFromCssText(cssText, usedFamilies, href);
        for (const f of fonts) {
          if (!existingUrls.has(f.url)) {
            existingUrls.add(f.url);
            fontEntries.push(f);
          }
        }

        // Recurse into nested @import URLs if present
        const importedUrls = parseImportUrlsFromCssText(cssText, href);
        for (const impUrl of importedUrls) {
          await fetchSheetRecursively(impUrl);
        }
      } catch (e) {
        console.warn('Failed to fetch cross-origin stylesheet fallback for fonts:', href, e);
      }
    };

    await Promise.all(Array.from(blockedHrefs).map((href) => fetchSheetRecursively(href)));
  }

  return fontEntries;
}

/**
 * Map a CSS font-weight / font-style pair into one of the four slots
 * that PowerPoint's embedded-font list supports: regular, bold, italic,
 * boldItalic. Anything at weight >= 600 counts as bold; italic/oblique
 * counts as italic.
 *
 * Exported so callers can classify a family's variants ahead of grouping,
 * and so the classification is unit-testable.
 */
export function classifyFontVariant(weight, style) {
  const wRaw = String(weight || '400')
    .toLowerCase()
    .trim();
  let w = parseInt(wRaw, 10);
  if (isNaN(w)) {
    if (wRaw === 'bold' || wRaw === 'bolder') w = 700;
    else if (wRaw === 'lighter') w = 300;
    else w = 400;
  }
  const isBold = w >= 600;
  const sRaw = String(style || 'normal').toLowerCase();
  const isItalic = sRaw === 'italic' || sRaw === 'oblique';
  if (isBold && isItalic) return 'boldItalic';
  if (isBold) return 'bold';
  if (isItalic) return 'italic';
  return 'regular';
}

/**
 * Detect when multiple @font-face declarations for the same family map
 * into the same PowerPoint slot with materially different weights.
 *
 * PowerPoint's embedded-font model only exposes four slots per family
 * (regular / bold / italic / boldItalic). CSS weight 700 (Bold) and
 * weight 900 (Black) both classify as `bold`; the second one silently
 * loses glyphs during embed. This is a real workflow surprise for anyone
 * declaring `font-family: 'Inter'; font-weight: 900` alongside 700.
 *
 * Returns an array of { family, variant, weights } collision descriptors
 * so callers can emit an actionable warning.
 *
 * @param {Array<{name: string, weight?: string|number, style?: string}>} fontEntries
 */
export function detectVariantSlotCollisions(fontEntries) {
  const seen = new Map(); // key = "family::variant" -> Set of weight strings
  for (const f of fontEntries) {
    const variant = classifyFontVariant(f.weight, f.style);
    const key = f.name + '::' + variant;
    if (!seen.has(key)) seen.set(key, new Set());
    seen.get(key).add(String(f.weight ?? '400').trim());
  }
  const collisions = [];
  for (const [key, weights] of seen) {
    if (weights.size < 2) continue;
    const [family, variant] = key.split('::');
    collisions.push({ family, variant, weights: Array.from(weights).sort() });
  }
  return collisions;
}

/**
 * Split a text node's value into line segments for an element whose effective
 * CSS `white-space` preserves author line breaks (`pre`, `pre-wrap`, `pre-line`).
 *
 * Returns `[{ text, breakLine }]` where `breakLine` marks a hard line break after
 * that segment (PptxGenJS `breakLine`). Pure string logic — no DOM/canvas — so it
 * is unit-testable in isolation.
 *
 * Rules (per CSS Text spec):
 *  - `pre` / `pre-wrap`: keep newlines AND runs of spaces; tabs become spaces
 *    (PPTX text runs have no tab stops).
 *  - `pre-line`: keep newlines but collapse runs of spaces/tabs.
 *  - A single newline right after a `<pre>` start tag is ignored (HTML parsing).
 *  - A single trailing newline on the last text node is the line terminator and
 *    is dropped, so `<pre>a\n</pre>` is one line, not one line + a blank one.
 */
export function splitPreformattedText(value, whiteSpace, options = {}) {
  const { isFirstChild = false, isLastChild = false, isPre = false, textTransform = 'none' } = options;

  let raw = String(value).replace(/\r\n?/g, '\n');
  if (isFirstChild && isPre && raw[0] === '\n') raw = raw.slice(1);
  raw = whiteSpace === 'pre-line' ? raw.replace(/[ \t]+/g, ' ') : raw.replace(/\t/g, '    ');
  if (isLastChild) raw = raw.replace(/\n$/, '');
  if (!raw.length) return [];

  const transform = (s) => {
    if (textTransform === 'uppercase') return s.toUpperCase();
    if (textTransform === 'lowercase') return s.toLowerCase();
    if (textTransform === 'capitalize') return s.replace(/\b\w/g, (c) => c.toUpperCase());
    return s;
  };

  const lines = raw.split('\n');
  return lines.map((line, i) => ({ text: transform(line), breakLine: i < lines.length - 1 }));
}

// Read the browser's rendered lines without changing the DOM. Most text
// nodes have one fragment. Only wrapped nodes need a per-character walk.
export function measureTextFragments(node, start, end) {
  const range = document.createRange();
  range.setStart(node, start);
  range.setEnd(node, end);
  const rects = Array.from(range.getClientRects?.() ?? []).filter((rect) => rect.width > 0);
  if (rects.length < 2 || rects.every((rect) => Math.abs(rect.top - rects[0].top) < 0.5)) {
    return [{ start, end, rect: rects[0] }];
  }

  const fragments = [];
  let lineStart = start;
  let lineRect;
  let offset = start;
  range.setStart(node, start);
  for (const character of node.data.slice(start, end)) {
    range.setStart(node, offset);
    range.setEnd(node, offset + character.length);
    const rect = range.getBoundingClientRect();
    if (rect.width > 0) {
      if (lineRect && Math.abs(rect.top - lineRect.top) >= 0.5) {
        fragments.push({ start: lineStart, end: offset, rect: lineRect });
        lineStart = offset;
      }
      lineRect = rect;
    }
    offset += character.length;
  }
  fragments.push({ start: lineStart, end, rect: lineRect });
  return fragments;
}

function startsAnotherTextLine(previous, next) {
  if (!previous || !next) return false;
  const overlap = Math.min(previous.bottom, next.bottom) - Math.max(previous.top, next.top);
  return overlap < Math.min(previous.height, next.height) / 2;
}

export function collectTextParts(
  node,
  parentStyle,
  scale,
  activeHyperlink = null,
  isRoot = true,
  inheritedOpacity = 1,
  lineFlow = null
) {
  const parts = [];
  let hyperlink = activeHyperlink;

  // Hyperlink inheritance: If no hyperlink is active, check if this node is an <a> or inside one.
  if (!hyperlink && node.nodeType === 1) {
    const aNode = node.closest('a');
    if (aNode) {
      const href = aNode.getAttribute('href');
      if (href) {
        hyperlink = { url: href, tooltip: aNode.getAttribute('title') || undefined };
      }
    }
  }

  // Check for CSS Content (::before) - often used for icons
  if (node.nodeType === 1) {
    const beforeStyle = window.getComputedStyle(node, '::before');
    const content = beforeStyle.content;
    if (content && content !== 'none' && content !== 'normal' && content !== '""') {
      // Strip quotes
      const cleanContent = content.replace(/^['"]|['"]$/g, '');
      if (cleanContent.trim()) {
        const textOpts = getTextStyle(beforeStyle, scale, false, inheritedOpacity);
        if (hyperlink) textOpts.hyperlink = hyperlink;

        // Apply __spc_ suffix if charSpacing is defined
        if (textOpts.charSpacing !== undefined) {
          const spcVal = Math.round(textOpts.charSpacing * 100);
          if (textOpts.fontFace) {
            textOpts.fontFace = `${textOpts.fontFace}__spc_${spcVal}`;
          }
        }

        const trailSpace = cleanContent.endsWith(' ') || cleanContent.endsWith('\xa0') ? '' : ' ';
        parts.push({
          text: cleanContent + trailSpace, // Add space after icon
          options: textOpts,
        });
      }
    }
  }

  let trimNextLeading = false;

  node.childNodes.forEach((child, index) => {
    if (child.nodeType === 3) {
      // Honor CSS white-space: pre / pre-wrap / pre-line preserve author line
      // breaks (and, except pre-line, runs of spaces). Without this, every newline
      // and indent inside a <pre> / white-space:pre(-wrap) block is collapsed to a
      // single space and multi-line content renders as one run.
      const wsStyle = node.nodeType === 1 ? window.getComputedStyle(node) : parentStyle;
      const whiteSpace = wsStyle.whiteSpace || 'normal';
      if (whiteSpace === 'pre' || whiteSpace === 'pre-wrap' || whiteSpace === 'pre-line') {
        const segs = splitPreformattedText(child.nodeValue, whiteSpace, {
          isFirstChild: index === 0,
          isLastChild: index === node.childNodes.length - 1,
          isPre: node.nodeType === 1 && (node.tagName || '').toLowerCase() === 'pre',
          textTransform: wsStyle.textTransform,
        });
        if (segs.length) {
          if (node.nodeType === 1) {
            const tag = (node.tagName || '').toLowerCase();
            if (tag === 'del' || tag === 's' || tag === 'strike') baseOpts.strike = true;
            if (tag === 'sup') baseOpts.superscript = true;
            if (tag === 'sub') baseOpts.subscript = true;
          }
          const baseOpts = getTextStyle(wsStyle, scale, !isRoot, inheritedOpacity);
          if (hyperlink) baseOpts.hyperlink = hyperlink;
          if (baseOpts.charSpacing !== undefined && baseOpts.fontFace) {
            baseOpts.fontFace = `${baseOpts.fontFace}__spc_${Math.round(baseOpts.charSpacing * 100)}`;
          }
          // Naked text node: don't paint the parent background as a text highlight if it's block-level.
          const display = wsStyle.display || '';
          const isBlock = ['block', 'flex', 'grid', 'table', 'list-item'].includes(String(display).toLowerCase());
          if (isBlock) {
            delete baseOpts.highlight;
          }
          segs.forEach((seg) => {
            parts.push({
              text: seg.text,
              options: seg.breakLine ? { ...baseOpts, breakLine: true } : { ...baseOpts },
            });
          });
        }
        trimNextLeading = false;
        return;
      }

      // Text (white-space: normal / nowrap — collapse runs of whitespace)
      let val = child.nodeValue.replace(/[\n\r\t]+/g, ' ').replace(/\s{2,}/g, ' ');

      const trimLeading = index === 0 || trimNextLeading;
      if (trimLeading) val = val.trimStart();
      trimNextLeading = false;
      if (index === node.childNodes.length - 1) val = val.trimEnd();

      if (val) {
        // Use parent style if child is text node, otherwise current style
        const styleToUse = node.nodeType === 1 ? window.getComputedStyle(node) : parentStyle;
        const transform = styleToUse.textTransform;
        if (transform === 'uppercase') val = val.toUpperCase();
        else if (transform === 'lowercase') val = val.toLowerCase();
        else if (transform === 'capitalize') val = val.replace(/\b\w/g, (c) => c.toUpperCase());

        const textOpts = getTextStyle(styleToUse, scale, !isRoot, inheritedOpacity);
        if (node.nodeType === 1) {
          const tag = (node.tagName || '').toLowerCase();
          if (tag === 'del' || tag === 's' || tag === 'strike') textOpts.strike = true;
          if (tag === 'sup') textOpts.superscript = true;
          if (tag === 'sub') textOpts.subscript = true;
        }

        if (hyperlink) textOpts.hyperlink = hyperlink;

        // Apply __spc_ suffix if charSpacing is defined
        if (textOpts.charSpacing !== undefined) {
          const spcVal = Math.round(textOpts.charSpacing * 100);
          if (textOpts.fontFace) {
            textOpts.fontFace = `${textOpts.fontFace}__spc_${spcVal}`;
          }
        }

        // BUG FIX: Avoid rendering the parent's background as a text highlight for naked text nodes.
        // The parent container's background is typically already rendered as a Shape Fill.
        // Only delete the highlight if the parent display is block-level.
        if (child.nodeType === 3 && textOpts.highlight) {
          const display = styleToUse.display || '';
          const isBlock = ['block', 'flex', 'grid', 'table', 'list-item'].includes(String(display).toLowerCase());
          if (isBlock) {
            delete textOpts.highlight;
          }
        }

        const fragments = lineFlow ? measureTextFragments(child, 0, child.length) : [];
        if (fragments.length === 0 || (fragments.length === 1 && !fragments[0].rect)) {
          parts.push({ text: val, options: textOpts });
          return;
        }
        for (let fragmentIndex = 0; fragmentIndex < fragments.length; fragmentIndex++) {
          const fragment = fragments[fragmentIndex];
          let text =
            fragments.length === 1
              ? val
              : child.data
                  .slice(fragment.start, fragment.end)
                  .replace(/[\n\r\t]+/g, ' ')
                  .replace(/\s{2,}/g, ' ');
          if (fragments.length > 1) {
            if (fragmentIndex === 0 && trimLeading) text = text.trimStart();
            if (fragmentIndex === fragments.length - 1 && index === node.childNodes.length - 1) text = text.trimEnd();
            if (transform === 'uppercase') text = text.toUpperCase();
            else if (transform === 'lowercase') text = text.toLowerCase();
            else if (transform === 'capitalize') text = text.replace(/\b\w/g, (c) => c.toUpperCase());
          }
          const softBreak = fragmentIndex > 0 || startsAnotherTextLine(lineFlow.rect, fragment.rect);
          if (text) parts.push({ text, options: softBreak ? { ...textOpts, softBreakBefore: true } : textOpts });
          if (fragment.rect) lineFlow.rect = fragment.rect;
        }
      }
    } else if (child.nodeType === 1) {
      if ((child?.tagName || '').toLowerCase() === 'br') {
        if (parts.length > 0) {
          const lastPart = parts[parts.length - 1];
          if (lastPart.text && typeof lastPart.text === 'string') {
            lastPart.text = lastPart.text.trimEnd();
          }
        }
        parts.push({ text: '', options: { breakLine: true } });
        if (lineFlow) lineFlow.rect = null;
        trimNextLeading = true;
      } else {
        const isBlock = ['div', 'p', 'li'].includes((child?.tagName || '').toLowerCase());
        if (isBlock && parts.length > 0 && !parts[parts.length - 1].options?.breakLine) {
          parts.push({ text: '', options: { breakLine: true } });
        }

        if (isBlock && lineFlow) lineFlow.rect = null;
        const childParts = collectTextParts(child, parentStyle, scale, hyperlink, false, inheritedOpacity, lineFlow);
        if (childParts.length > 0) parts.push(...childParts);

        if (isBlock) {
          parts.push({ text: '', options: { breakLine: true } });
          trimNextLeading = true;
        }
      }
    }
  });

  // Check for CSS Content (::after) - often used for icons
  if (node.nodeType === 1) {
    const afterStyle = window.getComputedStyle(node, '::after');
    const content = afterStyle.content;
    if (content && content !== 'none' && content !== 'normal' && content !== '""') {
      // Strip quotes
      const cleanContent = content.replace(/^['"]|['"]$/g, '');
      if (cleanContent.trim()) {
        const textOpts = getTextStyle(afterStyle, scale, false, inheritedOpacity);
        if (hyperlink) textOpts.hyperlink = hyperlink;

        // Apply __spc_ suffix if charSpacing is defined
        if (textOpts.charSpacing !== undefined) {
          const spcVal = Math.round(textOpts.charSpacing * 100);
          if (textOpts.fontFace) {
            textOpts.fontFace = `${textOpts.fontFace}__spc_${spcVal}`;
          }
        }

        const leadSpace = cleanContent.startsWith(' ') || cleanContent.startsWith('\xa0') ? '' : ' ';
        parts.push({
          text: leadSpace + cleanContent, // Add space before icon/content
          options: textOpts,
        });
      }
    }
  }

  // Cleanup potential trailing empty breakLines
  while (parts.length > 0 && parts[parts.length - 1].options?.breakLine && parts[parts.length - 1].text === '') {
    parts.pop();
  }

  return parts;
}
