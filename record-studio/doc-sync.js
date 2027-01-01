'use strict';

const SUMMARY_START = '<!-- record-studio:fields:start -->';
const SUMMARY_END = '<!-- record-studio:fields:end -->';
const BLOCK_RE = /(?:^|\r?\n)<!-- record-studio:fields:start -->[\s\S]*?<!-- record-studio:fields:end -->(?:\r?\n)?/;

function formatFieldLine(label, value) {
  const lines = String(value).replace(/\r\n/g, '\n').split('\n');
  if (lines.length === 1) return `> - **${label}**: ${lines[0]}`;
  return `> - **${label}**:\n` + lines.map(l => `>   ${l}`).join('\n');
}

function renderSummary(row, type) {
  if (!type?.fields?.length) return '';
  const items = [];
  for (const def of type.fields) {
    if (def.hidden) continue;
    const raw = row.fields?.[def.key];
    if (typeof raw !== 'string' || !raw.trim()) continue;
    items.push(formatFieldLine(def.label, raw.trim()));
  }
  if (!items.length) return '';
  const heading = type.name || row.type;
  return [SUMMARY_START, `> [!summary] ${heading}`, ...items, SUMMARY_END].join('\n');
}

function stripSummary(body) {
  const text = String(body || '');
  const match = BLOCK_RE.exec(text);
  if (!match) return text;
  const before = text.slice(0, match.index).replace(/[ \t]+$/, '');
  const after = text.slice(match.index + match[0].length).replace(/^\r?\n/, '');
  if (!before) return after;
  if (!after) return before;
  return before + '\n\n' + after;
}

function syncBodyFields(body, row, type) {
  const text = String(body || '');
  const block = renderSummary(row, type);
  const existing = BLOCK_RE.exec(text);
  if (existing) {
    if (!block) return stripSummary(text);
    const prefix = existing.index > 0 && text[existing.index] === '\n' ? '\n' : '';
    const suffix = existing[0].endsWith('\n') ? '\n' : '';
    return text.slice(0, existing.index) + prefix + block + suffix + text.slice(existing.index + existing[0].length);
  }
  if (!block) return text;
  const trimmed = text.replace(/\s+$/, '');
  return trimmed ? `${trimmed}\n\n${block}\n` : `${block}\n`;
}

module.exports = { SUMMARY_START, SUMMARY_END, renderSummary, stripSummary, syncBodyFields };
