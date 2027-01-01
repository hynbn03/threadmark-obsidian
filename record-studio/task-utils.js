'use strict';

const HEADER_RE = /^\ufeff?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/;
const SUMMARY_START = '<!-- record-studio:fields:start -->';
const SUMMARY_END = '<!-- record-studio:fields:end -->';

const DATE_PATH_TAG_RE = /^(?:daily|journal|diary|log|note)[/-]\d{4}[-/]\d{2}[-/]\d{2}$/i;
const PURE_DATE_TAG_RE = /^\d{4}[-/]\d{2}[-/]\d{2}$/;
const ISO_DATE_RE = /\d{4}-\d{2}-\d{2}/g;
const TODO_HEADING_RE = /^\s*#{1,3}\s+(?:\[\s*to\s*do\s*\]|to\s*do|오늘\s*꼭\s*끝낼\s*(?:일|3가지)|오늘\s*할\s*일|할\s*일|top\s*tasks?\s*today|today'?s?\s*tasks?|tasks?)\s*$/i;
const ANY_HEADING_RE = /^\s*#{1,6}\s+/;
const FENCE_OPEN_RE = /^\s*(`{3,}|~{3,})/;

const TASK_NON_EMPTY_RE = /^\s*(?:[-*+]|\d+\.)\s+\[([ xX])\]\s+(\S.*)$/;
const TASK_TOGGLE_NON_EMPTY_RE = /^(\s*(?:[-*+]|\d+\.)\s+\[)([ xX])(\]\s+)(\S.*)$/;
const TASK_TOGGLE_ANY_RE = /^(\s*(?:[-*+]|\d+\.)\s+\[)([ xX])(\](?:\s.*)?)$/;
const TASK_EMPTY_RE = /^\s*(?:[-*+]|\d+\.)\s+\[[ xX]\]\s*$/;
const TASKS_FENCE_OPEN_RE = /^\s*(`{3,}|~{3,})\s*tasks\b/i;
const TEMPLATER_LINE_RE = /^\s*<%[\s\S]*%>\s*$/;
const HR_LINE_RE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
const DUE_DATE_RE = /📅\s*(\d{4}-\d{2}-\d{2})/;
const START_DATE_RE = /🛫\s*(\d{4}-\d{2}-\d{2})/;
const SCHEDULED_DATE_RE = /⏳\s*(\d{4}-\d{2}-\d{2})/;
const CREATED_DATE_RE = /➕\s*(\d{4}-\d{2}-\d{2})/;
const DONE_DATE_RE = /✅\s*(\d{4}-\d{2}-\d{2})/;
const INLINE_TAG_RE = /(?:^|\s)#([\p{L}\p{N}_/-]+)/gu;
const INLINE_TAG_STRIP_RE = /(?:^|\s)#[\p{L}\p{N}_/-]+/gu;
const ANY_PRIORITY_EMOJI_RE = /(?:🔺|⏫|🔼|🔽|⏬|⬆️?|⬇️?)/gu;

const PRIORITY_LEVELS = Object.freeze([
  Object.freeze({ id: 'highest', label: '최상', emoji: '🔺', rank: 5 }),
  Object.freeze({ id: 'high', label: '높음', emoji: '⏫', rank: 4 }),
  Object.freeze({ id: 'medium', label: '보통', emoji: '🔼', rank: 3 }),
  Object.freeze({ id: 'none', label: '일반', emoji: '', rank: 2 }),
  Object.freeze({ id: 'low', label: '낮음', emoji: '🔽', rank: 1 }),
  Object.freeze({ id: 'lowest', label: '최하', emoji: '⏬', rank: 0 })
]);

const PRIORITY_BY_ID = new Map(PRIORITY_LEVELS.map(p => [p.id, p]));
const PRIORITY_FROM_EMOJI = new Map([
  ['🔺', 'highest'],
  ['⏫', 'high'],
  ['⬆️', 'high'],
  ['⬆', 'high'],
  ['🔼', 'medium'],
  ['🔽', 'low'],
  ['⏬', 'lowest'],
  ['⬇️', 'lowest'],
  ['⬇', 'lowest']
]);

