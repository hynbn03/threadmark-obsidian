'use strict';

const VERSION = 1;
const MAX_PACK_BYTES = 1024 * 1024;
const MAX_TEMPLATES = 100;
const MAX_FIELDS = 100;
const MAX_OPTIONS = 100;
const FIELD_TYPES = new Set(['text', 'long', 'select', 'url', 'date', 'number']);
const DRAFT_KEYS = ['name', 'group', 'fields', 'review', 'promptKey', 'color', 'icon', 'bodyTemplate'];
const TEMPLATE_KEYS = ['id', ...DRAFT_KEYS];
const CATALOG_KEYS = [...TEMPLATE_KEYS, 'writing'];
const FIELD_KEYS = ['key', 'type', 'label', 'options', 'placeholder', 'default', 'hidden', 'tier'];
const NEW_STYLE = { group: '내 양식', icon: 'notebook-pen', color: '#36ac97' };

function fail(at, reason) {
  throw new Error(`${at}: ${reason}`);
}

function object(value, keys, at) {
  if (!value || typeof value !== 'object' ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    fail(at, '일반 객체여야 합니다.');
  }
  const result = Object.create(null);
  for (const key of Reflect.ownKeys(value)) {
    if (!keys.includes(key)) fail(at, '허용되지 않은 속성이 있습니다.');
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!Object.hasOwn(descriptor, 'value')) fail(at, '일반 값만 사용할 수 있습니다.');
    result[key] = descriptor.value;
  }
  return result;
}

function list(value, max, at) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) {
    fail(at, '배열이어야 합니다.');
  }
  if (value.length > max) fail(at, `최대 ${max}개까지 사용할 수 있습니다.`);
  if (Reflect.ownKeys(value).length !== value.length + 1) {
    fail(at, '빈 항목이나 별도 속성이 없는 배열이어야 합니다.');
  }
  const result = [];
  for (let i = 0; i < value.length; i++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, i);
    if (!descriptor || !Object.hasOwn(descriptor, 'value')) fail(at, '배열에는 일반 값만 사용할 수 있습니다.');
    result.push(descriptor.value);
  }
  return result;
}

function string(value, max, at) {
  if (typeof value !== 'string' || value.length > max) fail(at, `${max}자 이내의 문자열이어야 합니다.`);
  return value;
}

function nonBlank(value, max, at) {
  const trimmed = string(value, max, at).trim();
  if (!trimmed) fail(at, '비워 둘 수 없습니다.');
  return trimmed;
}

function key(value, at) {
  const result = string(value, 64, at);
  if (!/^[A-Za-z0-9_]/.test(result) || /[^A-Za-z0-9_-]/.test(result) ||
      result === 'prototype' || Object.hasOwn(Object.prototype, result)) {
    fail(at, '안전한 ASCII 식별자를 사용하세요(영문, 숫자, 밑줄, 하이픈).');
  }
  return result;
}

function customId(value, at) {
  const id = key(value, at);
  if (!/^user-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) {
    fail(at, '사용자 양식 ID는 user- 뒤에 소문자와 숫자를 하이픈으로 이어 사용하세요.');
  }
  return id;
}

function newId() {
  const crypto = globalThis.crypto;
  if (typeof crypto?.randomUUID === 'function') return `user-${crypto.randomUUID()}`;
  if (typeof crypto?.getRandomValues === 'function') {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    return `user-${Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')}`;
  }
  fail('양식 ID', '이 환경에서는 새 양식 ID를 생성할 수 없습니다.');
}

function boolean(value, at) {
  if (typeof value !== 'boolean') fail(at, '참 또는 거짓 값이어야 합니다.');
  return value;
}

