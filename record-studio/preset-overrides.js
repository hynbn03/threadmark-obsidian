'use strict';

const MAX_PACK_BYTES = 1024 * 1024;
const MAX_FIELDS = 100;
const MAX_OPTIONS = 100;
const FIELD_TYPES = new Set(['text', 'long', 'select', 'url', 'date', 'number']);
const FIELD_KEYS = ['key', 'type', 'label', 'options', 'placeholder', 'default', 'hidden', 'tier'];
const OVERRIDE_KEYS = ['id', 'name', 'group', 'fields', 'review', 'promptKey', 'color', 'icon', 'writing', 'bodyTemplate'];
const CUSTOM_KEY_RE = /^u[1-9]\d*$/;
const BUILTIN_ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function fail(at, reason) {
  throw new Error(`${at}: ${reason}`);
}

function isPlainObject(value) {
  return Boolean(value && typeof value === 'object' &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value)));
}

function object(value, keys, at) {
  if (!isPlainObject(value)) fail(at, '일반 객체여야 합니다.');
  const result = Object.create(null);
  for (const k of Reflect.ownKeys(value)) {
    if (!keys.includes(k)) fail(at, '허용되지 않은 속성이 있습니다.');
    const descriptor = Object.getOwnPropertyDescriptor(value, k);
    if (!Object.hasOwn(descriptor, 'value')) fail(at, '일반 값만 사용할 수 있습니다.');
    result[k] = descriptor.value;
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

function boolean(value, at) {
  if (typeof value !== 'boolean') fail(at, '참 또는 거짓 값이어야 합니다.');
  return value;
}

const nameKey = name => name.trim().normalize('NFC').toLowerCase();

function cloneField(f) {
  const copy = {};
  for (const k of FIELD_KEYS) {
    if (f[k] === undefined) continue;
    copy[k] = k === 'options' && Array.isArray(f[k]) ? f[k].slice() : f[k];
  }
  return copy;
}

function field(input, at) {
  if (!FIELD_TYPES.has(input.type)) fail(at, '지원하지 않는 항목 유형입니다.');
  const result = { key: key(input.key, `${at} 키`), type: input.type, label: nonBlank(input.label, 120, `${at} 이름`) };
  if (input.type === 'select') {
    const optionsAt = `${at} 선택지`;
    const options = list(input.options, MAX_OPTIONS, optionsAt).map(v => nonBlank(v, 120, optionsAt));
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
          new Date(preset).toISOString().slice(0, 10) !== preset)) {
      fail(at, '기본값은 today 또는 유효한 날짜여야 합니다.');
    }
    if (result.type === 'number' && (!preset.trim() || !Number.isFinite(Number(preset)))) {
      fail(at, '기본값은 숫자여야 합니다.');
    }
  }
  if (input.tier !== undefined) {
    if (!['core', 'more', 'deep', 'expert'].includes(input.tier)) fail(at, '알 수 없는 표시 단계입니다.');
    result.tier = input.tier;
  }
  if (input.hidden !== undefined) result.hidden = boolean(input.hidden, `${at} 숨김`);
  return result;
}

function template(input, id, fields, writing, at) {
  const labels = fields.filter(f => !f.hidden).map(f => nameKey(f.label));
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
  if (writing !== undefined) result.writing = writing;
  return result;
}

function checkBuiltin(builtin) {
  if (!isPlainObject(builtin)) fail('기본 양식', '일반 객체여야 합니다.');
  const id = key(builtin.id, '기본 양식 ID');
  if (!BUILTIN_ID_RE.test(id)) fail('기본 양식 ID', '안전한 ASCII 식별자를 사용하세요(영문, 숫자, 밑줄, 하이픈).');
  const rawFields = list(builtin.fields, MAX_FIELDS, '기본 양식 항목');
  const fields = rawFields.map((item, i) => {
    const f = object(item, FIELD_KEYS, `기본 양식 항목 ${i + 1}`);
    return field(f, `기본 양식 항목 ${i + 1}`);
  });
  if (new Set(fields.map(f => f.key)).size !== fields.length) fail('기본 양식', '항목 키가 중복됩니다.');
  const writing = builtin.writing !== undefined ? boolean(builtin.writing, '기본 양식 writing') : undefined;
  return { id, fields, writing, raw: builtin };
}

function checkSize(value) {
  const text = JSON.stringify(value);
  if (text.length > MAX_PACK_BYTES || new TextEncoder().encode(text).length > MAX_PACK_BYTES) {
    fail('양식 묶음', '크기는 최대 1 MiB입니다.');
  }
}

/**
 * Create and validate a preset override for a built-in template.
 * Keeps builtin.id and builtin.writing intact, locks existing field key types,
 * preserves omitted keys with hidden: true, and assigns u1, u2, ... to new fields.
 */