function parseTaskLineMeta(rawText) {
  const source = String(rawText ?? '').trim();
  let priority = 'none';
  for (const match of source.matchAll(ANY_PRIORITY_EMOJI_RE)) {
    const mapped = PRIORITY_FROM_EMOJI.get(match[0]);
    if (mapped) {
      priority = mapped;
      break;
    }
  }
  const priorityInfo = PRIORITY_BY_ID.get(priority) || PRIORITY_BY_ID.get('none');
  const dueMatch = DUE_DATE_RE.exec(source);
  const startMatch = START_DATE_RE.exec(source);
  const scheduledMatch = SCHEDULED_DATE_RE.exec(source);
  const createdMatch = CREATED_DATE_RE.exec(source);
  const doneMatch = DONE_DATE_RE.exec(source);
  const tags = [];
  const seenTags = new Set();
  for (const m of source.matchAll(INLINE_TAG_RE)) {
    const t = m[1];
    if (t && !seenTags.has(t)) {
      seenTags.add(t);
      tags.push(t);
    }
  }
  const cleanText = source
    .replace(ANY_PRIORITY_EMOJI_RE, ' ')
    .replace(/📅\s*\d{4}-\d{2}-\d{2}/g, ' ')
    .replace(/🛫\s*\d{4}-\d{2}-\d{2}/g, ' ')
    .replace(/⏳\s*\d{4}-\d{2}-\d{2}/g, ' ')
    .replace(/➕\s*\d{4}-\d{2}-\d{2}/g, ' ')
    .replace(/✅\s*\d{4}-\d{2}-\d{2}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const displayText = cleanText
    .replace(INLINE_TAG_STRIP_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim() || cleanText;
  return {
    priority: priorityInfo.id,
    priorityRank: priorityInfo.rank,
    due: dueMatch ? dueMatch[1] : '',
    start: startMatch ? startMatch[1] : '',
    scheduled: scheduledMatch ? scheduledMatch[1] : '',
    created: createdMatch ? createdMatch[1] : '',
    doneDate: doneMatch ? doneMatch[1] : '',
    tags,
    cleanText,
    displayText
  };
}

function formatTaskText(text, meta = {}) {
  const raw = String(text ?? '').replace(/[\r\n]+/g, ' ').trim();
  if (!raw) return '';
  const existing = parseTaskLineMeta(raw);
  const base = existing.cleanText || raw.replace(ANY_PRIORITY_EMOJI_RE, '').trim();
  const priorityId = meta.priority !== undefined ? (PRIORITY_BY_ID.has(meta.priority) ? meta.priority : 'none') : existing.priority;
  const created = meta.created !== undefined ? String(meta.created ?? '').trim() : existing.created;
  const start = meta.start !== undefined ? String(meta.start ?? '').trim() : existing.start;
  const scheduled = meta.scheduled !== undefined ? String(meta.scheduled ?? '').trim() : existing.scheduled;
  const due = meta.due !== undefined ? String(meta.due ?? '').trim() : existing.due;
  const doneDate = meta.doneDate !== undefined ? String(meta.doneDate ?? '').trim() : existing.doneDate;
  const emoji = PRIORITY_BY_ID.get(priorityId)?.emoji || '';
  const parts = [base];
  if (/^\d{4}-\d{2}-\d{2}$/.test(created)) parts.push(`➕ ${created}`);
  if (/^\d{4}-\d{2}-\d{2}$/.test(start)) parts.push(`🛫 ${start}`);
  if (/^\d{4}-\d{2}-\d{2}$/.test(scheduled)) parts.push(`⏳ ${scheduled}`);
  if (/^\d{4}-\d{2}-\d{2}$/.test(due)) parts.push(`📅 ${due}`);
  if (emoji) parts.push(emoji);
  if (/^\d{4}-\d{2}-\d{2}$/.test(doneDate)) parts.push(`✅ ${doneDate}`);
  return parts.join(' ').trim();
}

function splitLinesPreserveEol(text) {
  const parts = String(text ?? '').split(/(\r?\n)/);
  const lines = [];
  for (let i = 0; i < parts.length; i += 2) {
    lines.push({ text: parts[i], sep: parts[i + 1] ?? '' });
  }
  return lines;
}

function joinLinesPreserveEol(lines) {
  let out = '';
  for (const line of lines) out += line.text + line.sep;
  return out;
}

function updateFenceState(line, fence) {
  if (fence) {
    const closeRe = new RegExp(`^\\s*${fence.char}{${fence.len},}\\s*$`);
    if (closeRe.test(line)) return null;
    return fence;
  }
  const match = FENCE_OPEN_RE.exec(line);
  if (match) {
    return { char: match[1][0], len: match[1].length };
  }
  return null;
}

function splitFrontmatter(raw) {
  const text = String(raw ?? '');
  const match = HEADER_RE.exec(text);
  if (!match) return { prefix: '', content: text };
  return { prefix: match[0], content: text.slice(match[0].length) };
}

function filterDisplayTags(tags, row, taskTotal = 0) {
  if (!Array.isArray(tags) || tags.length === 0) return [];
  const title = typeof row?.title === 'string' ? row.title : '';
  const titleDates = title.match(ISO_DATE_RE) || [];
  const titleWords = new Set(
    title
      .split(/\s+/)
      .map(w => w.replace(/^#+/, '').toLowerCase())
      .filter(Boolean)
  );
  const dropTodo = taskTotal > 0 || row?.type === 'daily-log';

  const result = [];
  const seen = new Set();

  for (const rawTag of tags) {
    if (typeof rawTag !== 'string') continue;
    const tag = rawTag.trim().replace(/^#+/, '').trim();
    if (!tag) continue;
    const lower = tag.toLowerCase();
    if (seen.has(lower)) continue;

    if (DATE_PATH_TAG_RE.test(tag)) continue;
    if (PURE_DATE_TAG_RE.test(tag)) continue;
    if (titleDates.length > 0 && titleDates.some(d => tag.includes(d) || tag.includes(d.replace(/-/g, '/')))) continue;
    if (titleWords.has(lower)) continue;
    if (dropTodo && lower === 'todo') continue;

    seen.add(lower);
    result.push(tag);
  }

  return result;
}

function parseTaskStats(body) {
  if (typeof body !== 'string' || !body) return { done: 0, total: 0 };
  const lines = body.split(/\r?\n/);
  let fence = null;
  let inSummary = false;
  let done = 0;
  let total = 0;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!fence) {
      if (trimmed === SUMMARY_START) {
        inSummary = true;
        continue;
      }
      if (inSummary) {
        if (trimmed === SUMMARY_END) inSummary = false;
        continue;
      }
    }
    const nextFence = updateFenceState(line, fence);
    if (nextFence !== fence) {
      fence = nextFence;
      continue;
    }
    if (fence) continue;

    const match = TASK_NON_EMPTY_RE.exec(line);
    if (!match) continue;
    total++;
    if (match[1].toLowerCase() === 'x') done++;
  }

  return { done, total };
}

function extractTasks(body, opts = {}) {
  const { includeDone = false, max = Infinity } = opts || {};
  if (typeof body !== 'string' || !body || max <= 0) return [];
  const { content } = splitFrontmatter(body);
  const lines = content.split(/\r?\n/);
  let fence = null;
  let inSummary = false;
  let seen = 0;
  const tasks = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!fence) {
      if (trimmed === SUMMARY_START) {
        inSummary = true;
        continue;
      }
      if (inSummary) {
        if (trimmed === SUMMARY_END) inSummary = false;
        continue;
      }
    }
    const nextFence = updateFenceState(line, fence);
    if (nextFence !== fence) {
      fence = nextFence;
      continue;
    }
    if (fence) continue;

    const match = TASK_NON_EMPTY_RE.exec(line);
    if (!match) continue;
    const idx = seen++;
    const done = match[1].toLowerCase() === 'x';
    if (!includeDone && done) continue;
    const rawText = match[2].trim();
    const meta = parseTaskLineMeta(rawText);
    tasks.push({
      index: idx,
      done,
      rawText,
      cleanText: meta.cleanText,
      displayText: meta.displayText,
      priority: meta.priority,
      priorityRank: meta.priorityRank,
      due: meta.due,
      start: meta.start,
      scheduled: meta.scheduled,
      created: meta.created,
      doneDate: meta.doneDate,
      tags: meta.tags
    });
    if (tasks.length >= max) break;
  }

  return tasks;
}

function extractOpenTasks(body, max = 12) {
  return extractTasks(body, { includeDone: false, max }).map(item => ({
    ...item,
    text: item.rawText
  }));
}

function toggleTaskAtIndex(rawMarkdown, taskIndex, includeEmpty = false) {
  if (typeof rawMarkdown !== 'string' || !Number.isInteger(taskIndex) || taskIndex < 0) {
    return null;
  }
  const { prefix, content } = splitFrontmatter(rawMarkdown);
  const lines = splitLinesPreserveEol(content);
  const taskRe = includeEmpty ? TASK_TOGGLE_ANY_RE : TASK_TOGGLE_NON_EMPTY_RE;

  let fence = null;
  let inSummary = false;
  let seen = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].text;
    const trimmed = line.trim();
    if (!fence) {
      if (trimmed === SUMMARY_START) {
        inSummary = true;
        continue;
      }
      if (inSummary) {
        if (trimmed === SUMMARY_END) inSummary = false;
        continue;
      }
    }
    const nextFence = updateFenceState(line, fence);
    if (nextFence !== fence) {
      fence = nextFence;
      continue;
    }
    if (fence) continue;

    const match = taskRe.exec(line);
    if (!match) continue;
    if (seen === taskIndex) {
      const toggled = match[2] === ' ' ? 'x' : ' ';
      const rest = includeEmpty ? match[3] : match[3] + match[4];
      lines[i].text = match[1] + toggled + rest;
      return prefix + joinLinesPreserveEol(lines);
    }
    seen++;
  }

  return null;
}

