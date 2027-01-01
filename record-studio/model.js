const {visibleFields} = require("./context");
const pad = value => String(value).padStart(2, "0");
function localDay(offset = 0, date = new Date()) {
  const d = new Date(date);
  d.setDate(d.getDate() + offset);
  return [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join("-");
}
function tags(input) {
  return [...new Set(input.split(/[,\s]+/u).map(x => x.replace(/^#+/, "")).filter(Boolean))];
}

function capture(text, type = "memo", source = "") {
  const body = text.trim();
  const title = body.split(/\r?\n/).find(Boolean)?.replace(/^#+\s+/, "").trim().slice(0, 76) || "";
  return {
    type, title, body: title === body ? "" : body, source, fields: {}, starred: false, review: "",
    tags: tags((body.match(/(?:^|\s)#[\p{L}\p{N}_/-]+/gu) || []).join(" "))
  };
}
const clean = value => String(value || "").normalize("NFC").toLocaleLowerCase();
// Match initials against the original syllables without copying every note body.
const leads="ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ";
function matcher(word) {
  if(!/^[ㄱ-ㅎ]+$/.test(word))return text=>text.includes(word);
  if(word.length>128)return text=>text.replace(/[가-힣]/g,c=>leads[Math.floor((c.charCodeAt(0)-44032)/588)]).includes(word);
  const pattern=new RegExp([...word].map(c=>{
    const i=leads.indexOf(c),first=44032+i*588;
    return i<0?c:"["+c+String.fromCharCode(first)+"-"+String.fromCharCode(first+587)+"]";
  }).join(""));
  return text=>pattern.test(text);
}
const paths=new WeakMap();
function pathMatcher(query) {
  const words=clean(query).trim().split(/\s+/).map(matcher);
  return file=>{
    let doc=paths.get(file);
    if(doc?.path!==file.path) {
      doc={path:file.path,text:clean(file.path)};
      paths.set(file,doc);
    }
    return words.every(match=>match(doc.text));
  };
}
function matches(value, query) {
  return matcher(clean(query))(clean(value));
}
// Compile Hangul initials once per search, not once per candidate.
function textMatcher(query) {
  const match=matcher(clean(query));
  return value=>match(clean(value));
}
function due(row, day = localDay()) {
  return Boolean(row.review && row.review <= day);
}
const collator = new Intl.Collator("ko",{numeric:true});
const hiddenByType = new WeakMap();
const documents = new WeakMap();
const searchCache = new WeakMap();
const collectionsCache = new WeakMap();

function hiddenKeys(type) {
  if (!type || typeof type !== "object") return null;
  let hidden = hiddenByType.get(type);
  if (!hidden) {
    hidden = new Set(type.fields?.filter(f=>f.hidden).map(f=>f.key));
    hiddenByType.set(type, hidden);
  }
  return hidden;
}

function createdDayOf(row) {
  const doc = documents.get(row);
  if (doc?.createdDay !== undefined) return doc.createdDay;
  const day = localDay(0, row.created);
  if (doc) doc.createdDay = day;
  else documents.set(row, { createdDay: day });
  return day;
}

function matchesRow(row,terms,type) {
  let doc=documents.get(row);
  if(!doc || doc.type!==type || doc.text===undefined) {
    const hidden=hiddenKeys(type);
    const text=clean([row.title,row.body,row.source,type?.name,
      ...Object.keys(row.fields).filter(k=>k!=="$task" && k!=="$origin" && (!hidden || !hidden.has(k))).map(k=>row.fields[k]),...row.tags].join("\n"));
    doc={type,text,tags:row.tags.map(clean),createdDay:doc?.createdDay ?? localDay(0,row.created)};
    documents.set(row,doc);
  }
  return terms.every(match=>match(doc));
}
// Stored rows are immutable snapshots. Replacing one invalidates only its own document.
function search(rows, {scope,type,query,sort,collection,property,value,source,audit},byId,today=localDay()) {
  const cacheKey = [scope, type, query, sort, collection, property, value, source, audit, today, byId.size, type ? byId.get(type)?.fields?.length : ''].join('\x00');
  let cache = searchCache.get(rows);
  if (cache?.has(cacheKey)) return cache.get(cacheKey).slice();
  const terms=query.trim().split(/\s+/).filter(Boolean).map(w=>{
    if(w.startsWith("#")){
      const tag=clean(w.slice(1));
      return doc=>doc.tags.includes(tag);
    }
    const match=matcher(clean(w));
    return doc=>match(doc.text);
  });
  const result=rows.filter(row=>{
    if(type && type!==row.type || source && (row.source!==source || row.sourceIssue) || audit && !row.sourceIssue) return false;
    if(collection && !row.tags.some(t=>t===collection || t.startsWith(collection+"/"))) return false;
    if(property && value && (row.fields[property]!==value || hiddenKeys(byId.get(row.type))?.has(property))) return false;
    if(scope==="star" && !row.starred || scope==="review" && !due(row,today) ||
        scope==="today" && createdDayOf(row)!==today) return false;
    return !terms.length || matchesRow(row,terms,byId.get(row.type));
  });
  result.sort((a,b)=>sort==="title"?collator.compare(a.title,b.title):
    sort==="review"?(a.review||"z").localeCompare(b.review||"z"):
    a[sort]===b[sort]?0:a[sort]<b[sort]?1:-1);
  if (!cache) {
    cache = new Map();
    searchCache.set(rows, cache);
  }
  if (cache.size >= 24) cache.delete(cache.keys().next().value);
  cache.set(cacheKey, result);
  return result.slice();
}
function presetFields(template, today = localDay()) {
  return Object.fromEntries(template.fields.filter(f => !f.hidden && f.default).map(f =>
    [f.key, f.type === "date" && f.default === "today" ? today : f.default]));
}

// A collection is a tag path, not a physical folder. One record can live in several.
function collections(rows) {
  const cached = collectionsCache.get(rows);
  if (cached) return cached.slice();
  const counts = new Map();
  for (const row of rows) {
    const unique = new Set();
    for (const tag of row.tags) {
      const parts = tag.split("/").filter(Boolean);
      while (parts.length) {
        unique.add(parts.join("/"));
        parts.pop();
      }
    }
    for (const name of unique) counts.set(name, (counts.get(name)||0)+1);
  }
  const result = [...counts].sort(([a],[b])=>a.localeCompare(b,"ko"));
  collectionsCache.set(rows, result);
  return result.slice();
}
// Interleave groups without a fixed list of domains or a global template rank.
function catalogOrder(types,pins) {
  const counts = new Map(), priority = new Map(pins.map((id,i)=>[id,i-pins.length]));
  return types.map(type=>{
    const round=counts.get(type.group) || 0;
    if (!priority.has(type.id)) counts.set(type.group,round+1);
    return {type,rank:priority.get(type.id) ?? round};
  }).sort((a,b)=>a.rank-b.rank).map(item=>item.type);
}
function initialFilter() {
  return {query:"", scope:"all", audit:false, sort:"updated", type:"", collection:"", property:"", value:"", source:"",
    where:"",when:"",created:"",topic:"",chronological:false};
}
function digest(rows, kind) {
  return rows.map(row => {
    const type = kind(row.type);
    const labels = new Map(type.fields.map(f=>[f.key,f.label]));
    const blocks = ["## "+row.title, row.body];
    const visible={...row.fields};
    for(const f of type.fields) if(f.hidden) delete visible[f.key];
    for (const [key,value] of visibleFields(visible)) {
      if (value) blocks.push("**"+(labels.get(key) || key)+"**\n\n"+value);
    }
    blocks.push("[["+row.path.slice(0,-3)+"|기록 열기]]");
    return blocks.filter(Boolean).join("\n\n");
  }).join("\n\n---\n\n");
}
module.exports = { VIEW:"record-studio-library", EXPLORE:"record-studio-explorer", capture, localDay, tags, matches, textMatcher, pathMatcher, due, search, digest, presetFields, collections, initialFilter, catalogOrder };
