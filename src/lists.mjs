import { BLOCK_ID_PATTERN, UNCATEGORIZED_AREA, TIME_RANGE_CAPTURE_PATTERN, TASK_LINE_PATTERN } from "./config.mjs";
import { normalizeAreaKey } from "./areas.mjs";
import { areaInsertRange } from "./area-defaults.mjs";
import { escapeRegExp } from "./text.mjs";
import { mapTaskText, openComment, taskSurface } from "./task-text.mjs";
import { INACTIVE_COPY, canInsertMarkdown, isSourceTask, plannerHeadingLines, plannerMarkdownLines, subtreeEnd, rootTasks } from "./source.mjs";
import { normalizeDuplicateTitle, parsePlannerSummary, hasPlannerTag, hasTag } from "./tasks.mjs";
import { prependTaskField, taskClock } from "./time.mjs";

function headingRange(headings, level, name, from = 0, to = headings.length) {
  const match = new RegExp("^#{" + level + "}\\s+" + escapeRegExp(name) + "\\s*$");
  const boundary = new RegExp("^#{1," + level + "}\\s+");
  let heading;
  for (let i = from; i < to; i++) {
    if (heading === undefined) {
      if (match.test(headings[i])) heading = i;
    } else if (boundary.test(headings[i])) return { heading, from: heading + 1, to: i };
  }
  if (heading !== undefined) return { heading, from: heading + 1, to };
}

export function ensureTodoSection(lines, name, headings = plannerHeadingLines(lines)) {
  const section = headingRange(headings, 2, name);
  if (section) return section;
  if (lines.at(-1)?.trim()) lines.push("");
  const heading = lines.length;
  lines.push("## " + name, "");
  return { created: true, heading, from: heading + 1, to: lines.length };
}

export function insertTaskLines(lines, taskLine, name, areas, areaHeading) {
  if (openComment(taskLine)) return null;
  const headings = plannerHeadingLines(lines);
  const existing = headingRange(headings, 2, name);
  if (!existing && !canInsertMarkdown(lines)) return null;
  if (areaHeading !== undefined) {
    const todo = existing;
    if (!todo) {
      const text = lines.join("\n");
      const separator = text && !text.endsWith("\n") ? "\n\n" : "";
      return [text + separator + "## " + name, "", "### " + areaHeading, "", taskLine, ""];
    }
    const area = headingRange(headings, 3, areaHeading, todo.from, todo.to);
    if (!canInsertMarkdown(lines, area?.to ?? todo.to)) return null;
    if (!area) lines.splice(todo.to, 0, "", "### " + areaHeading, "", taskLine);
    else lines.splice(area.to, 0, ...(lines[area.to - 1].trim() ? ["", taskLine] : [taskLine]));
    return lines;
  }

  const todo = existing ?? ensureTodoSection(lines, name, headings);
  const section = areas ? areaInsertRange(lines, todo, areas, taskLine) : todo;
  const tasks = collectTopLevelTaskBlocks(lines, section.from, section.to);
  const incoming = createTaskBlockInfo(taskLine, -1, 0);
  const next = tasks.find(task => compareTaskBlocks(incoming, task, "time") < 0);
  const index = next?.from ?? tasks.at(-1)?.to ?? section.to;
  if (existing && !canInsertMarkdown(lines, index)) return null;
  const insert = [taskLine];
  if (!tasks.length && lines[index - 1]?.trim()) insert.unshift("");
  if (index < todo.to && lines[index]?.trim()) insert.push("");
  lines.splice(index, 0, ...insert);
  return lines;
}

export function replaceChangedEditorLines(editor, current, next) {
  if (typeof editor.offsetToPos !== "function") {
    const last = editor.lineCount() - 1;
    if (last < 0) editor.setValue(next);
    else editor.replaceRange(next, { line: 0, ch: 0 }, { line: last, ch: editor.getLine(last).length });
    return;
  }
  let start = 0;
  let end = current.length;
  let nextEnd = next.length;
  while (start < end && start < nextEnd && current[start] === next[start]) {
    start += 1;
  }
  while (end > start && nextEnd > start && current[end - 1] === next[nextEnd - 1]) {
    end -= 1;
    nextEnd -= 1;
  }
  const from = editor.offsetToPos(start);
  const to = editor.offsetToPos(end);
  const replacement = next.slice(start, nextEnd);
  // One undo step, without replacing untouched paragraphs between distant edits.
  if (to.line > from.line + 1 && typeof editor.transaction === "function") {
    const old = current.slice(start, end).split("\n");
    const updated = replacement.split("\n");
    if (old.length === updated.length) {
      const changes = [];
      for (let i = 0; i < old.length; i++) {
        if (old[i] === updated[i]) continue;
        const line = from.line + i;
        const ch = i ? 0 : from.ch;
        let left = 0, right = 0;
        const limit = Math.min(old[i].length, updated[i].length);
        while (left < limit && old[i][left] === updated[i][left]) left++;
        while (right < limit - left && old[i].at(-1 - right) === updated[i].at(-1 - right)) right++;
        changes.push({ from: { line, ch: ch + left }, to: { line, ch: ch + old[i].length - right },
          text: updated[i].slice(left, updated[i].length - right) });
      }
      if (changes.length > 1 && changes.length < old.length) {
        editor.transaction({ changes });
        return;
      }
    }
  }
  editor.replaceRange(replacement, from, to);
}

