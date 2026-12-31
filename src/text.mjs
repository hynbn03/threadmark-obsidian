export function normalizeRenderedText(text) {
  return text.replace(/\s+/g, " ").trim();
}

export function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function uniqueBy(items, keyOf) {
  const seen = new Set();
  return items.filter(item => {
    const key = keyOf(item);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function commaList(value) {
  return value.split(",").map(part => part.trim()).filter(Boolean);
}