function updateTasksInMarkdown(rawMarkdown, ops) {
  if (typeof rawMarkdown !== 'string' || !Array.isArray(ops) || ops.length === 0) return null;
  const opMap = new Map();
  for (const op of ops) {
    if (op && Number.isInteger(op.index) && op.index >= 0) {
      opMap.set(op.index, op);
    }
  }
  if (opMap.size === 0) return null;

  const { prefix, content } = splitFrontmatter(rawMarkdown);
  const lines = splitLinesPreserveEol(content);
  let fence = null;
  let inSummary = false;
  let seen = 0;
  let changed = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].text;
    const trimmed = line.trim();
    if (!fence) {
      if (trimmed === SUMMARY_START) {
        inSummary = true;
        continue;
      }
      if (inSummary) {
        if (trimmed === SUMMARY_END) inSummary = false;
        continue;
      }
    }
    const nextFence = updateFenceState(line, fence);
    if (nextFence !== fence) {
      fence = nextFence;
      continue;
    }
    if (fence) continue;

    const match = TASK_TOGGLE_NON_EMPTY_RE.exec(line);
    if (!match) continue;
    const idx = seen++;
    const op = opMap.get(idx);
    if (!op) continue;

    const nextMark = op.checked === undefined ? match[2] : (op.checked ? 'x' : ' ');
    let nextBody = match[4];
    if (op.priority !== undefined || op.due !== undefined || op.doneDate !== undefined) {
      const formatted = formatTaskText(match[4], {
        priority: op.priority,
        due: op.due,
        doneDate: op.doneDate
      });
      if (formatted) nextBody = formatted;
    }
    const nextLine = match[1] + nextMark + match[3] + nextBody;
    if (nextLine !== line) {
      lines[i].text = nextLine;
      changed = true;
    }
  }

  return changed ? prefix + joinLinesPreserveEol(lines) : null;
}