function savePresetOverride(draft, builtin, catalog = []) {
  const base = checkBuiltin(builtin);
  const input = object(draft, OVERRIDE_KEYS, '기본 양식 편집');
  if (input.id !== undefined && input.id !== base.id) {
    fail('기본 양식 ID', '기본 양식 ID는 변경할 수 없습니다.');
  }

  const rawCatalog = list(catalog, Infinity, '양식 목록');
  let priorEntry = null;
  const entries = rawCatalog.map(item => {
    const entry = object(item, OVERRIDE_KEYS, '목록의 양식');
    const id = key(entry.id, '목록의 양식 ID');
    const name = nonBlank(entry.name, 120, '목록의 양식 이름');
    if (id === base.id) priorEntry = entry;
    return { id, name };
  });

  const builtinPrior = new Map(base.fields.map(f => [f.key, f]));
  const prior = new Map(builtinPrior);
  if (priorEntry && Array.isArray(priorEntry.fields)) {
    for (const item of priorEntry.fields) {
      if (!isPlainObject(item) || typeof item.key !== 'string') continue;
      if (prior.has(item.key) || !CUSTOM_KEY_RE.test(item.key)) continue;
      try {
        prior.set(item.key, field(object(item, FIELD_KEYS, '기존 항목'), '기존 항목'));
      } catch {
        // Ignore malformed historical custom entry during merge.
      }
    }
  }

  const used = new Set();
  const drafts = list(input.fields, MAX_FIELDS, '양식 항목').map((value, i) => {
    const at = `항목 ${i + 1}`;
    const item = object(value, FIELD_KEYS, at);
    if (item.key !== undefined) {
      key(item.key, `${at} 키`);
      if (used.has(item.key)) fail(at, '항목 키가 중복됩니다.');
      if (!prior.has(item.key) && !CUSTOM_KEY_RE.test(item.key)) {
        fail(at, '이전 양식에 없는 키입니다. 새 항목의 키는 비워 두세요.');
      }
      used.add(item.key);
    }
    return item;
  });

  const reserved = new Set([...prior.keys(), ...used]);
  let next = 1;
  const fields = drafts.map((item, i) => {
    const at = `항목 ${i + 1}`;
    if (item.key === undefined) {
      while (reserved.has(`u${next}`)) next++;
      item.key = `u${next++}`;
      reserved.add(item.key);
    }
    const existing = prior.get(item.key);
    if (existing && item.type !== existing.type) {
      fail(at, '기존 항목의 유형은 변경할 수 없습니다.');
    }
    const merged = existing ? { ...cloneField(existing), ...item } : { ...item };
    if (item.options === undefined && existing?.options) merged.options = existing.options.slice();
    if (!Object.hasOwn(item, 'tier') || item.tier === undefined || item.tier === '' || item.tier === null) {
      delete merged.tier;
    }
    if (Object.hasOwn(item, 'placeholder') &&
        (item.placeholder === '' || item.placeholder === null || item.placeholder === undefined)) {
      delete merged.placeholder;
    }
    return field(merged, at);
  });

  for (const [fieldKey, item] of prior) {
    if (!used.has(fieldKey)) fields.push({ ...cloneField(item), hidden: true });
  }
  if (fields.length > MAX_FIELDS) {
    fail('양식 항목', `숨긴 항목을 포함해 최대 ${MAX_FIELDS}개까지 사용할 수 있습니다.`);
  }

  const baseMeta = {};
  for (const k of ['name', 'group', 'review', 'promptKey', 'color', 'icon']) {
    if (base.raw[k] !== undefined) baseMeta[k] = base.raw[k];
  }
  const mergedMeta = { ...baseMeta, ...input };
  if (input.name === undefined && baseMeta.name !== undefined) mergedMeta.name = baseMeta.name;
  const result = template(mergedMeta, base.id, fields, base.writing, '양식');

  if (entries.some(item => item.id !== base.id && nameKey(item.name) === nameKey(result.name))) {
    fail('양식 이름', '이미 사용 중인 양식 이름입니다.');
  }
  checkSize(result);
  return result;
}

/**
 * Validate a stored preset override against its immutable built-in template.
 * Returns true if valid, false otherwise (never throws).
 */
function validPresetOverride(stored, builtin) {
  try {
    const base = checkBuiltin(builtin);
    const input = object(stored, OVERRIDE_KEYS, '기본 양식 설정');
    if (input.id !== base.id) return false;
    if (Boolean(input.writing) !== Boolean(base.writing)) return false;
    if (base.writing !== undefined && input.writing !== base.writing) return false;

    const builtinPrior = new Map(base.fields.map(f => [f.key, f]));
    const rawFields = list(input.fields, MAX_FIELDS, '양식 항목');
    const seenKeys = new Set();
    const fields = rawFields.map((value, i) => {
      const at = `항목 ${i + 1}`;
      const f = field(object(value, FIELD_KEYS, at), at);
      if (seenKeys.has(f.key)) fail(at, '항목 키가 중복됩니다.');
      seenKeys.add(f.key);
      const existing = builtinPrior.get(f.key);
      if (existing) {
        if (f.type !== existing.type) fail(at, '기존 항목의 유형은 변경할 수 없습니다.');
      } else if (!CUSTOM_KEY_RE.test(f.key)) {
        fail(at, '이전 양식에 없는 키입니다. 새 항목의 키는 비워 두세요.');
      }
      return f;
    });

    const result = template(input, base.id, fields, base.writing, '양식');
    checkSize(result);
    return true;
  } catch {
    return false;
  }
}

module.exports = { savePresetOverride, validPresetOverride };
