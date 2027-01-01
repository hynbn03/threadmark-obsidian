'use strict';

const { localDay } = require('./model');

// Scope legacy keys to their types: storage locations and URLs are not places.
const placeKeys = new Map([
  ['running','course'],
  ['restaurant', 'area'],
  ['activity', 'venue'],
  ['place', 'address'],
  ['field-observation', 'setting'],
  ['shoot', 'scene'],
  ['trip-plan', 'destination'],
]);
const placeLabels = new Set(['장소', '여행지', '주소', '지역']);
const collator = new Intl.Collator('ko', { numeric: true });

function normalizePlace(value) {
  return typeof value === 'string'
    ? value.split('/').map(segment => segment.trim()).filter(Boolean).join('/')
    : '';
}

function isDate(value) {
  if (typeof value !== 'string' || value.length !== 10 || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
}

function isTime(value) {
  return typeof value === 'string' && value.length === 5 && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function validContext(context = {}) {
  if (!context || typeof context !== 'object' || Array.isArray(context)) return false;
  const { when = '', time = '', where = '' } = context;
  return typeof where === 'string' && (when === '' || isDate(when)) &&
    (time === '' || (when !== '' && isTime(time)));
}

function whenOf(fields, type) {
  if (Object.hasOwn(fields, '$when')) return isDate(fields.$when) ? fields.$when : '';
  if(type?.id==="medical-history"||type?.id==="skill-session")return isDate(fields.day)?fields.day:"";
  for (const { key, hidden, type: kind } of type?.fields || []) {
    if (!hidden && kind === 'date' && key !== 'review' && key !== 'created' && isDate(fields[key])) {
      return fields[key];
    }
  }
  return '';
}

function whereOf(fields, type) {
  if (Object.hasOwn(fields, '$where')) return normalizePlace(fields.$where);
  const known = placeKeys.get(type?.id);
  for (const { key, label, hidden, type: kind } of type?.fields || []) {
    if (!hidden && kind === 'text' && (key === known || placeLabels.has(label))) {
      const where = normalizePlace(fields[key]);
      if (where) return where;
    }
  }
  return '';
}

function contextOf(row, type) {
  const fields = row.fields || {};
  const when = whenOf(fields, type);
  return { when, time: when && isTime(fields.$time) ? fields.$time : '', where: whereOf(fields, type) };
}

const datePath = day => day.replace(/-/g, '/');

function createdPath(value) {
  if (value == null || value === '') return '';
  const date = new Date(value);
  if (!Number.isFinite(+date) || date.getFullYear() < 0 || date.getFullYear() > 9999) return '';
  return datePath(localDay(0, date).padStart(10, '0'));
}

const within = (path, parent) => path === parent || path.startsWith(`${parent}/`);

function branches(rows, byId, axis, parent = '') {
  const dated = axis === 'when' || axis === 'created';
  if (!dated && axis !== 'where' && axis !== 'topic') return [];
  if (!dated) parent = normalizePlace(parent);
  const prefix = parent ? `${parent}/` : '';
  const depth = parent ? parent.split('/').length : 0;
  const counts = new Map();
  const seen = new Set();

  function childOf(path) {
    if (!path.startsWith(prefix) || path.length === prefix.length) return '';
    const end = path.indexOf('/', prefix.length);
    return end === -1 ? path : path.slice(0, end);
  }

  function count(path) {
    if (path) counts.set(path, (counts.get(path) || 0) + 1);
  }

  for (const row of rows) {
    const identity = row.path || row;
    if (seen.has(identity)) continue;
    seen.add(identity);
    if (axis === 'topic') {
      const children = new Set();
      for (const tag of row.tags || []) children.add(childOf(normalizePlace(tag)));
      for (const child of children) count(child);
    } else if (axis === 'created') {
      count(childOf(createdPath(row.created)));
    } else {
      const type = byId.get(row.type);
      const fields = row.fields || {};
      count(childOf(dated ? datePath(whenOf(fields, type)) : whereOf(fields, type)));
    }
  }

  return [...counts].sort(([a], [b]) => collator.compare(a, b)).map(([path, count]) => {
    const segment = path.slice(prefix.length);
    const label = !dated ? segment : `${depth ? Number(segment) : segment}${['년', '월', '일'][depth]}`;
    return { path, label, count };
  });
}

function timeline(rows, byId, filter = {}) {
  const { when, created, chronological } = filter;
  if (!when && !created && !chronological && !filter.where && !filter.topic) return rows;
  const where = normalizePlace(filter.where);
  const topic = normalizePlace(filter.topic);
  const result = [];
  for (const row of rows) {
    if (topic && !(row.tags || []).some(tag => within(normalizePlace(tag), topic))) continue;
    if (created && !within(createdPath(row.created), created)) continue;
    const fields = row.fields || {};
    const type = where || when || chronological ? byId.get(row.type) : undefined;
    if (where && !within(whereOf(fields, type), where)) continue;
    const day = when || chronological ? whenOf(fields, type) : '';
    if (when && !within(datePath(day), when)) continue;
    if (chronological) {
      const time = day && isTime(fields.$time) ? fields.$time : '';
      result.push({ row, key: day ? day + time : '~' });
    } else {
      result.push(row);
    }
  }
  if (!chronological) return result;
  return result.sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0).map(item => item.row);
}

module.exports = { contextOf, branches, timeline, normalizePlace, validContext, isDate, isTime };
