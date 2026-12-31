import { UNCATEGORIZED_AREA } from "./config.mjs";
import { normalizeAreaKey } from "./areas.mjs";
import { plannerMarkdownLines } from "./source.mjs";

export function explicitArea(line) {
  return line?.match(/(?:^|\s)#area\/([^\s#]+)/)?.[1] || "";
}

function* headings(lines, areas) {
  const names = new Map(areas.map(name => [normalizeAreaKey(name), name]));
  names.set(UNCATEGORIZED_AREA, UNCATEGORIZED_AREA);
  for (const i of plannerMarkdownLines(lines)) {
    const heading = lines[i].match(/^ {0,3}(#{1,6})(?:[ \t]+(.*)|$)/);
    if (!heading) continue;
    const level = heading[1].length;
    const text = (heading[2] || "").replace(/\s+#+\s*$/, "").trim();
    const key = normalizeAreaKey(explicitArea(text) || text);
    yield { index: i, level, area: names.get(key) };
  }
}

// Only ancestors of the cursor count. An unrelated sibling closes the old section.
export function headingArea(lines, areas) {
  const stack = [];
  for (const { level, area } of headings(lines, areas)) {
    stack.length = level;
    stack[level - 1] = area;
  }
  return stack.reverse().find(Boolean) || "";
}

export function areaInsertRange(lines, section, areas, taskLine) {
  const wanted = normalizeAreaKey(explicitArea(taskLine)) || UNCATEGORIZED_AREA;
  let first, target;
  for (const head of headings(lines, areas)) {
    if (head.index < section.from) continue;
    if (head.index >= section.to) break;
    if (target && (head.level <= target.level || head.area)) {
      return { from: target.index + 1, to: head.index };
    }
    if (!head.area) continue;
    first ??= head.index;
    if (normalizeAreaKey(head.area) === wanted) target = head;
  }
  if (target) return { from: target.index + 1, to: section.to };
  return { from: section.from, to: first ?? section.to };
}

export function defaultArea(plugin, editor, line = editor?.getCursor?.().line) {
  const settings = plugin.settings;
  if (settings.areaFromHeading && line > 0) {
    const before = editor.getRange({ line: 0, ch: 0 }, { line, ch: 0 });
    const area = headingArea(before.split("\n"), plugin.getAreas());
    if (area) return area;
  }
  return settings.rememberArea ? settings.lastArea || "" : "";
}

export function timelineArea(plugin, path) {
  const file = plugin.settings.areaFromHeading && path && plugin.app.vault.getAbstractFileByPath(path);
  return defaultArea(plugin, file ? plugin.findOpenPlannerEditor(file) : null);
}

export function initialArea(plugin, inferred) {
  if (inferred) return inferred;
  if (!plugin.settings.useFirstArea || plugin.settings.areaFromHeading || plugin.settings.rememberArea) return UNCATEGORIZED_AREA;
  return plugin.getAreas()[0] || UNCATEGORIZED_AREA;
}

export async function rememberArea(plugin, area) {
  if (!plugin.settings.rememberArea) return;
  const next = !area || area === UNCATEGORIZED_AREA ? "" :
    plugin.getAreas().find(name => normalizeAreaKey(name) === normalizeAreaKey(area)) || area;
  if (next === plugin.settings.lastArea) return;
  plugin.settings.lastArea = next;
  // Saving a preference must not refresh the timeline or retry an already saved task.
  try {
    await plugin.saveData(plugin.settings);
  } catch (error) {
    console.warn("Daily Planner Custom: recent area", error);
  }
}