function field(input, at) {
  if (!FIELD_TYPES.has(input.type)) fail(at, '지원하지 않는 항목 유형입니다.');
  const result = { key: key(input.key, `${at} 키`), type: input.type, label: nonBlank(input.label, 120, `${at} 이름`) };
  if (input.type === 'select') {
    const optionsAt = `${at} 선택지`;
    const options = list(input.options, MAX_OPTIONS, optionsAt).map(value => nonBlank(value, 120, optionsAt));
    if (!options.length || new Set(options).size !== options.length) {
      fail(optionsAt, '비어 있거나 중복되지 않는 선택지를 한 개 이상 입력하세요.');
    }
    result.options = options;
  } else if (input.options !== undefined) {
    fail(at, '선택 유형에만 선택지를 지정할 수 있습니다.');
  }
  if (input.placeholder !== undefined) result.placeholder = string(input.placeholder, 500, `${at} 안내문`);
  if (input.default !== undefined) result.default = string(input.default, 4096, `${at} 기본값`);
  const preset = result.default;
  if (preset) {
    if (result.type === 'select' && !result.options.includes(preset)) fail(at, '기본값을 선택지에 포함하세요.');
    if (result.type === 'date' && preset !== 'today' &&
        (!/^\d{4}-\d{2}-\d{2}$/.test(preset) || !Number.isFinite(Date.parse(preset)) ||
          new Date(preset).toISOString().slice(0,10) !== preset)) fail(at, '기본값은 today 또는 유효한 날짜여야 합니다.');
    if (result.type === 'number' && (!preset.trim() || !Number.isFinite(Number(preset)))) fail(at, '기본값은 숫자여야 합니다.');
  }
  if(input.tier!==undefined) {
    if(!["deep","expert"].includes(input.tier)) fail(at,"알 수 없는 표시 단계입니다.");
    result.tier=input.tier;
  }
  if (input.hidden !== undefined) result.hidden = boolean(input.hidden, `${at} 숨김`);
  return result;
}

function template(input, id, fields, at) {
  const labels = fields.filter(f=>!f.hidden).map(f=>nameKey(f.label));
  if (new Set(labels).size !== labels.length) fail(at, '항목 이름이 중복됩니다.');
  const result = { id, name: nonBlank(input.name, 120, `${at} 이름`), fields };
  if (input.group !== undefined) {
    const group = string(input.group, 120, `${at} 그룹`).trim();
    if (group) result.group = group;
  }
  if (input.review !== undefined) result.review = boolean(input.review, `${at} 복습`);
  if (input.promptKey !== undefined) {
    const promptKey = key(input.promptKey, `${at} 복습 질문 키`);
    if (!fields.some(item => item.key === promptKey)) fail(at, '복습 질문 키에 해당하는 항목이 없습니다.');
    result.promptKey = promptKey;
  }
  if (input.color !== undefined) {
    const color = string(input.color, 7, `${at} 색상`);
    if (!/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(color)) fail(at, '색상은 16진수 표기여야 합니다.');
    result.color = color;
  }
  if (input.icon !== undefined) result.icon = key(input.icon, `${at} 아이콘`);
  if (input.bodyTemplate !== undefined) result.bodyTemplate = string(input.bodyTemplate, 20000, `${at} 본문 템플릿`);
  return result;
}

function existingTemplate(value, at) {
  const input = object(value, TEMPLATE_KEYS, at);
  const id = customId(input.id, `${at} ID`);
  const fields = list(input.fields, MAX_FIELDS, `${at} 항목`).map((value, i) => {
    const fieldAt = `${at} 항목 ${i + 1}`;
    return field(object(value, FIELD_KEYS, fieldAt), fieldAt);
  });
  if (new Set(fields.map(item => item.key)).size !== fields.length) fail(at, '항목 키가 중복됩니다.');
  return template(input, id, fields, at);
}

const nameKey = name => name.trim().normalize('NFC').toLowerCase();

function catalogEntries(catalog) {
  return list(catalog, Infinity, '양식 목록').map(item => {
    const entry = object(item, CATALOG_KEYS, '목록의 양식');
    return { id: key(entry.id, '목록의 양식 ID'), name: nonBlank(entry.name, 120, '목록의 양식 이름') };
  });
}