function appendTaskToBody(body, taskText, meta) {
  const source = typeof body === 'string' ? body : '';
  const rawTask = String(taskText ?? '').replace(/[\r\n]+/g, ' ').trim();
  const task = meta ? formatTaskText(rawTask, meta) : rawTask;
  if (!task) return source;

  const { prefix, content } = splitFrontmatter(source);
  const eol = /\r\n/.test(source) ? '\r\n' : '\n';
  const taskLine = `- [ ] ${task}`;
  const lines = splitLinesPreserveEol(content);

  let fence = null;
  let inSummary = false;
  let headingIdx = -1;
  let summaryLineIdx = -1;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].text;
    const trimmed = line.trim();
    if (!fence) {
      if (trimmed === SUMMARY_START) {
        if (summaryLineIdx === -1) summaryLineIdx = i;
        inSummary = true;
        continue;
      }
      if (inSummary) {
        if (trimmed === SUMMARY_END) inSummary = false;
        continue;
      }
    }
    const nextFence = updateFenceState(line, fence);
    if (nextFence !== fence) {
      fence = nextFence;
      continue;
    }
    if (fence) continue;

    if (headingIdx === -1 && TODO_HEADING_RE.test(line)) {
      headingIdx = i;
    }
  }

  if (headingIdx !== -1) {
    let sectionEnd = lines.length;
    let secFence = null;
    for (let i = headingIdx + 1; i < lines.length; i++) {
      const line = lines[i].text;
      if (!secFence && lines[i].text.trim() === SUMMARY_START) {
        sectionEnd = i;
        break;
      }
      const nextFence = updateFenceState(line, secFence);
      if (nextFence !== secFence) {
        secFence = nextFence;
        continue;
      }
      if (!secFence && ANY_HEADING_RE.test(line)) {
        sectionEnd = i;
        break;
      }
    }

    let firstNonBlank = -1;
    let lastTaskIdx = -1;
    let secScanFence = null;
    for (let i = headingIdx + 1; i < sectionEnd; i++) {
      const line = lines[i].text;
      const nextFence = updateFenceState(line, secScanFence);
      if (nextFence !== secScanFence) {
        secScanFence = nextFence;
        continue;
      }
      if (secScanFence) continue;
      if (firstNonBlank === -1 && line.trim() !== '') {
        firstNonBlank = i;
      }
      if (TASK_NON_EMPTY_RE.test(line)) {
        lastTaskIdx = i;
      }
    }

    if (firstNonBlank !== -1 && TASK_EMPTY_RE.test(lines[firstNonBlank].text)) {
      const indent = (lines[firstNonBlank].text.match(/^\s*/) || [''])[0];
      lines[firstNonBlank].text = indent + taskLine;
      return prefix + joinLinesPreserveEol(lines);
    }

    const insertAfter = lastTaskIdx !== -1 ? lastTaskIdx : headingIdx;
    const origSep = lines[insertAfter].sep;
    if (!origSep) {
      lines[insertAfter].sep = eol;
      lines.splice(insertAfter + 1, 0, { text: taskLine, sep: '' });
    } else {
      lines.splice(insertAfter + 1, 0, { text: taskLine, sep: origSep });
    }
    return prefix + joinLinesPreserveEol(lines);
  }

  if (summaryLineIdx !== -1) {
    let markerOffset = 0;
    for (let i = 0; i < summaryLineIdx; i++) {
      markerOffset += lines[i].text.length + lines[i].sep.length;
    }
    const before = content.slice(0, markerOffset).replace(/[ \t\r\n]+$/, '');
    const after = content.slice(markerOffset);
    if (!before) {
      return prefix + `${taskLine}${eol}${eol}${after}`;
    }
    const lastLine = before.split(/\r?\n/).pop() || '';
    const glue = TASK_NON_EMPTY_RE.test(lastLine) ? eol : `${eol}${eol}`;
    return prefix + `${before}${glue}${taskLine}${eol}${eol}${after}`;
  }

  const trimmed = content.replace(/[ \t\r\n]+$/, '');
  const trailingEol = /(?:\r\n|\n)$/.test(content) ? eol : '';
  if (!trimmed) {
    return prefix + taskLine + trailingEol;
  }
  const lastLine = trimmed.split(/\r?\n/).pop() || '';
  const glue = TASK_NON_EMPTY_RE.test(lastLine) ? eol : `${eol}${eol}`;
  return prefix + `${trimmed}${glue}${taskLine}${trailingEol}`;
}

