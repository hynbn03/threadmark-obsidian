'use strict';

const { isDate } = require("./facets");
const FOLDER = '\uAE30\uB85D\uC2E4';
const DEFAULTS = { body: '', fields: {}, starred: false, source: '', review: '', tags: [] };
const METADATA = Object.freeze(['type', 'title', 'created', 'updated', 'starred', 'source', 'review', 'tags']);
const recordFile = Symbol("record file");
const extraHeader = Symbol("extra frontmatter");
const pending = new WeakMap();
const whenIdle = owner => pending.get(owner) ?? Promise.resolve();

// The caller gets the real result. The next writer waits only for completion.
function enqueue(owner,write) {
  const task=whenIdle(owner).then(write);
  pending.set(owner,task.then(()=>{},()=>{}));
  return task;
}
const encoder = new TextEncoder();
const stemBytes = new Uint8Array(252); // 255 UTF-8 bytes including ".md".
const INVALID = /[<>:"/\\|?*#^\[\]\x00-\x1f\x7f\uD800-\uDFFF]/u;
const reserved = name => /^(?:con|prn|aux|nul|com[1-9\u00b9\u00b2\u00b3]|lpt[1-9\u00b9\u00b2\u00b3]|conin\$|conout\$)$/i
  .test(name.split('.',1)[0].trimEnd());

function validSegment(part) {
  return !!part && !/^[.\s]|[.\s]$/.test(part) && !INVALID.test(part) && !reserved(part);
}

function validPath(path) {
  if (typeof path !== 'string' || path.slice(-3).toLowerCase() !== '.md' || path.startsWith('/') || path.includes('\\')) return false;
  const parts = path.split('/');
  const name = parts.pop().slice(0, -3);
  if (!validSegment(name) || !(name.length <= 84 || encoder.encodeInto(name, stemBytes).read === name.length)) return false;
  return parts.every(validSegment);
}

function normalizeTargetFolder(raw) {
  if (typeof raw !== 'string') return FOLDER;
  const trimmed = raw.trim().replace(/^\/+|\/+$/g, '');
  if (!trimmed) return FOLDER;
  const parts = trimmed.split('/');
  if (!parts.every(validSegment)) return FOLDER;
  return parts.join('/');
}

function storagePath(title, children, vault, dir = FOLDER) {
  const clean = title.normalize('NFC').replace(new RegExp(INVALID,'gu'),'-').replace(/^[.\s]+|[.\s]+$/g,'');
  const fold = path => path.normalize('NFC').toLowerCase();
  let occupied;
  for (let i=1; ; i++) {
    const suffix = i===1 ? '' : ' ('+i+')';
    // Leave room for a reserved-name prefix. encodeInto stops at a complete code point.
    const {read} = encoder.encodeInto(clean,stemBytes.subarray(0,251-suffix.length));
    const stem = clean.slice(0,read).replace(/[.\s]+$/,'') || 'Record';
    const path = (dir ? dir+'/' : '')+(reserved(stem)?'_':'')+stem+suffix+'.md';
    if (vault.getAbstractFileByPath(path)) continue;
    const key = fold(path);
    if (occupied ? !occupied.has(key) : !children.some(f=>fold(f.path)===key)) return path;
    occupied ??= new Set(children.map(f=>fold(f.path)));
  }
}

function isTimestamp(value) {
  return typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
    isDate(value.slice(0,10)) && Number.isFinite(Date.parse(value));
}

function toIso(value, fallback) {
  if (typeof value === 'string' && isTimestamp(value)) return value;
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    try { return new Date(value).toISOString(); } catch {}
  }
  return fallback;
}

