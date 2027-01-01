import { BLOCK_ID_PATTERN } from "./config.mjs";
import { getIndentWidth, isSourceTask, plannerMarkdownLines, canonicalPlannerSourceTitle, taskFile } from "./source.mjs";
import { parsePlannerSummary, isValidPlannerDate, hasPlannerTag, hasTag, scheduledField, shiftDate } from "./tasks.mjs";
import { taskClock, replaceOrPrependTimeRange } from "./time.mjs";
import { taskSurface, openComment } from "./task-text.mjs";
import { removeTaskTag } from "./lists.mjs";

// Legacy copies without explicit markers still require a matching original.
function inactiveCopies(lines, visible) {
  const inactive = new Set();
  const originals = new Map();
  const copies = [];
  let sorted = false;
  for (const line of visible) {
    const raw = lines[line];
    if (/^#{1,2}\s/.test(raw)) sorted = /^## .+ - (?:시간순|카테고리별) 자동정렬\s*$/.test(raw);
    if (!isSourceTask(raw)) continue;
    const key = removeTaskTag(hasTag(raw, "#task") ? raw.replace(/^(\s*[-*+]\s+)\[[xX]\]/, "$1[ ]") : raw)
      .replace(/^(\s*[-*+]\s+)\[\]/, "$1[ ]");
    if (sorted) copies.push({ key, line });
    else {
      if (!originals.has(key)) originals.set(key, []);
      originals.get(key).push(line);
    }
  }
  for (const { key, line } of copies) {
    const original = originals.get(key)?.pop();
    if (original === undefined) continue;
    if (!hasTag(lines[line], "#task")) inactive.add(line);
    else if (!hasTag(lines[original], "#task")) inactive.add(original);
  }
  return inactive;
}

// Only fields independent of headings, position and parentage can be reused.
function parseRow(raw, path, daily) {
  const surface = taskSurface(raw);
  const summary = parsePlannerSummary(raw, surface);
  const title = canonicalPlannerSourceTitle(summary.title);
  const explicit = surface.match(scheduledField)?.[1] || surface.match(/[\[(]start::\s*(\d{4}-\d{2}-\d{2})/i)?.[1];
  const { start, end, nextEnd, single } = taskClock(raw, surface);
  const label = single && start !== null ? canonicalPlannerSourceTitle(replaceOrPrependTimeRange(summary.title, "")) : title;
  const identity = raw.trimEnd().match(BLOCK_ID_PATTERN)?.[0].trim() || [summary.area, label];
  const tagged = hasPlannerTag(raw, surface);
  const done = /^\s*[-*+]\s+\[[xX-]\]/.test(raw);
  const date = explicit || daily;
  return {
    summary, title, explicit, date, start, end, nextEnd, done, tagged, indent: getIndentWidth(raw),
    valid: !date || isValidPlannerDate(date),
    identity: date ? JSON.stringify([path, date, identity]) : null,
    inbox: (!date || start === null) && /^\s*[-*+]\s+\[ ?\]\s+\S/.test(raw),
  };
}

export function sameTree(a, b, lines = true) {
  return a === b || (a[taskFile] === b[taskFile] && a.raw === b.raw && (!lines || a.line === b.line) &&
    a.children.length === b.children.length && a.children.every((child, i) => sameTree(child, b.children[i], lines)));
}

// A fragment identifies a block in the entire note, not just today's live
// tasks. Keep only collisions; the temporary set goes away after parsing.
function blockAnchor(raw) {
  return raw.includes("^") ? raw.match(/(?:^|\s)(\^[\w-]+)\s*$/)?.[1] : undefined;
}

function parseNote(path, text, cache, file) {
  const rows = new Map();
  const lines = text.split(/\r?\n/);
  const daily = path.match(/(?:^|\/)(\d{4}-\d{2}-\d{2})\.md$/i)?.[1];
  const tasks = new Map();
  const completed = [];
  const inbox = [];
  const titles = new Set();
  let duplicates, anchors, ambiguousBlocks = null;
  const parents = [];
  const counts = new Map();
  let plannerSection = false;
  const visible = text.includes(" 자동정렬") ? Array.from(plannerMarkdownLines(lines)) : null;
  const inactive = visible && inactiveCopies(lines, visible);
  for (const line of visible || plannerMarkdownLines(lines)) {
    const raw = lines[line];
    const anchor = blockAnchor(raw);
    if (anchor) {
      if (anchors?.has(anchor)) (ambiguousBlocks ??= new Set()).add(anchor);
      else (anchors ??= new Set()).add(anchor);
    }
    let row = rows.get(raw) ?? cache?.rows.get(raw);
    if (!row) {
      if (!raw.trim()) continue;
      if (/^#{1,2}\s/.test(raw)) plannerSection = /^#{1,2}\s+day planner\s*$/i.test(raw);
      if (isSourceTask(raw)) row = parseRow(raw, path, daily);
    }
    const indent = row?.indent ?? getIndentWidth(raw);
    while (parents.length && parents.at(-1).indent >= indent) parents.pop();
    if (!row) continue;
    rows.set(raw, row);
    const { title, explicit, date, start, end, done, summary, identity } = row;
    if (title) {
      if (titles.has(title)) (duplicates ??= new Set()).add(title);
      titles.add(title);
    }
    if (inactive?.has(line)) continue;
    const parent = parents.at(-1);
    const item = { [taskFile]: file, path, line, raw, title, date, start, end, nextEnd: row.nextEnd, indent, children: [], done, summary };
    const nested = parent && !explicit && start === null;
    if (nested) parent.children.push(item);
    parents.push(item);
    if (done && date && row.valid && start !== null && /^\s*[-*+]\s+\[[xX]\]/.test(raw)) {
      completed.push({ path, line, raw, title, date, start, end, nextEnd: row.nextEnd, done, summary, id: path + ":done:" + line });
    }
    if (nested || done || !row.valid) continue;
    if (date && (explicit || plannerSection || start !== null || row.tagged)) {
      const ordinal = counts.get(identity) || 0;
      counts.set(identity, ordinal + 1);
      item.id = identity + ":" + ordinal;
      tasks.set(item.id, item);
    }
    if (row.inbox) {
      item.key = JSON.stringify([path, line, raw]);
      item.area = summary.area;
      inbox.push(item);
    }
  }
  return { file, tasks, titles, inbox, rows, duplicates, daily, completed, ambiguousBlocks };
}

// A literal trailing title separated by a space has no Markdown, tags, clock
// or block ID. Keep the existing metadata only if the entire prefix matches.
const plainTitle = /^[\p{L}\p{N}]+(?: [\p{L}\p{N}]+)*$/u;

function editedItem(old, raw, daily) {
  const offset = old.raw.length - old.title.length;
  if (offset > 0 && old.raw[offset - 1] === " " && old.title === old.summary.title &&
      old.raw.endsWith(old.title) && raw.startsWith(old.raw.slice(0, offset)) && plainTitle.test(old.title)) {
    const title = raw.slice(offset);
    if (plainTitle.test(title) && title.normalize("NFC") === title) {
      const summary = { ...old.summary, title };
      const id = JSON.stringify([old.path, old.date, [summary.area, title]]) + ":0";
      return { ...old, id, raw, title, summary };
    }
  }
  const row = parseRow(raw, old.path, daily);
  if (row.done || row.date !== old.date || row.indent !== old.indent ||
      (old.start === null) !== (row.start === null)) return;
  // Without an identical prefix, an untagged all-day row can change membership.
  if (row.start === null && (old.indent || !old.key || !row.inbox || !(row.tagged || row.explicit))) return;
  const { title, start, end, summary } = row;
  return { ...old, id: row.identity + ":0", title, start, end, nextEnd: row.nextEnd, summary, raw };
}

// Replacing one indexed row cannot change the Markdown context of its neighbours
// if its indentation, membership and ordinal stay fixed. Otherwise parse normally.
function patchRow(path, text, { text: before, note }) {
  if (!note.tasks.size || text.includes(" 자동정렬") || before.includes(" 자동정렬")) return;
  let at = 0;
  while (at < before.length && before.charCodeAt(at) === text.charCodeAt(at)) at++;
  const from = at ? before.lastIndexOf("\n", at - 1) + 1 : 0;
  const end = before.indexOf("\n", at);
  const until = end < 0 ? text.length : end + text.length - before.length;
  if (until < at || (end >= 0 && !text.endsWith(before.slice(end)))) return;
  const raw = text.slice(from, end >= 0 && text[until - 1] === "\r" ? until - 1 : until);
  if (raw.includes("\n") || !isSourceTask(raw) || openComment(raw)) return;
  let line = 0;
  for (let i = 0; i < from; i = before.indexOf("\n", i) + 1) line++;
  let old;
  for (const item of note.tasks.values()) {
    if (item.line === line) { old = item; break; }
  }
  if (!old || (old.start === null && !old.key) || blockAnchor(old.raw) !== blockAnchor(raw)) return;
  const item = editedItem(old, raw, note.daily);
  if (!item || (item.title !== old.title && (note.duplicates?.has(old.title) || note.titles.has(item.title)))) return;
  if (!old.id.endsWith(":0") || note.tasks.has(old.id.slice(0, -1) + "1") ||
      (item.id !== old.id && note.tasks.has(item.id))) return;
  if (old.key) {
    item.key = JSON.stringify([path, line, raw]);
    item.area = item.summary.area;
  }
  return { old, item };
}

const empty = { tasks: new Map(), titles: new Set(), inbox: [] };

function add(index, key, value) {
  if (!index.has(key)) index.set(key, new Set());
  index.get(key).add(value);
}

function drop(index, key, value) {
  const set = index.get(key);
  set.delete(value);
  if (!set.size) index.delete(key);
}

export class TaskIndex {
  constructor(changed = () => {}) {
    this.changed = changed;
    this.byPath = new Map();
    this.byDay = new Map();
    this.completedByDay = new Map();
    this.completedByPath = new Map();
    this.continuations = new WeakMap();
    this.sortedDays = new Map();
    this.inbox = new Map();
    this.inboxCount = 0;
    this.titlePaths = null;
    this.pending = new Map();
    this.failed = new Set();
    this.recent = new Map();
  }

  // Standalone cards already carry their file path. Only legacy cards need
  // the reverse lookup. Once requested, keep the same map current on edits.
  get byTitle() {
    if (!this.titlePaths) {
      this.titlePaths = new Map();
      for (const [path, note] of this.byPath) {
        for (const title of note.titles) add(this.titlePaths, title, path);
      }
    }
    return this.titlePaths;
  }

  day(date) {
    const items = this.byDay.get(date);
    if (!items) return [];
    if (!this.sortedDays.has(date)) {
      const rows = [...items].sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line);
      this.sortedDays.set(date, Object.freeze(rows));
    }
    return this.sortedDays.get(date);
  }

  remove(path) {
    this.update({ path }, null);
  }

  // Expose the same non-literal fields to the optional records plugin.
  metadataText(raw) {
    return taskSurface(raw);
  }

  // Keep the second slice out of the source and inbox indexes. Weak keys
  // let undo reuse the same slice without retaining discarded notes.
  indexDay(item, operation, dates) {
    const target = item.done ? this.completedByDay : this.byDay;
    operation(target, item.date, item);
    dates.add(item.date);
    if (!item.nextEnd) return;
    let tail = this.continuations.get(item);
    if (!tail) {
      tail = { ...item, sourceId: item.id, sourceDate: item.date, date: shiftDate(item.date, 1),
        id: item.id + ":next", start: 0, end: item.nextEnd };
      this.continuations.set(item, tail);
    }
    operation(target, tail.date, tail);
    dates.add(tail.date);
  }

  update(source, text) {
    const { path } = source;
    const file = source.extension === "md" ? source : undefined;
    let cache = this.recent.get(path);
    if (cache?.current.note.file !== file) cache = null;
    if (cache && cache.current.text === text) {
      this.pending.delete(path);
      if (this.failed.delete(path)) this.changed(null);
      return;
    }
    // Only the live note owns these maps. Keep the reverse delta instead of
    // cloning every task and title for each keystroke. Never mutate a task.
    if (cache && text !== null && text.length <= 128 * 1024 && cache.prior?.text !== text) {
      const delta = cache.reverse?.text === text ? cache.reverse : patchRow(path, text, cache.current);
      if (delta) {
        const { item, old } = delta;
        const { note } = cache.current;
        if (old.id !== item.id) note.tasks.delete(old.id);
        note.tasks.set(item.id, item);
        if (old.title !== item.title) {
          if (old.title) {
            note.titles.delete(old.title);
            if (this.titlePaths) drop(this.titlePaths, old.title, path);
          }
          if (item.title) {
            note.titles.add(item.title);
            if (this.titlePaths) add(this.titlePaths, item.title, path);
          }
        }
        if (old.key) note.inbox[note.inbox.indexOf(old)] = item;
        const dates = new Set();
        this.indexDay(old, drop, dates);
        this.indexDay(item, add, dates);
        for (const date of dates) this.sortedDays.delete(date);
        this.pending.delete(path);
        this.recent.delete(path);
        this.recent.set(path, { current: { note, text },
          reverse: { text: cache.current.text, item: old, old: item } });
        this.changed(this.failed.delete(path) ? null : dates);
        if (old.key) this.onInboxChange?.(path);
        return;
      }
    }
    const previous = this.byPath.get(path) ?? empty;
    // Reuse an undo/redo snapshot only after a full text match. Always diff
    // against the live index, including day membership and inbox notifications.
    const note = text === null ? empty : cache?.prior?.text === text
      ? cache.prior.note : parseNote(path, text, cache?.current.note, file);
    this.pending.delete(path);
    const recovered = this.failed.delete(path);
    this.recent.delete(path);
    if (text !== null && text.length <= 128 * 1024) {
      this.recent.set(path, { current: { text, note }, prior: cache?.current });
      if (this.recent.size > 4) this.recent.delete(this.recent.keys().next().value);
    }
    const { tasks, titles, inbox } = note;
    // Finished blocks belong to statistics, never to the live timeline or availability.
    const priorDone = this.completedByPath.get(path) ?? [];
    const completed = note.completed ?? [];
    const changedDone = priorDone.length !== completed.length || priorDone.some((x, i) =>
      x.raw !== completed[i].raw || x.line !== completed[i].line);
    if (changedDone) {
      const days = new Set();
      for (const item of priorDone) this.indexDay(item, drop, days);
      for (const item of completed) this.indexDay(item, add, days);
      if (completed.length) this.completedByPath.set(path, completed);
      else this.completedByPath.delete(path);
    }
    if (!titles.size && !tasks.size && !inbox.length) this.byPath.delete(path);
    else this.byPath.set(path, { tasks, titles, inbox, ambiguousBlocks: note.ambiguousBlocks });

    if (this.titlePaths) {
      for (const key of previous.titles) if (!titles.has(key)) drop(this.titlePaths, key, path);
      for (const key of titles) if (!previous.titles.has(key)) add(this.titlePaths, key, path);
    }

    const dates = new Set();
    for (const [id, old] of previous.tasks) {
      const item = tasks.get(id);
      if (item && sameTree(item, old)) tasks.set(id, old);
      else {
        this.indexDay(old, drop, dates);
      }
    }
    for (const [id, item] of tasks) {
      if (item === previous.tasks.get(id)) continue;
      this.indexDay(item, add, dates);
    }
    for (let i = 0; i < inbox.length; i++) {
      if (inbox[i].id) inbox[i] = tasks.get(inbox[i].id);
    }
    const old = previous.inbox;
    const changed = inbox.length !== old.length || inbox.some((item, i) => !sameTree(item, old[i]));
    this.inboxCount += inbox.length - old.length;
    if (inbox.length) this.inbox.set(path, inbox);
    else this.inbox.delete(path);
    for (const date of dates) this.sortedDays.delete(date);
    if (recovered || dates.size) this.changed(recovered ? null : dates);
    else if (changedDone) this.onCompletedChange?.();
    if (changed) this.onInboxChange?.(path);
  }

  async refresh(file, read) {
    const path = file.path;
    const token = {};
    this.pending.set(path, token);
    try {
      const data = await read(file);
      if (this.pending.get(path) === token && file.path === path) this.update(file, data);
    } catch (error) {
      if (this.pending.get(path) !== token) return;
      this.pending.delete(path);
      this.failed.add(path);
      this.changed(null);
      console.warn("Daily Planner Custom: cannot index", path, error);
    }
  }
}
