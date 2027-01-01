import { BLOCK_ID_PATTERN, TASK_LINE_PATTERN } from "./config.mjs";
import { normalizeRenderedText } from "./text.mjs";
import { parsePlannerSummary, getDateFromTaskLine, hasTag } from "./tasks.mjs";
import { parseTimeRangeToMinutes } from "./time.mjs";
import { openComment } from "./task-text.mjs";

// Survives card copies but not JSON: an old preview must never target a new
// TFile that happens to have the same path, line number and Markdown.
export const taskFile = Symbol();
export const currentInboxItem = (index, item) => index.inbox.get(item.path)?.some(row =>
  row.key === item.key && row[taskFile] === item[taskFile]);

export function normalizePlannerSourcePath(value) {
  let path = String(value || "").trim();
  if (!path) {
    return "";
  }

  try {
    path = decodeURIComponent(path);
  } catch {
    // Keep the original value if it is not URI-encoded.
  }

  path = path
    .replace(/^app:\/\/obsidian\.md\//i, "")
    .replace(/^file:\/+/i, "")
    .replace(/^\/+/, "")
    .split("#")[0]
    .split("?")[0]
    .trim();

  return path.replace(/\\/g, "/");
}

export function isMarkdownFile(file) {
  return Boolean(file && file.extension === "md" && typeof file.path === "string");
}

export function isBlankPlannerTask(line) {
  return /^[ \t]*[-*+][ \t]+\[\s?\][ \t]*$/.test(line);
}

export function lineMatchesPlannerBlockSource(line, rendered, renderedDate, allDay) {
  if (rendered.hasTaskTag && !hasTag(line, "#task")) return false;
  const source = parsePlannerSummary(line);
  const sourceTitle = canonicalPlannerSourceTitle(source.title);
  if (!rendered.title || sourceTitle !== rendered.title || (allDay && source.time)) {
    return false;
  }
  if (rendered.time) {
    const a = parseTimeRangeToMinutes(source.time);
    const b = parseTimeRangeToMinutes(rendered.time);
    if (!a || !b || a.start !== b.start || a.end !== b.end || a.nextEnd !== b.nextEnd) {
      return false;
    }
  }
  return (!rendered.area || rendered.area === source.area) &&
    (!rendered.dueDate || rendered.dueDate === source.dueDate) &&
    (!renderedDate || renderedDate === getDateFromTaskLine(line));
}

export function canonicalPlannerSourceTitle(title) {
  return normalizeRenderedText(title
    .replace(BLOCK_ID_PATTERN, "")
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, target, label) => label || target)
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/(\*{1,3}|_{1,3}|~{2}|\x60+)(\S(?:.*?\S)?)\1/g, "$2"))
    .normalize("NFC");
}

export function* plannerMarkdownLines(lines) {
  let fence = "";
  let comment;
  let frontmatter = lines[0]?.trim() === "---";
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (frontmatter) {
      if (index > 0 && /^(?:---|\.\.\.)\s*$/.test(line)) {
        frontmatter = false;
      }
      continue;
    }
    // Comment contents cannot open fences or become task sources. A line
    // that crosses a boundary can't be moved on its own, even if it starts with a task.
    if (comment) {
      const end = line.indexOf(comment);
      if (end >= 0) comment = openComment(line.slice(end + comment.length));
      continue;
    }
    const marker = line.match(/^[ \t]*(\x60{3,}|~{3,})(.*)$/);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) {
        fence = "";
      }
    } else if (marker) {
      fence = marker[1];
    } else {
      comment = openComment(line);
      if (!comment) yield index;
    }
  }
}

export const blockedInsertion = "문서 속성, 코드 블록 또는 주석의 경계를 확인하세요. 원문은 변경하지 않았습니다.";
export const missingDailyDate = "Daily note 파일명에서 YYYY-MM-DD 날짜를 찾지 못했습니다.";

export function canInsertMarkdown(lines, at = lines.length) {
  // Probe the gap, not the following line: it might itself open or close a fence.
  const prefix = lines.slice(0, at);
  prefix.push("");
  for (const index of plannerMarkdownLines(prefix)) if (index === at) return true;
  return false;
}

// Only a marker immediately following the checkbox denotes an inactive copy.
// Keep normal checkbox syntax available to editor shortcuts and list parsing.
export const INACTIVE_COPY = "%%dpc:inactive%%";

