import { normalizeAreaKey, uniqueAreas } from "./areas.mjs";
import { TASK_LINE_PATTERN, UNCATEGORIZED_AREA } from "./config.mjs";
import { hasTag, toAreaTag } from "./tasks.mjs";
import { taskSurface } from "./task-text.mjs";

const initials = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ";
const compact = text => text.normalize("NFC").replace(/[\s_]/g, "").toLowerCase();

export function initialKey(name) {
  // Hangul syllables have 21 vowels and 28 possible final consonants.
  return compact(name).replace(/[가-힣]/g, ch => initials[Math.floor((ch.charCodeAt(0) - 0xac00) / 588)]);
}

export function areaChoices(settings) {
  const areas = uniqueAreas(settings.areas.split(",").map(normalizeAreaKey));
  return areas.filter(area => area !== UNCATEGORIZED_AREA).map(area => {
    const key = settings.areaShortcuts?.[area];
    const custom = typeof key === "string" ? key.trim() : "";
    return { area, custom, shortcut: custom || initialKey(area) };
  });
}

export function matchingAreas(settings, query) {
  const key = compact(query);
  const candidates = areaChoices(settings);
  if (!key) return candidates;
  const exact = candidates.filter(item => compact(item.area) === key);
  if (exact.length) return exact;
  const alias = candidates.filter(item => compact(item.shortcut) === key);
  if (alias.length) return alias;
  return candidates.filter(item => compact(item.area).startsWith(key) || compact(item.shortcut).startsWith(key));
}

export function quickShortcut(title, settings) {
  if (!settings.taskShortcuts) return null;
  const match = title.match(/^;([^\s;]+)(?:\s+|$)/);
  if (!match) return null;
  if (match[1] === UNCATEGORIZED_AREA) return { area: UNCATEGORIZED_AREA, rest: title.slice(match[0].length) };
  const choices = matchingAreas(settings, match[1]);
  if (!choices.length) throw Error("등록된 분류가 없습니다: " + match[0].trim());
  if (choices.length > 1) {
    throw Error("분류를 더 입력하세요: " + choices.map(item => item.area).join(", "));
  }
  return { area: choices[0].area, rest: title.slice(match[0].length) };
}

// Insert only the missing prefix. Preserve list markers, check states and metadata.
export function taskPrefix(line) {
  const existing = line.match(TASK_LINE_PATTERN)?.[0];
  const bullet = line.match(/^[ \t]*[-*+][ \t]+/)?.[0];
  const prefix = existing ?? bullet ?? line.match(/^[ \t]*/)[0];
  const body = line.slice(prefix.length);
  const checkbox = existing ? "" : bullet ? "[ ] " : "- [ ] ";
  const tag = hasTag(line, "#task") ? "" : "#task ";
  return { offset: prefix.length, insert: checkbox + tag, body };
}

export function shortcutTrigger(line, ch) {
  const match = line.slice(0, ch).match(/(?:^|[ \t]);([^\s;]*)$/);
  if (!match || (line[ch] && !/\s/.test(line[ch]))) return null;
  const start = ch - match[1].length - 1;
  const { offset } = taskPrefix(line);
  if (start !== offset && !TASK_LINE_PATTERN.test(line)) return null;
  if (taskSurface(line)[start] !== ";") return null;
  return { start, query: match[1] };
}

export function completions(line, settings, query) {
  const items = /(?:^|\s)#area\/\S+/.test(taskSurface(line)) ? [] : matchingAreas(settings, query);
  if (!query && taskPrefix(line).insert) items.unshift({ area: "", shortcut: "" });
  return items;
}

export function expandShortcut(line, start, end, area) {
  const { offset, insert } = taskPrefix(line);
  const before = insert + line.slice(offset, start);
  const tag = area ? toAreaTag(area) : "";
  const text = tag ? before + tag + (line[end] ? "" : " ") : line[end] ? before.trimEnd() : before;
  return { offset, text, cursor: offset + text.length + (line[end] ? 1 : 0) };
}
