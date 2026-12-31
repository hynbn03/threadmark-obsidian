import { uniqueBy } from "./text.mjs";
import { AREA_APPEARANCES, AREA_EMPHASES, UNCATEGORIZED_AREA } from "./config.mjs";

let PickerLibrary = null;

export function configuredAreas(plugin) {
  return uniqueAreas([...plugin.getAreas(), UNCATEGORIZED_AREA]);
}

export async function updatePluginAreaOption(plugin, key, area, value) {
  const color = key === "areaStyles";
  const allowed = color ? null : key === "areaEmphases" ? AREA_EMPHASES : AREA_APPEARANCES;
  if (allowed && !allowed.includes(value)) return;
  const options = parseAreaOptions(plugin.settings[key], allowed);
  options.set(normalizeAreaKey(area), value);
  plugin.settings[key] = serializeAreaOptions(options, configuredAreas(plugin), color ? generateAreaColor : null);
  await plugin.saveSettings();
}

export function applyAreaStyle(plugin, area, elements, color = plugin.getAreaColor(area || UNCATEGORIZED_AREA)) {
  const contrast = getReadableTextColor(color);
  const appearance = plugin.getAreaAppearanceFor(area);
  const emphasis = plugin.getAreaEmphasisFor(area);
  for (const el of elements) {
    el.style.setProperty("--dpc-area-color", color);
    el.style.setProperty("--dpc-area-contrast", contrast);
    el.dataset.dpcAppearance = appearance;
    el.dataset.dpcEmphasis = emphasis;
  }
}

export function formatTagLabel(value) {
  try {
    return decodeURIComponent(value).replace(/_/g, " ");
  } catch {
    return value.replace(/_/g, " ");
  }
}

export function parseAreaOptions(text, allowedValues) {
  const result = new Map();
  for (const line of String(text || "").split(/\r?\n/)) {
    const match = line.trim().match(/^(.+?)\s*[:=]\s*(.+)$/);
    if (!match) continue;
    const key = match[1] === "미분류" ? UNCATEGORIZED_AREA : normalizeAreaKey(match[1]);
    const value = match[2].trim();
    if (key && value && (!allowedValues || allowedValues.includes(value))) result.set(key, value);
  }
  return result;
}

export function serializeAreaOptions(options, areas, fallback) {
  const emitted = new Set();
  const lines = [];
  for (const area of areas) {
    const key = normalizeAreaKey(area);
    const value = options.get(key) || fallback?.(key);
    if (!value) continue;
    emitted.add(key);
    lines.push((key === UNCATEGORIZED_AREA ? "미분류" : key) + "=" + value);
  }
  for (const [key, value] of options) {
    if (!emitted.has(key)) lines.push(key + "=" + value);
  }
  return lines.join("\n");
}

export const uniqueAreas = areas => uniqueBy(areas, normalizeAreaKey);

export function normalizeAreaKey(area) {
  return formatTagLabel(String(area || "").replace(/^#area\//, ""))
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeAreaAppearance(value) {
  return AREA_APPEARANCES.includes(value) ? value : "pill";
}

export function getPickerLibrary() {
  if (PickerLibrary !== null) {
    return PickerLibrary;
  }

  try {
    PickerLibrary = require("vanilla-picker/csp");
  } catch {
    PickerLibrary = undefined;
    return;
  }
  // Use the same picker with or without inline style permission.
  try {
    const style = document.createElement("style");
    style.textContent = DPC_PICKER_CSS;
    document.head.appendChild(style);
    PickerLibrary.StyleElement = style;
  } catch {
    // The host may supply the stylesheet itself.
  }

  return PickerLibrary;
}

export function normalizeCssColor(value) {
  const color = String(value || "").trim();
  if (!color) {
    return "";
  }

  const hex = normalizeHexColor(color);
  if (hex) {
    return hex;
  }

  if (typeof CSS !== "undefined" && CSS.supports?.("color", color)) {
    return color;
  }

  return "";
}

export function normalizeHexColor(value) {
  const color = String(value || "").trim();
  const shortHex = color.match(/^#?([0-9a-f]{3})$/i);
  if (shortHex) {
    return `#${shortHex[1]
      .split("")
      .map((char) => char + char)
      .join("")}`.toUpperCase();
  }

  const fullHex = color.match(/^#?([0-9a-f]{6})$/i);
  if (fullHex) {
    return `#${fullHex[1]}`.toUpperCase();
  }

  return "";
}

export function generateAreaColor(area) {
  const source = String(area || "default");
  let hash = 0;
  for (let i = 0; i < source.length; i += 1) {
    hash = (hash * 31 + source.charCodeAt(i)) % 360;
  }
  return `hsl(${hash} 72% 48%)`;
}

export function getReadableTextColor(color) {
  const text = String(color).trim();
  const hex = text.startsWith("#") && normalizeHexColor(text)?.slice(1);
  if (!hex) return "white";
  const red = Number.parseInt(hex.slice(0, 2), 16);
  const green = Number.parseInt(hex.slice(2, 4), 16);
  const blue = Number.parseInt(hex.slice(4, 6), 16);
  const luminance = (red * 299 + green * 587 + blue * 114) / 1000;
  return luminance > 150 ? "#111827" : "white";
}