function saveType(draft, catalog, previous = null) {
  const input = object(draft, DRAFT_KEYS, '새 양식');
  const old = previous === null ? null : existingTemplate(previous, '이전 양식');
  const entries = catalogEntries(catalog);
  const ids = new Set(entries.map(item => item.id));
  let id = old?.id;
  if (!id) {
    do { id = newId(); } while (ids.has(id));
  }

  const prior = new Map((old?.fields || []).map(item => [item.key, item]));
  const used = new Set();
  const drafts = list(input.fields, MAX_FIELDS, '양식 항목').map((value, i) => {
    const at = `항목 ${i + 1}`;
    const item = object(value, FIELD_KEYS, at);
    if (item.key !== undefined) {
      key(item.key, `${at} 키`);
      if (used.has(item.key)) fail(at, '항목 키가 중복됩니다.');
      if (old && !prior.has(item.key)) fail(at, '이전 양식에 없는 키입니다. 새 항목의 키는 비워 두세요.');
      used.add(item.key);
    }
    return item;
  });

  // Reserve all historical and explicitly supplied keys before assigning any new ones.
  const reserved = new Set([...prior.keys(), ...used]);
  let next = 1;
  const fields = drafts.map((item, i) => {
    const at = `항목 ${i + 1}`;
    if (item.key === undefined) {
      while (reserved.has(`f${next}`)) next++;
      item.key = `f${next++}`;
    }
    const existing = prior.get(item.key);
    if (existing && item.type !== existing.type) fail(at, '기존 항목의 유형은 변경할 수 없습니다.');
    return field({ ...existing, ...item }, at);
  });
  for (const [fieldKey, item] of prior) {
    if (!used.has(fieldKey)) fields.push({ ...item, hidden: true });
  }
  if (fields.length > MAX_FIELDS) fail('양식 항목', `숨긴 항목을 포함해 최대 ${MAX_FIELDS}개까지 사용할 수 있습니다.`);

  const result = template({ ...(old || NEW_STYLE), ...input }, id, fields, '양식');
  if (entries.some(item => item.id !== old?.id && nameKey(item.name) === nameKey(result.name))) {
    fail('양식 이름', '이미 사용 중인 양식 이름입니다.');
  }
  formatPack([result]);
  return result;
}

function checkSize(text) {
  if (text.length > MAX_PACK_BYTES || new TextEncoder().encode(text).length > MAX_PACK_BYTES) {
    fail('양식 묶음', '크기는 최대 1 MiB입니다.');
  }
}

function formatPack(types) {
  const text = JSON.stringify({ version: VERSION, types }, null, 2) + '\n';
  checkSize(text);
  return text;
}

function packTypes(values, catalog) {
  const ids = new Set(catalog.map(item => item.id));
  const names = new Set(catalog.map(item => nameKey(item.name)));
  return list(values, MAX_TEMPLATES, '양식 묶음').map((value, i) => {
    const at = `양식 ${i + 1}`;
    const item = existingTemplate(value, at);
    const name = nameKey(item.name);
    if (ids.has(item.id)) fail(at, '이미 사용 중인 양식 ID입니다.');
    if (names.has(name)) fail(at, '이미 사용 중인 양식 이름입니다.');
    ids.add(item.id);
    names.add(name);
    return item;
  });
}

function exportPack(types) {
  return formatPack(packTypes(types, []));
}

function importPack(text, catalog) {
  if (typeof text !== 'string') fail('양식 묶음', 'JSON 문자열이어야 합니다.');
  checkSize(text);
  let parsed;
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    fail('양식 묶음', '올바른 JSON 형식이 아닙니다.');
  }
  const pack = object(parsed, ['version', 'types'], '양식 묶음');
  if (pack.version !== VERSION) fail('양식 묶음', '지원하지 않는 스키마 버전입니다.');
  const types = packTypes(pack.types, catalogEntries(catalog));
  formatPack(types);
  return types;
}

module.exports = { saveType, exportPack, importPack };
