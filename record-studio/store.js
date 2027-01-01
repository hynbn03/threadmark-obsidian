'use strict';

const { isDate } = require("./facets");
const FOLDER = '\uAE30\uB85D\uC2E4';
const DEFAULTS = { body: '', fields: {}, starred: false, source: '', review: '', tags: [] };
const METADATA = Object.freeze(['type', 'title', 'created', 'updated', 'starred', 'source', 'review', 'tags']);
const recordFile = Symbol("record file");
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

function validPath(path) {
  if (typeof path !== 'string' || !path.startsWith(FOLDER+'/') || path.slice(-3).toLowerCase() !== '.md') return false;
  const name = path.slice(FOLDER.length+1,-3);
  return !!name && !/^[.\s]|[.\s]$/.test(name) && !INVALID.test(name) && !reserved(name) &&
    (name.length<=84 || encoder.encodeInto(name,stemBytes).read===name.length);
}

function storagePath(title, children, vault) {
  const clean = title.normalize('NFC').replace(new RegExp(INVALID,'gu'),'-').replace(/^[.\s]+|[.\s]+$/g,'');
  const fold = path => path.normalize('NFC').toLowerCase();
  let occupied;
  for (let i=1; ; i++) {
    const suffix = i===1 ? '' : ' ('+i+')';
    // Leave room for a reserved-name prefix. encodeInto stops at a complete code point.
    const {read} = encoder.encodeInto(clean,stemBytes.subarray(0,251-suffix.length));
    const stem = clean.slice(0,read).replace(/[.\s]+$/,'') || 'Record';
    const path = FOLDER+'/'+(reserved(stem)?'_':'')+stem+suffix+'.md';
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
  const keys = Object.keys(row.fields);
  text += keys.length ? 'fields:\n' : 'fields: {}\n';
  for (const key of keys) text += '  '+literal(key)+': '+literal(row.fields[key])+'\n';
  return text+'---\n'+row.body;
}

const OPEN = /^\ufeff?---\r?\n/;
const HEADER = /^\ufeff?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
const properties = new Set(['record-studio',...METADATA]);

function parse(raw,path) {
  const header=HEADER.exec(raw);
  if (!header) return null;
  const data=Object.create(null);
  let nested=false;
  try {
    for (const line of header[1].split(/\r?\n/)) {
      if (!line) continue;
      if (line==='fields:' || line==='fields: {}') {
        if (data.fields) return null;
        data.fields=Object.create(null);
        nested=line==='fields:';
        continue;
      }
      nested=nested && line.startsWith('  ');
      const pair=nested ? /^  ("(?:[^"\\]|\\.)*"): (.*)$/.exec(line) : /^([a-z-]+): (.+)$/.exec(line);
      if (!pair || (!nested && !properties.has(pair[1]))) return null;
      const target=nested ? data.fields : data;
      const key=nested ? JSON.parse(pair[1]) : pair[1];
      if (Object.hasOwn(target,key)) return null;
      target[key]=JSON.parse(pair[2]);
    }
    if (data['record-studio']!==1 || !data.fields) return null;
    data.body=raw.slice(header[0].length);
    return {...validate(data),path,raw};
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof TypeError) return null;
    throw error;
  }
}

function markdownFile(vault,path) {
  const file = vault.getAbstractFileByPath(path);
  return file?.path===path && !Array.isArray(file.children) ? file : null;
}

async function create(vault,data,check) {
  let folder = vault.getAbstractFileByPath(FOLDER);
  if (!folder) {
    try { await vault.createFolder(FOLDER); }
    catch (error) { if (!vault.getAbstractFileByPath(FOLDER)) throw error; }
    folder = vault.getAbstractFileByPath(FOLDER);
  }
  if (!Array.isArray(folder?.children)) throw new Error('Record storage path is not a folder');
  data.path = storagePath(data.title,folder.children,vault);
  data.raw = serialize(data);
  check();
  return vault.create(data.path,data.raw);
}

class RecordStore {
  #versions = new WeakMap();
  constructor(vault) {
    this.vault = vault;
    this.warnings = new Set();
  }

  // Cache only validated primitives, never trust a mutable editor's created date.
  #bind(file,row) {
    this.#versions.set(file,{raw:row.raw,created:row.created});
    row[recordFile] = file;
    return row;
  }

  async list() {
    this.warnings.clear();
    const files = this.vault.getAbstractFileByPath(FOLDER)?.children || [];
    const rows = await this.batch([...files],true);
    const times=new Map();
    for(const row of rows)if(row)times.set(row,Date.parse(row.updated));
    return [...times.keys()].sort((a,b)=>times.get(b)-times.get(a)||a.path.localeCompare(b.path));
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
      return null;
    }
    let raw;
    try {
      raw=await (cached && vault.cachedRead ? vault.cachedRead(target) : vault.read(target));
    } catch (error) {
      if (markdownFile(vault,path)!==target) return null;
      throw error;
    }
    if (markdownFile(vault,path)!==target) return null;
    // Reuse a published row only after comparing live identity and bytes.
    const row=prior?.[recordFile]===target && prior.raw===raw ? prior : parse(raw,path);
    if (!row && OPEN.test(raw) && /^record-studio:/m.test(raw.split(/\r?\n---(?:\r?\n|$)/,1)[0])) this.warnings.add(path);
    else this.warnings.delete(path);
    if (!row) this.#versions.delete(target);
    return row && row!==prior ? this.#bind(target,row) : row;
  }

  async save(record,check=()=>{}) {
    const {path,raw} = record;
    const vault=this.vault, now=new Date().toISOString();
    if (path===undefined && raw===undefined) {
      const {created=now} = record;
      const data=validate({...DEFAULTS,...record,created,updated:now});
      const file=await enqueue(vault,()=>create(vault,data,check));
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
      data.path=path;
      data.raw=serialize(data);
      check();
      return data.raw;
    });
    return this.#bind(file,data);
  }
}

module.exports = { RecordStore, recordFile, parse, validPath, validate, METADATA, enqueue, whenIdle };
