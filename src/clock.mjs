export function parseTimeToMinutes(value) {
  const match = String(value || "").match(/^(\d{1,2})[:.](\d{2})$/);
  if (!match) {
    return null;
  }

  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 24 || minutes > 59 || (hours === 24 && minutes !== 0)) {
    return null;
  }

  return clampMinutes(hours * 60 + minutes);
}

export function formatMinutes(minutes) {
  const clamped = clampMinutes(minutes);
  const hours = Math.floor(clamped / 60);
  const mins = clamped % 60;
  return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
}

export function clampMinutes(minutes) {
  return Math.max(0, Math.min(24 * 60, Math.round(minutes)));
}

export function clockMinutes(value, allowDayEnd = false) {
  if (typeof value !== "string") return null;
  if (/^(?:다음 자정|End of day)$/i.test(value.trim())) return allowDayEnd ? 1440 : null;
  const period = /^(?:(오전|오후|am|pm)\s*)?(\d{1,2})[:.]?(\d{2})\s*(am|pm)?$/i.exec(value.trim());
  if (period && (period[1] || period[4])) {
    const [,prefix,h,m,suffix] = period;
    if (prefix && suffix || +h < 1 || +h > 12 || +m > 59) return null;
    return (/^(?:오후|pm)$/i.test(prefix || suffix) ? 720 : 0) + (+h % 12)*60 + +m;
  }
  const minutes = parseTimeToMinutes(value.trim().replace(/^(\d{1,2})(\d\d)$/, "$1:$2"));
  return minutes === 1440 && !allowDayEnd ? null : minutes;
}

// Pasted UI text is localised. Keep Markdown parsing independent of display language.
export function pastedRange(text) {
  const parts = text.trim().split(/[-–—~～→]/);
  if (parts.length !== 2 || /[\r\n]/.test(text.trim())) return null;
  const [from, to] = parts;
  const marked = s => /오전|오후|[ap]m/i.test(s);
  // A single AM/PM on a range like "2:00 - 3:00 PM" is ambiguous.
  if (marked(from) !== marked(to) && !/^(?:다음 자정|End of day)$/i.test(to.trim())) return null;
  const start = clockMinutes(from), end = clockMinutes(to, true);
  return start === null || end === null ? null : [start, end];
}