function cachedRow(file, fm) {
  try {
    const type = typeof fm.type === 'string' ? fm.type : '';
    const fallbackTitle = (typeof file.basename === 'string' && file.basename)
      ? file.basename
      : file.path.slice(file.path.lastIndexOf('/') + 1).replace(/\.md$/i, '');
    const title = (typeof fm.title === 'string' && fm.title)
      ? fm.title
      : (typeof fm.title === 'number' || typeof fm.title === 'boolean' ? String(fm.title) : fallbackTitle);
    const nowIso = new Date(file.stat?.mtime || file.stat?.ctime || Date.now()).toISOString();
    const created = toIso(fm.created, toIso(file.stat?.ctime, nowIso));
    const updated = toIso(fm.updated, toIso(file.stat?.mtime, created));
    const starred = typeof fm.starred === 'boolean' ? fm.starred : false;
    const source = typeof fm.source === 'string' ? fm.source : '';
    const review = (typeof fm.review === 'string' && isDate(fm.review)) ? fm.review : '';
    const tags = Array.isArray(fm.tags)
      ? fm.tags.map(t => cleanTag(t)).filter(Boolean)
      : (typeof fm.tags === 'string' ? fm.tags.split(/[,\s]+/).map(cleanTag).filter(Boolean) : []);
    const fields = Object.create(null);
    if (fm.fields && typeof fm.fields === 'object' && !Array.isArray(fm.fields)) {
      for (const k of Object.keys(fm.fields)) {
        if (!/^[\x20-\x7e]+$/.test(k)) continue;
        const v = fm.fields[k];
        if (typeof v === 'string') fields[k] = v;
        else if (typeof v === 'number' || typeof v === 'boolean') fields[k] = String(v);
        else if (v == null) fields[k] = '';
      }
    }
    const row = validate({ type, title, body: '', fields, created, updated, starred, source, review, tags });
    const extraLines = [];
    for (const k of Object.keys(fm)) {
      if (properties.has(k) || k === 'fields' || k === 'position') continue;
      const v = fm[k];
      if (Array.isArray(v)) {
        extraLines.push(`${k}:`);
        for (const item of v) extraLines.push(`  - ${formatYamlScalar(item == null ? '' : String(item))}`);
      } else if (v && typeof v === 'object') {
        extraLines.push(`${k}:`);
        extraLines.push(`  # nested`);
      } else {
        extraLines.push(`${k}: ${formatYamlScalar(v == null ? '' : String(v))}`);
      }
    }
    if (extraLines.length) row[extraHeader] = extraLines;
    row.path = file.path;
    row._partial = true;
    row[recordFile] = file;
    return row;
  } catch (error) {
    if (error instanceof TypeError) return null;
    throw error;
  }
}

function validate({ type, title, body, fields, created, updated, starred, source, review, tags }) {
  if (typeof type !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(type)) throw new TypeError('Invalid record type: expected a lowercase slug');
  if (!title || typeof title !== 'string') throw new TypeError('Invalid record title: expected a nonempty string');
  if (typeof body !== 'string' || typeof source !== 'string' || typeof starred !== 'boolean' ||
      !isTimestamp(created) || (updated!==created && !isTimestamp(updated)) || (review !== '' && !isDate(review)) ||
      !Array.isArray(tags) || !fields || ![Object.prototype,null].includes(Object.getPrototypeOf(fields)))
    throw new TypeError('Invalid record metadata or body');

  // Own the snapshot before a create can wait behind another writer.
  tags = [...tags];
  fields = {...fields};
  if (tags.some(tag=>typeof tag!=='string')) throw new TypeError('Invalid record metadata or body');
  for (const key of Object.keys(fields))
    if (!/^[\x20-\x7e]+$/.test(key) || typeof fields[key] !== 'string') throw new TypeError('Invalid record fields: expected printable ASCII keys and string values');
  return {type,title,body,fields,created,updated,starred,source,review,tags};
}

// Version 1 allows only JSON literals and a two-space fields mapping.
function literal(value) {
  return JSON.stringify(value).replace(/[\x7f-\x9f\u2028\u2029\ufeff\ufffe\uffff]/g,
    char => '\\u'+char.charCodeAt(0).toString(16).padStart(4,'0'));
}