export function isSourceTask(line) {
  if (!TASK_LINE_PATTERN.test(line)) return false;
  if (!line.includes(INACTIVE_COPY)) return true;
  const body = line.slice(line.match(TASK_LINE_PATTERN)[0].length);
  return !body.startsWith(INACTIVE_COPY) || !/^(?:\s|$)/.test(body.slice(INACTIVE_COPY.length));
}

export function getPlannerSourceTaskLines(lines) {
  const indexes = [];
  for (const index of plannerMarkdownLines(lines)) {
    if (isSourceTask(lines[index])) indexes.push(index);
  }
  return indexes;
}

export function plannerHeadingLines(lines) {
  const visible = Array(lines.length).fill("");
  for (const index of plannerMarkdownLines(lines)) {
    if (lines[index].startsWith("#")) visible[index] = lines[index];
  }
  return visible;
}

export function getPlannerListParent(lines, index) {
  const indent = getIndentWidth(lines[index]);
  if (indent === 0) {
    return -1;
  }
  for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
    const line = lines[cursor];
    if (!line.trim() || getIndentWidth(line) >= indent) {
      continue;
    }
    if (/^[ \t]*(?:[-*+]|\d+[.)])\s+/.test(line)) {
      return cursor;
    }
    if (getIndentWidth(line) === 0) {
      break;
    }
  }
  return index;
}

export function hasPlannerHeadingBetween(lines, a, b) {
  for (let index = Math.min(a, b) + 1; index < Math.max(a, b); index += 1) {
    if (/^ {0,3}#{1,6}(?:\s|$)/.test(lines[index])) {
      return true;
    }
    if (/^ {0,3}(?:=+|-+)\s*$/.test(lines[index]) &&
        lines[index - 1].trim() && !TASK_LINE_PATTERN.test(lines[index - 1])) {
      return true;
    }
  }
  return false;
}

// Insertion and sorting must not treat an ordinary list's children as anchors.
export function rootTasks(lines, from, to, includeBullets = false) {
  const roots = [];
  let indent = Infinity;
  for (const i of plannerMarkdownLines(lines)) {
    if (i < from) continue;
    if (i >= to) break;
    const task = isSourceTask(lines[i]);
    if (!task && !(includeBullets && /^[ \t]*(?:[-*+]|\d+[.)])\s+/.test(lines[i]))) continue;
    const width = getIndentWidth(lines[i]);
    if (width < indent) {
      roots.length = 0;
      indent = width;
    }
    if (task && width === indent) roots.push(i);
  }
  return roots;
}

// Moving a tree retains its internal blank lines. Deletion stops at the first blank.
export function subtreeEnd(lines, start, limit = lines.length, keepBlanks = true) {
  const indent = getIndentWidth(lines[start]);
  let end = start + 1;
  for (let i = end; i < limit; i++) {
    if (!lines[i].trim()) {
      if (keepBlanks) continue;
      break;
    }
    if (getIndentWidth(lines[i]) <= indent) break;
    end = i + 1;
  }
  return end;
}

export function getTaskDeleteRange(lines, from) {
  if (!Array.isArray(lines) || !TASK_LINE_PATTERN.test(lines[from])) return null;
  const to = subtreeEnd(lines, from, lines.length, false);
  return canExtract(lines, from, to) ? { from, to } : null;
}

// The root is a visible task. A descendant may open a block that ends
// beyond the selected indentation or after a blank line.
export function canExtract(lines, from, to) {
  return to <= from + 1 || canInsertMarkdown(lines.slice(from, to));
}

export function getIndentWidth(line) {
  const match = String(line || "").match(/^\s*/);
  return match ? match[0].replace(/\t/g, "    ").length : 0;
}

export function mergeLineRanges(ranges) {
  const sorted = (ranges || [])
    .filter((range) => range && range.from < range.to)
    .sort((a, b) => a.from - b.from);
  const merged = [];
  sorted.forEach((range) => {
    const last = merged[merged.length - 1];
    if (last && range.from <= last.to) {
      last.to = Math.max(last.to, range.to);
    } else {
      merged.push({ ...range });
    }
  });
  return merged;
}

export function withoutRanges(lines, ranges) {
  let i = 0;
  return lines.filter((_, n) => {
    while (i < ranges.length && n >= ranges[i].to) i++;
    return i === ranges.length || n < ranges[i].from;
  });
}