function normalizeTaskKey(text) {
  return parseTaskLineMeta(text).cleanText.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
}

function appendTasksToBody(body, taskTexts, opts = {}) {
  let out = typeof body === 'string' ? body : '';
  if (!Array.isArray(taskTexts) || taskTexts.length === 0) return out;
  const dedupe = Boolean(opts.dedupe);
  const seen = new Set();
  if (dedupe) {
    for (const existing of extractTasks(out, { includeDone: true })) {
      const key = normalizeTaskKey(existing.rawText);
      if (key) seen.add(key);
    }
  }
  for (const item of taskTexts) {
    const text = typeof item === 'string' ? item : item?.text;
    const meta = typeof item === 'object' && item ? { priority: item.priority, due: item.due } : undefined;
    const raw = String(text ?? '').replace(/[\r\n]+/g, ' ').trim();
    if (!raw) continue;
    if (dedupe) {
      const key = normalizeTaskKey(raw);
      if (!key || seen.has(key)) continue;
      seen.add(key);
    }
    out = appendTaskToBody(out, raw, meta);
  }
  return out;
}

function analyzeLegacyTemplateLines(content) {
  const lines = splitLinesPreserveEol(content);
  const remove = new Set();
  const tasksRanges = [];
  let tasksBlocks = 0;
  let templaterLines = 0;
  let emptyTasks = 0;
  let orphanRules = 0;

  let fence = null;
  let inSummary = false;
  let tasksStart = -1;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].text;
    const trimmed = line.trim();
    if (!fence) {
      if (trimmed === SUMMARY_START) {
        inSummary = true;
        continue;
      }
      if (inSummary) {
        if (trimmed === SUMMARY_END) inSummary = false;
        continue;
      }
      const tasksOpen = TASKS_FENCE_OPEN_RE.exec(line);
      if (tasksOpen) {
        fence = { char: tasksOpen[1][0], len: tasksOpen[1].length, isTasks: true };
        tasksStart = i;
        remove.add(i);
        continue;
      }
    }
    const nextFence = updateFenceState(line, fence);
    if (fence?.isTasks) {
      remove.add(i);
      if (!nextFence) {
        tasksRanges.push([tasksStart, i]);
        tasksBlocks++;
        tasksStart = -1;
        fence = null;
      }
      continue;
    }
    if (nextFence !== fence) {
      fence = nextFence;
      continue;
    }
    if (fence) continue;

    if (TEMPLATER_LINE_RE.test(line)) {
      remove.add(i);
      templaterLines++;
    } else if (TASK_EMPTY_RE.test(line)) {
      remove.add(i);
      emptyTasks++;
    }
  }

  if (fence?.isTasks && tasksStart !== -1) {
    tasksRanges.push([tasksStart, lines.length - 1]);
    tasksBlocks++;
  }

  for (const [start, end] of tasksRanges) {
    let prev = start - 1;
    while (prev >= 0 && lines[prev].text.trim() === '') prev--;
    if (prev >= 0 && !remove.has(prev) && HR_LINE_RE.test(lines[prev].text)) {
      remove.add(prev);
      orphanRules++;
    }
    let next = end + 1;
    while (next < lines.length && lines[next].text.trim() === '') next++;
    if (next < lines.length && !remove.has(next) && HR_LINE_RE.test(lines[next].text)) {
      remove.add(next);
      orphanRules++;
    }
  }

  return {
    lines,
    remove,
    tasksBlocks,
    templaterLines,
    emptyTasks,
    orphanRules,
    hasNoise: tasksBlocks > 0 || templaterLines > 0 || emptyTasks > 0
  };
}