export function collectTopLevelTaskBlocks(lines, from = 0, to = lines.length, options = {}) {
  const blocks = [];
  for (const line of rootTasks(lines, from, to, true)) {
    const end = subtreeEnd(lines, line, to);
    const info = createTaskBlockInfo(lines.slice(line, end).join("\n"), line, blocks.length);
    if (options.date && !taskBlockMatchesDate(info, options.date)) continue;
    if (options.requirePlannerTask && !isPlannerTaskLine(info.firstLine, options.date)) continue;
    blocks.push({ ...info, to: end });
  }
  return blocks;
}

export function createTaskBlockInfo(text, from, originalIndex) {
  const firstLine = String(text || "").split("\n")[0] || "";
  const summary = parsePlannerSummary(firstLine);
  const { start } = taskClock(firstLine);
  return {
    area: summary.area || UNCATEGORIZED_AREA,
    firstLine,
    from,
    originalIndex,
    sortTime: start ?? Number.POSITIVE_INFINITY,
    text,
    title: summary.title,
  };
}

export function compareTaskBlocks(a, b, mode) {
  const area = () => normalizeAreaKey(a.area).localeCompare(normalizeAreaKey(b.area), "ko");
  const time = a.sortTime - b.sortTime;
  return (mode === "area" && area()) || time || (mode === "time" && area()) ||
    normalizeDuplicateTitle(a.title).localeCompare(normalizeDuplicateTitle(b.title), "ko") ||
    a.originalIndex - b.originalIndex;
}

export function taskBlockMatchesDate(block, date) {
  if (!date) {
    return true;
  }
  return block.text.split("\n").some(line => {
    const surface = taskSurface(line);
    return surface.includes(date) || /#(?:today|timeline)\b/.test(surface);
  });
}

export function isPlannerTaskLine(line, date = "") {
  if (!TASK_LINE_PATTERN.test(String(line || ""))) {
    return false;
  }
  const surface = taskSurface(line);
  return hasPlannerTag(line, surface) || (date && surface.includes(date)) || TIME_RANGE_CAPTURE_PATTERN.test(surface);
}

export function sortedPlannerHeading(mode, todoHeading) {
  return `## ${todoHeading} - ${mode === "time" ? "시간순" : "카테고리별"} 자동정렬`;
}

export function renderSortedPlannerSection(blocks, mode, action, todoHeading) {
  const lines = [sortedPlannerHeading(mode, todoHeading), ""];

  let currentArea;
  for (const block of blocks) {
    const area = block.area || UNCATEGORIZED_AREA;
    if (mode === "area" && area !== currentArea) {
      if (lines.at(-1)) lines.push("");
      lines.push("### " + area, "");
      currentArea = area;
    }
    lines.push(transformTaskBlockTag(block.text, action));
  }

  return lines.join("\n");
}

export function markInactive(line) {
  return prependTaskField(removeTaskTag(line), INACTIVE_COPY) + line.slice(line.trimEnd().length);
}

function transformTaskBlockTag(blockText, action) {
  const lines = String(blockText || "").split("\n");
  if (action !== "replace") {
    // Keep backlinks on the original. Never duplicate its block IDs on a copy.
    for (const i of plannerMarkdownLines(lines)) {
      const trimmed = lines[i].trimEnd();
      if (BLOCK_ID_PATTERN.test(trimmed)) lines[i] = trimmed.replace(BLOCK_ID_PATTERN, "");
      if (action === "keep-original" && isSourceTask(lines[i])) lines[i] = markInactive(lines[i]);
    }
  }
  if (action !== "keep-original") lines[0] = ensureTaskTag(lines[0]);
  return lines.join("\n");
}

export function ensureTaskTag(line) {
  return hasTag(line, "#task") ? line : prependTaskField(line, "#task");
}

export function removeTaskTag(line) {
  return mapTaskText(line, part => part.replace(/(^|\s)#task(?=\s|$)[ \t]?/g, "$1")).trimEnd();
}

