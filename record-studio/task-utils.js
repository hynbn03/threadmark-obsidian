'use strict';

const HEADER_RE = /^\ufeff?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/;
const SUMMARY_START = '<!-- record-studio:fields:start -->';
const SUMMARY_END = '<!-- record-studio:fields:end -->';

const DATE_PATH_TAG_RE = /^(?:daily|journal|diary|log|note)[/-]\d{4}[-/]\d{2}[-/]\d{2}$/i;
const PURE_DATE_TAG_RE = /^\d{4}[-/]\d{2}[-/]\d{2}$/;
const ISO_DATE_RE = /\d{4}-\d{2}-\d{2}/g;
const TODO_HEADING_RE = /^\s*#{1,2}\s+(?:\[\s*to\s*do\s*\]|to\s*do)\s*$/i;
const ANY_HEADING_RE = /^\s*#{1,6}\s+/;
const FENCE_OPEN_RE = /^\s*(`{3,}|~{3,})/;

const TASK_NON_EMPTY_RE = /^\s*(?:[-*+]|\d+\.)\s+\[([ xX])\]\s+(\S.*)$/;
const TASK_TOGGLE_NON_EMPTY_RE = /^(\s*(?:[-*+]|\d+\.)\s+\[)([ xX])(\]\s+\S.*)$/;
const TASK_TOGGLE_ANY_RE = /^(\s*(?:[-*+]|\d+\.)\s+\[)([ xX])(\](?:\s.*)?)$/;
const TASK_EMPTY_RE = /^\s*(?:[-*+]|\d+\.)\s+\[[ xX]\]\s*$/;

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

function extractOpenTasks(body, max = 12) {
  if (typeof body !== 'string' || !body || max <= 0) return [];
  const { content } = splitFrontmatter(body);
  const lines = content.split(/\r?\n/);
  let fence = null;
  let inSummary = false;
  let seen = 0;
  const open = [];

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
    if (match[1] === ' ') {
      open.push({ index: idx, text: match[2].trim() });
      if (open.length >= max) break;
    }
  }

  return open;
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
      lines[i].text = match[1] + toggled + match[3];
      return prefix + joinLinesPreserveEol(lines);
    }
    seen++;
  }

  return null;
}

function appendTaskToBody(body, taskText) {
  const source = typeof body === 'string' ? body : '';
  const task = String(taskText ?? '').replace(/[\r\n]+/g, ' ').trim();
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

module.exports = {
  filterDisplayTags,
  parseTaskStats,
  extractOpenTasks,
  toggleTaskAtIndex,
  appendTaskToBody
};