function serialize(row) {
  let text = '---\nrecord-studio: 1\n';
  for (const key of METADATA) text += key+': '+literal(row[key])+'\n';
  const extras = row[extraHeader];
  if (Array.isArray(extras)) for (const line of extras) text += line+'\n';
  const keys = Object.keys(row.fields);
  text += keys.length ? 'fields:\n' : 'fields: {}\n';
  for (const key of keys) text += '  '+literal(key)+': '+literal(row.fields[key])+'\n';
  return text+'---\n'+row.body;
}

function unquoteYamlScalar(raw) {
  const s = String(raw ?? '').trim();
  if (s === '' || s === 'null' || s === '~') return '';
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
    try { return String(JSON.parse(s)); } catch { return s.slice(1, -1); }
  }
  if (s.startsWith("'") && s.endsWith("'") && s.length >= 2) {
    return s.slice(1, -1).replace(/''/g, "'");
  }
  return s;
}

function formatYamlScalar(val) {
  const s = String(val ?? '');
  if (s === '') return '';
  const safePlain = s.trim() === s
    && !/[\r\n\t\x00-\x1f\x7f]/.test(s)
    && !/:(?:\s|$)/.test(s)
    && !/\s#/.test(s)
    && !/^[-?:,\[\]{}#&*!|>'"%@`]/.test(s)
    && !/^(?:true|false|null|~|yes|no|on|off)$/i.test(s)
    && !/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(s);
  return safePlain ? s : literal(s);
}

function parseInlineYamlArray(raw) {
  const inner = raw.trim().slice(1, -1).trim();
  if (!inner) return [];
  const items = [];
  let cur = '', quote = null;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (quote) {
      cur += ch;
      if (quote === '"' && ch === '\\' && i + 1 < inner.length) {
        cur += inner[++i];
      } else if (ch === quote) {
        quote = null;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
    } else if (ch === ',') {
      const val = unquoteYamlScalar(cur);
      if (val !== '') items.push(val);
      cur = '';
    } else {
      cur += ch;
    }
  }
  const last = unquoteYamlScalar(cur);
  if (last !== '') items.push(last);
  return items;
}

function parseExtraProps(lines) {
  if (!Array.isArray(lines) || !lines.length) return [];
  const entries = [];
  let i = 0;
  while (i < lines.length) {
    const line = String(lines[i] ?? '');
    if (!line.trim() || /^\s*#/.test(line)) {
      entries.push({ kind: 'raw', key: '', rawLines: [line] });
      i++;
      continue;
    }
    const pair = /^([^:\s][^:\r\n]*):(.*)$/.exec(line);
    if (!pair) {
      entries.push({ kind: 'raw', key: '', rawLines: [line] });
      i++;
      continue;
    }
    const key = pair[1];
    const rest = pair[2];
    const rawLines = [line];
    const cont = [];
    i++;
    while (i < lines.length && /^[ \t]/.test(String(lines[i] ?? ''))) {
      const cLine = String(lines[i]);
      rawLines.push(cLine);
      cont.push(cLine);
      i++;
    }
    if (cont.length) {
      const nonBlank = cont.filter(l => l.trim() !== '');
      const allListItems = rest.trim() === '' && nonBlank.length > 0 && nonBlank.every(l => /^\s*-\s+(.*)$/.test(l));
      if (allListItems) {
        const items = nonBlank.map(l => unquoteYamlScalar(l.replace(/^\s*-\s+/, '')));
        entries.push({ kind: 'list', key, items, value: items.join(', '), rawLines });
      } else {
        entries.push({ kind: 'raw', key, rawLines });
      }
      continue;
    }
    const trimmedRest = rest.trim();
    if (trimmedRest.startsWith('[') && trimmedRest.endsWith(']')) {
      const items = parseInlineYamlArray(trimmedRest);
      entries.push({ kind: 'list', key, items, value: items.join(', '), rawLines });
    } else if (trimmedRest === '|' || trimmedRest === '>' || trimmedRest === '|-' || trimmedRest === '>-') {
      entries.push({ kind: 'raw', key, rawLines });
    } else {
      entries.push({ kind: 'scalar', key, value: unquoteYamlScalar(rest), rawLines });
    }
  }
  return entries;
}

function serializeExtraProps(entries) {
  if (!Array.isArray(entries) || !entries.length) return [];
  const out = [];
  for (const entry of entries) {
    if (!entry) continue;
    if (!entry.dirty && Array.isArray(entry.rawLines)) {
      out.push(...entry.rawLines);
      continue;
    }
    if (entry.kind === 'raw') {
      if (Array.isArray(entry.rawLines)) out.push(...entry.rawLines);
      continue;
    }
    if (entry.kind === 'list') {
      const items = Array.isArray(entry.items)
        ? entry.items.map(x => String(x ?? '').trim()).filter(Boolean)
        : [];
      if (!items.length) {
        out.push(`${entry.key}: []`);
      } else {
        out.push(`${entry.key}:`);
        for (const item of items) out.push(`  - ${formatYamlScalar(item)}`);
      }
    } else {
      const v = formatYamlScalar(entry.value ?? '');
      out.push(v === '' ? `${entry.key}:` : `${entry.key}: ${v}`);
    }
  }
  return out;
}

function isValidExtraPropKey(key) {
  if (typeof key !== 'string') return false;
  if (!key || key.trim() !== key) return false;
  if (/[:\r\n]/.test(key)) return false;
  if (/^[-#]/.test(key)) return false;
  if (properties.has(key) || key === 'fields') return false;
  return true;
}

const OPEN = /^\ufeff?---\r?\n/;
const HEADER = /^\ufeff?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
const HAS_MARK = /^record-studio:/m;
const properties = new Set(['record-studio',...METADATA]);

function parseScalar(raw, allowPlain) {
  const trimmed = raw.trim();
  if (trimmed === '') return allowPlain ? '' : undefined;
  try { return JSON.parse(trimmed); }
  catch (error) {
    if (allowPlain && !/^["'\[{]/.test(trimmed)) return trimmed;
    throw error;
  }
}

function cleanTag(raw) {
  const text = String(raw || '').trim().replace(/^["'](.*)["']$/, '$1').trim().replace(/^#+/, '');
  return text;
}

function extractLegacyHeader(raw) {
  const header = HEADER.exec(raw);
  if (!header) return { extraLines: [], legacyTags: [], body: raw.replace(/^\ufeff/, '') };
  const extraLines = [];
  const legacyTags = [];
  let inTags = false;
  for (const line of header[1].split(/\r?\n/)) {
    if (inTags) {
      if (/^\s*-\s+/.test(line)) {
        const t = cleanTag(line.replace(/^\s*-\s+/, ''));
        if (t) legacyTags.push(t);
        continue;
      }
      if (!line.trim()) continue;
      inTags = false;
    }
    const tagLine = /^tags:\s*(.*)$/.exec(line);
    if (tagLine) {
      const rest = tagLine[1].trim();
      if (!rest) { inTags = true; continue; }
      if (rest.startsWith('[') && rest.endsWith(']')) {
        for (const item of rest.slice(1, -1).split(',')) {
          const t = cleanTag(item);
          if (t) legacyTags.push(t);
        }
      } else {
        for (const item of rest.split(/[,\s]+/)) {
          const t = cleanTag(item);
          if (t) legacyTags.push(t);
        }
      }
      continue;
    }
    if (/^(?:record-studio|type|title|created|updated|starred|source|review|fields):/.test(line)) continue;
    extraLines.push(line);
  }
  return { extraLines, legacyTags, body: raw.slice(header[0].length) };
}

function parse(raw,path) {
  const header=HEADER.exec(raw);
  if (!header || !HAS_MARK.test(header[1])) return null;
  const data=Object.create(null);
  const extraLines=[];
  let mode='top';
  try {
    for (const line of header[1].split(/\r?\n/)) {
      if (!line) continue;
      if (mode==='fields' && line.startsWith('  ')) {
        const pair=/^  ("(?:[^"\\]|\\.)*"|[A-Za-z0-9_$-][^:\r\n]*):(.*)$/.exec(line);
        if (!pair) return null;
        const key=pair[1].startsWith('"') ? JSON.parse(pair[1]) : pair[1].trim();
        if (Object.hasOwn(data.fields,key)) return null;
        data.fields[key]=parseScalar(pair[2], true);
        continue;
      }
      if (mode==='tags' && /^\s*-\s+/.test(line)) {
        const t=cleanTag(line.replace(/^\s*-\s+/,''));
        if (t) data.tags.push(t);
        continue;
      }
      if (mode==='extra' && /^[ \t]/.test(line)) {
        extraLines.push(line);
        continue;
      }
      mode='top';
      if (line==='fields:' || line==='fields: {}') {
        if (data.fields) return null;
        data.fields=Object.create(null);
        mode=line==='fields:' ? 'fields' : 'top';
        continue;
      }
      const pair=/^([^:\s][^:\r\n]*):(.*)$/.exec(line);
      if (!pair) {
        if (/^\s*#/.test(line)) { extraLines.push(line); continue; }
        return null;
      }
      const key=pair[1], rest=pair[2];
      if (!properties.has(key)) {
        extraLines.push(line);
        mode='extra';
        continue;
      }
      if (Object.hasOwn(data,key)) return null;
      if (key==='tags' && !rest.trim()) {
        data.tags=[];
        mode='tags';
        continue;
      }
      const allowPlain=key!=='record-studio' && key!=='starred' && key!=='tags';
      data[key]=parseScalar(rest, allowPlain);
    }
    if (data['record-studio']!==1 || !data.fields) return null;
    data.body=raw.slice(header[0].length);
    const result={...validate(data),path,raw};
    if (extraLines.length) result[extraHeader]=extraLines;
    return result;
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof TypeError) return null;
    throw error;
  }
}

function collectMarkdown(node, out = []) {
  if (!node) return out;
  if (Array.isArray(node.children)) {
    for (const child of node.children) collectMarkdown(child, out);
  } else if (validPath(node.path)) {
    out.push(node);
  }
  return out;
}

function markdownFile(vault,path) {
  const file = vault.getAbstractFileByPath(path);
  return file?.path===path && !Array.isArray(file.children) ? file : null;
}

async function ensureFolder(vault, targetFolder) {
  const parts = targetFolder.split('/');
  let current = '';
  let folder = null;
  for (const part of parts) {
    current = current ? current + '/' + part : part;
    folder = vault.getAbstractFileByPath(current);
    if (!folder) {
      try { await vault.createFolder(current); }
      catch (error) { if (!vault.getAbstractFileByPath(current)) throw error; }
      folder = vault.getAbstractFileByPath(current);
    }
    if (!Array.isArray(folder?.children)) throw new Error('Record storage path is not a folder');
  }
  return folder;
}

async function create(vault,data,check,targetFolder=FOLDER) {
  const folder = await ensureFolder(vault, targetFolder);
  data.path = storagePath(data.title,folder.children,vault,targetFolder);
  data.raw = serialize(data);
  check();
  return vault.create(data.path,data.raw);
}

class RecordStore {
  #versions = new WeakMap();
  #warm = new Map();
  constructor(vault, metadataCache = null) {
    this.vault = vault;
    this.metadataCache = metadataCache;
    this.warnings = new Set();
  }

  // Cache only validated primitives, never trust a mutable editor's created date.
  #bind(file,row) {
    this.#versions.set(file,{raw:row.raw,created:row.created,[extraHeader]:row[extraHeader]});
    if (file?.stat?.mtime > 0 && typeof file.stat.size === 'number') {
      this.#warm.set(file,{mtime:file.stat.mtime,size:file.stat.size,updatedMs:Date.parse(row.updated),row});
    }
    row[recordFile] = file;
    return row;
  }

  listCached() {
    const rawFiles = typeof this.vault.getMarkdownFiles === 'function'
      ? this.vault.getMarkdownFiles()
      : collectMarkdown(this.vault.getAbstractFileByPath(FOLDER));
    const getCache = typeof this.metadataCache?.getFileCache === 'function'
      ? this.metadataCache.getFileCache.bind(this.metadataCache)
      : null;
    if (!getCache) return [];
    const rows = [];
    const times = new Map();
    for (let i = 0; i < rawFiles.length; i++) {
      const f = rawFiles[i];
      if (!f || !validPath(f.path)) continue;
      const w = this.#warm.get(f);
      if (w && !w.row._partial && typeof w.row.raw === 'string' &&
          f.stat?.mtime > 0 && typeof f.stat.size === 'number' &&
          w.mtime === f.stat.mtime && w.size === f.stat.size &&
          this.#versions.get(f)?.raw === w.row.raw &&
          this.vault.getAbstractFileByPath(f.path) === f) {
        rows.push(w.row);
        times.set(w.row, w.updatedMs);
        continue;
      }
      const cache = getCache(f);
      const fm = cache?.frontmatter;
      if (!fm || fm['record-studio'] !== 1) continue;
      const row = cachedRow(f, fm);
      if (!row) continue;
      rows.push(row);
      times.set(row, Date.parse(row.updated) || 0);
    }
    return rows.sort((a,b)=>times.get(b)-times.get(a)||a.path.localeCompare(b.path));
  }

  async list() {
    this.warnings.clear();
    const rawFiles = typeof this.vault.getMarkdownFiles === 'function'
      ? this.vault.getMarkdownFiles()
      : collectMarkdown(this.vault.getAbstractFileByPath(FOLDER));
    const getCache = typeof this.metadataCache?.getFileCache === 'function' ? this.metadataCache.getFileCache.bind(this.metadataCache) : null;
    const warmRows = [];
    const coldFiles = [];
    const times = new Map();
    for (let i = 0; i < rawFiles.length; i++) {
      const f = rawFiles[i];
      if (getCache) {
        const cache = getCache(f);
        if (cache != null && (!cache.frontmatter || !Object.hasOwn(cache.frontmatter, 'record-studio'))) continue;
      }
      const w = this.#warm.get(f);
      if (w && !w.row._partial && typeof w.row.raw === 'string' &&
          f?.stat?.mtime > 0 && typeof f.stat.size === 'number' &&
          w.mtime === f.stat.mtime && w.size === f.stat.size &&
          this.#versions.get(f)?.raw === w.row.raw &&
          this.vault.getAbstractFileByPath(f.path) === f) {
        warmRows.push(w.row);
        times.set(w.row, w.updatedMs);
        continue;
      }
      if (validPath(f.path)) coldFiles.push(f);
    }
    if (coldFiles.length) {
      const loaded = await this.batch(coldFiles, true);
      for (const row of loaded) {
        if (row) {
          warmRows.push(row);
          times.set(row, Date.parse(row.updated));
        }
      }
    }
    return warmRows.sort((a,b)=>times.get(b)-times.get(a)||a.path.localeCompare(b.path));
  }

  async batch(files,cached=false,prior) {
    const rows = new Array(files.length);
    const work = files.entries();
    await Promise.all(Array.from({length:Math.min(48,files.length)},async()=>{
      for (const [i,file] of work) rows[i]=await this.read(file,cached,prior?.get(file));
    }));
    return rows;
  }

  async read(file,cached=false,prior) {
    const path = typeof file==='string' ? file : file?.path;
    if (!validPath(path)) return null;
    const vault=this.vault, target=markdownFile(vault,path);
    if (!target || (file!==path && target!==file)) {
      this.warnings.delete(path);
      if (file && typeof file === 'object') this.#warm.delete(file);
      if (target) this.#warm.delete(target);
      return null;
    }
    if (cached && target.stat?.mtime > 0 && typeof target.stat.size === 'number') {
      const w = this.#warm.get(target);
      if (w && !w.row._partial && typeof w.row.raw === 'string' &&
          w.mtime === target.stat.mtime && w.size === target.stat.size &&
          this.#versions.get(target)?.raw === w.row.raw) {
        this.warnings.delete(path);
        return w.row;
      }
    }
    let raw;
    try {
      raw=await (cached && vault.cachedRead ? vault.cachedRead(target) : vault.read(target));
    } catch (error) {
      if (markdownFile(vault,path)!==target) {
        this.#warm.delete(target);
        return null;
      }
      throw error;
    }
    if (markdownFile(vault,path)!==target) {
      this.#warm.delete(target);
      return null;
    }
    // Reuse a published row only after comparing live identity and bytes.
    const row=prior?.[recordFile]===target && prior.raw===raw ? prior : parse(raw,path);
    if (!row && OPEN.test(raw) && /^record-studio:/m.test(raw.split(/\r?\n---(?:\r?\n|$)/,1)[0])) this.warnings.add(path);
    else this.warnings.delete(path);
    if (!row) {
      this.#versions.delete(target);
      this.#warm.delete(target);
    }
    return row && row!==prior ? this.#bind(target,row) : row;
  }

  async save(record,check=()=>{}) {
    if (record?._partial) throw new TypeError('Updating a record requires its storage path and raw snapshot');
    const {path,raw} = record;
    const vault=this.vault, now=new Date().toISOString();
    if (path===undefined && raw===undefined) {
      const {created=now, folder: rawFolder} = record;
      const targetFolder = normalizeTargetFolder(rawFolder);
      const data=validate({...DEFAULTS,...record,created,updated:now});
      const file=await enqueue(vault,()=>create(vault,data,check,targetFolder));
      return this.#bind(file,data);
    }

    if (!validPath(path) || typeof raw!=='string') throw new TypeError('Updating a record requires its storage path and raw snapshot');
    const data=validate({...record,created:now,updated:now});
    const file=markdownFile(vault,path);
    if (!file) throw new Error('Record no longer exists at its storage path');
    if (typeof vault.process!=='function') throw new Error('Updating records requires vault.process');
    const conflict=()=>{throw new Error('Record changed; reload before saving');};
    if (recordFile in record && record[recordFile]!==file) conflict();
    await vault.process(file,current=>{
      if (markdownFile(vault,path)!==file || current!==raw) conflict();
      const prior=this.#versions.get(file);
      const existing=prior?.raw===current ? prior : parse(current,path);
      if (!existing) throw new Error('Not a Record Studio note');
      data.created=existing.created;
      if (Object.prototype.hasOwnProperty.call(record, extraHeader)) {
        const nextExtra = Array.isArray(record[extraHeader]) ? [...record[extraHeader]] : [];
        if (nextExtra.length) data[extraHeader] = nextExtra;
      } else if (existing[extraHeader]?.length) {
        data[extraHeader]=[...existing[extraHeader]];
      }
      data.path=path;
      data.raw=serialize(data);
      check();
      return data.raw;
    });
    return this.#bind(file,data);
  }

  async adopt(file,record,check=()=>{}) {
    const vault=this.vault, path=typeof file==='string' ? file : file?.path;
    if (!validPath(path)) throw new TypeError('Invalid note path');
    const target=markdownFile(vault,path);
    if (!target || (file!==path && target!==file)) throw new Error('Note no longer exists');
    if (typeof vault.process!=='function') throw new Error('Updating records requires vault.process');
    const now=new Date().toISOString();
    let data;
    await vault.process(target,current=>{
      if (markdownFile(vault,path)!==target) throw new Error('Record changed; reload before saving');
      const header=HEADER.exec(current);
      if (header && HAS_MARK.test(header[1])) throw new Error('Already a Record Studio note');
      const {extraLines,legacyTags,body}=extractLegacyHeader(current);
      const mergedTags=[...new Set([...legacyTags,...(record.tags||[])])];
      const created=record.created || (target.stat?.ctime ? new Date(target.stat.ctime).toISOString() : now);
      data=validate({...DEFAULTS,...record,body,tags:mergedTags,created,updated:now});
      if (extraLines.length) data[extraHeader]=extraLines;
      data.path=path;
      data.raw=serialize(data);
      check();
      return data.raw;
    });
    return this.#bind(target,data);
  }
}

module.exports = { RecordStore, recordFile, extraHeader, FOLDER, parse, validPath, validate, METADATA, enqueue, whenIdle, parseExtraProps, serializeExtraProps, isValidExtraPropKey };
