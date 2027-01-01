// Metadata lives outside links, examples and comments. The mask has the same
// UTF-16 offsets as the Markdown, so edits always slice the original string.
const protectedChar = "\uFFFC";
const adjacentDate = /^[\[(](?:scheduled|start|due)::\s*\d{4}-\d{2}-\d{2}[\])]/i;
const candidates = /`|\[\[|\]\(|\]\[|%%|<!--|:\/\/|www\./i;

function destinationEnd(line, start) {
  const opener = line[start], closer = opener === "(" ? ")" : "]";
  let depth = 1;
  for (let i = start + 1; i < line.length; i++) {
    if (line[i] === "\\") i++;
    else if (line[i] === opener) depth++;
    else if (line[i] === closer && !--depth) return i + 1;
  }
  return line.length;
}

function codeEnd(line, start, length) {
  const ticks = /`+/g;
  ticks.lastIndex = start;
  for (let run; (run = ticks.exec(line));) if (run[0].length === length) return ticks.lastIndex;
  return line.length;
}

export function protectedSpans(line) {
  const markers = /\\.|`+|%%|<!--|\[\[|\[|\]|(?:[a-z][\w+.-]{0,20}:\/\/|\bwww\.)[^\s<>\]]+/gi;
  const labels = [], spans = [];
  for (let match; (match = markers.exec(line));) {
    const token = match[0];
    let start = match.index, end = markers.lastIndex, comment, open;
    if (token[0] === "\\") continue;
    if (token === "[") { labels.push(start); continue; }
    if (token === "]") {
      start = labels.pop();
      if (start === undefined || (line[end] !== "(" && line[end] !== "[")) continue;
      // Adjacent Dataview fields and wiki links are not reference destinations.
      if (line.startsWith("[[", end) || (adjacentDate.test(line.slice(end)) &&
          line.slice(start, end).match(adjacentDate)?.[0].length === end - start)) continue;
      end = destinationEnd(line, end);
    } else if (token === "[[" || token === "%%" || token === "<!--") {
      const close = token === "[[" ? "]]" : token === "%%" ? "%%" : "-->";
      const stop = line.indexOf(close, end);
      end = stop < 0 ? line.length : stop + close.length;
      comment = token !== "[[";
      if (comment && stop < 0) open = close;
    } else if (token[0] === "`") end = codeEnd(line, end, token.length);
    // An outer link also owns any inline code in its label.
    while (spans.length && spans.at(-1).start >= start) spans.pop();
    spans.push({ start, end, comment, open });
    markers.lastIndex = end;
  }
  return spans;
}

export function taskComments(line) {
  return /%%|<!--/.test(line) ? protectedSpans(line).filter(span => span.comment) : [];
}

export function openComment(line) {
  return /%%|<!--/.test(line) && protectedSpans(line).at(-1)?.open;
}

export function taskSurface(line) {
  if (!candidates.test(line)) return line;
  let result = "", pos = 0;
  for (const { start, end } of protectedSpans(line)) {
    result += line.slice(pos, start) + protectedChar.repeat(end - start);
    pos = end;
  }
  return pos ? result + line.slice(pos) : line;
}

export function mapTaskText(line, change, surface = taskSurface(line)) {
  if (surface === line) return change(line);
  let result = "", pos = 0;
  for (const mask of surface.matchAll(/\uFFFC+/g)) {
    result += change(line.slice(pos, mask.index));
    pos = mask.index + mask[0].length;
    result += line.slice(mask.index, pos);
  }
  return result + change(line.slice(pos));
}