function detectLegacyTemplateNoise(rawMarkdown) {
  if (typeof rawMarkdown !== 'string' || !rawMarkdown) {
    return { hasNoise: false, tasksBlocks: 0, templaterLines: 0, emptyTasks: 0, orphanRules: 0 };
  }
  const { content } = splitFrontmatter(rawMarkdown);
  const { hasNoise, tasksBlocks, templaterLines, emptyTasks, orphanRules } = analyzeLegacyTemplateLines(content);
  return { hasNoise, tasksBlocks, templaterLines, emptyTasks, orphanRules };
}

function cleanLegacyTemplateNoise(rawMarkdown) {
  if (typeof rawMarkdown !== 'string' || !rawMarkdown) return rawMarkdown;
  const { prefix, content } = splitFrontmatter(rawMarkdown);
  const { lines, remove, hasNoise } = analyzeLegacyTemplateLines(content);
  if (!hasNoise) return rawMarkdown;
  const kept = [];
  for (let i = 0; i < lines.length; i++) {
    if (!remove.has(i)) kept.push(lines[i]);
  }
  const eol = /\r\n/.test(rawMarkdown) ? '\r\n' : '\n';
  let cleaned = joinLinesPreserveEol(kept);
  const multiBlankRe = eol === '\r\n' ? /(?:\r\n){3,}/g : /\n{3,}/g;
  cleaned = cleaned.replace(multiBlankRe, eol + eol);
  cleaned = cleaned.replace(/^(?:\r?\n)+/, '');
  return prefix + cleaned;
}

module.exports = {
  PRIORITY_LEVELS,
  filterDisplayTags,
  parseTaskLineMeta,
  parseTaskStats,
  extractTasks,
  extractOpenTasks,
  formatTaskText,
  toggleTaskAtIndex,
  updateTasksInMarkdown,
  appendTaskToBody,
  appendTasksToBody,
  detectLegacyTemplateNoise,
  cleanLegacyTemplateNoise
};
