import { BLOCK_ID_PATTERN } from "./config.mjs";
import { ensureTodoSection } from "./lists.mjs";
import { blockedInsertion, canExtract, subtreeEnd, getIndentWidth, getPlannerSourceTaskLines, plannerHeadingLines, rootTasks } from "./source.mjs";
import { taskClock } from "./time.mjs";

function startTime(line) {
  return taskClock(line).start ?? Infinity;
}

function extract({ snapshot, changes }, blocks) {
  const { lines } = snapshot;
  const kept = [];
  let cursor = 0;
  for (const start of [...changes.keys()].sort((a, b) => a - b)) {
    if (start < cursor) continue; // Parent selection already includes this child.
    for (; cursor < start; cursor++) kept.push(lines[cursor]);
    const end = subtreeEnd(lines, start);
    if (!canExtract(lines, start, end)) throw Error(blockedInsertion);
    const prefix = lines[start].match(/^[ \t]*/)[0];
    const body = [];
    const offsets = [];
    for (; cursor < end; cursor++) {
      if (changes.has(cursor)) offsets.push(cursor - start);
      const line = changes.get(cursor) ?? lines[cursor];
      // A selected child without its parent becomes a root at the destination.
      if (!line.trim() || !prefix) body.push(line);
      else if (line.startsWith(prefix)) body.push(line.slice(prefix.length));
      else body.push(" ".repeat(getIndentWidth(line) - getIndentWidth(prefix)) + line.trimStart());
    }
    blocks.push({ body, offsets, time: startTime(body[0]) });
  }
  return kept.concat(lines.slice(cursor));
}

function insertBlocks(lines, blocks, heading, selected) {
  if (lines.length === 1 && !lines[0]) lines.pop();
  const ids = new Set(lines.map(line => line.trimEnd().match(BLOCK_ID_PATTERN)?.[0].trim()).filter(Boolean));
  for (const { body } of blocks) {
    for (const line of body) {
      const id = line.trimEnd().match(BLOCK_ID_PATTERN)?.[0].trim();
      if (!id) continue;
      if (ids.has(id)) throw Error("대상 노트에서 블록 ID가 중복됩니다: " + id);
      ids.add(id);
    }
  }
  const headings = plannerHeadingLines(lines);
  const hasSection = headings.some(line => line.replace(/^##\s+/, "").trim() === heading);
  const fallback = headings.find(line => /^##\s+day planner\s*$/i.test(line));
  const section = ensureTodoSection(lines, !hasSection && fallback ? fallback.slice(2).trim() : heading, headings);
  const subheading = headings.findIndex((line, i) => i >= section.from && /^#{3,6}\s/.test(line));
  const limit = subheading < 0 ? section.to : Math.min(section.to, subheading);
  const tasks = rootTasks(lines, section.from, limit, true);
  const prefix = tasks.length ? lines[tasks[0]].match(/^[ \t]*/)[0] : "";

  // Stable merge: keep existing tasks, prose and headings in their original order.
  blocks.sort((a, b) => a.time - b.time);
  const merged = [];
  let cursor = 0;
  let next = 0;
  const appendUntil = end => {
    while (cursor < end) merged.push(lines[cursor++]);
  };
  const insert = block => {
    for (const offset of block.offsets) selected.add(merged.length + offset);
    for (const line of block.body) merged.push(line.trim() ? prefix + line : line);
  };
  for (const task of tasks) {
    const time = startTime(lines[task]);
    appendUntil(task);
    while (next < blocks.length && blocks[next].time < time) insert(blocks[next++]);
  }
  if (tasks.length) appendUntil(subtreeEnd(lines, tasks.at(-1), limit));
  else {
    let end = limit;
    while (end > section.from && !lines[end - 1].trim()) end--;
    appendUntil(end);
    merged.push("");
  }
  while (next < blocks.length) insert(blocks[next++]);
  if (cursor === lines.length || (lines[cursor].trim() && merged.at(-1)?.trim())) merged.push("");
  appendUntil(lines.length);
  const visible = new Set(getPlannerSourceTaskLines(merged));
  if ([...selected].some(i => !visible.has(i))) {
    throw Error(blockedInsertion);
  }
  return merged;
}

export function relocationWrites(groups, destination, heading, move) {
  const blocks = [];
  const writes = [];
  let target = destination.snapshot.lines.slice();
  for (const group of groups.values()) {
    const kept = extract(group, blocks);
    if (group.file.path === destination.path) target = kept;
    else writes.push({ ...group, transform: () => kept });
  }
  const selected = new Set();
  const result = insertBlocks(target, blocks, heading, selected);
  move.targets = new Map([[destination.path, selected]]);
  // Write the destination before removing anything, including on redo.
  return [{ ...destination, transform: () => result }, ...writes];
}
