const {contextOf,isDate}=require("./facets");
const {localDay}=require("./model");

const {coordinates,searchUrl}=require("./map-providers");

function mapLink(value) {
  if(!value || typeof value!=="string")return "";
  try {
    const url=new URL(value);
    const allowed=["map.kakao.com","kko.to","map.naver.com","naver.me","maps.app.goo.gl","maps.google.com"];
    if(url.protocol!=="https:" || url.username || url.password || url.port) return "";
    if(allowed.includes(url.hostname) || (url.hostname==="www.google.com" && url.pathname.startsWith("/maps/"))) return url.href;
  } catch { /* Not a map link. */ }
  return "";
}

function monthDays(date) {
  if(!isDate(date)) throw Error("날짜를 확인하세요.");
  const first=date.slice(0,7)+"-01";
  const offset=(new Date(first+"T12:00:00").getDay()+6)%7;
  return Array.from({length:42},(_,i)=>localDay(i-offset,first+"T12:00:00"));
}

// One read-only index per immutable library snapshot, shared by month and map.
const indexes=new WeakMap();
function recordIndex(rows,byId) {
  const cached=indexes.get(rows);
  if(cached && cached.byId===byId)return cached.index;
  const dates=new Map(), linked=new Map(), places=[];
  const add=(map,key,entry)=>{
    if(!map.has(key)) map.set(key,[]);
    map.get(key).push(entry);
  };
  for(const row of rows) {
    const {when,time,where}=contextOf(row,byId.get(row.type));
    const geo=row.fields.$geo?coordinates(row.fields.$geo):null;
    if(!geo && !where && !when && !row.review && !row.fields.$eventRef && !row.fields.map)continue;
    const base={row,where,geo};
    if(geo || where || mapLink(row.fields.map)) places.push(base);
    if(row.fields.$eventRef) add(linked,row.fields.$eventRef,base);
    if(when) add(dates,when,{...base,time,kind:Object.hasOwn(row.fields,"$when")?"plan":"record"});
    if(row.review) add(dates,row.review,{...base,kind:"review"});
  }
  const index={dates,linked,places};
  indexes.set(rows,{byId,index});
  return index;
}
// The index retains both roles for filters; the combined view counts a record once.
function dayEntries(entries,filter) {
  if(filter!=="all")return entries.filter(e=>e.kind===filter);
  const dated=new Set(entries.filter(e=>e.kind!=="review").map(e=>e.row));
  return entries.filter(e=>e.kind!=="review" || !dated.has(e.row));
}
module.exports={coordinates,mapLink,searchUrl,monthDays,recordIndex,dayEntries};
