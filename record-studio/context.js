const axes = [
  ["where","map-pin","장소"],["when","calendar-days","일정"],
  ["topic","tags","주제"],["created","history","기록일"]
];

function extras(fields) {
  if (!fields.$extra) return [];
  try {
    const rows=JSON.parse(fields.$extra);
    if (Array.isArray(rows) && rows.every(r=>Array.isArray(r) && r.length===2 && r.every(v=>typeof v==="string"))) return rows;
  } catch { /* Preserve unknown data in the source. */ }
  return null;
}
function attributesMessage(items) {
  const names=new Set();
  for (const [name,value] of items) {
    const key=name.trim().normalize().toLowerCase();
    if (!key && !value) continue;
    if (!key) return "값을 입력한 항목에 이름을 지정하세요.";
    if (names.has(key)) return "같은 이름의 추가 항목이 있습니다.";
    names.add(key);
  }
  return "";
}
function common(fields) {
  return Object.fromEntries(["$when","$time","$where","$geo","$eventRef","$eventDay","$extra","$task","$origin","$activity"].filter(k=>Object.hasOwn(fields,k)).map(k=>[k,fields[k]]));
}
function inherit(row,filter) {
  if (filter.where) row.fields.$where=filter.where;
  if (/^\d{4}\/\d{2}\/\d{2}$/.test(filter.when)) row.fields.$when=filter.when.replaceAll("/","-");
  if (filter.topic && !row.tags.includes(filter.topic)) row.tags.push(filter.topic);
  return row;
}
function visibleFields(fields) {
  const keys={$when:"일정",$time:"시간",$where:"장소"};
  return Object.entries(fields).flatMap(([key,value])=>{
    if(["$task","$origin","$eventRef","$eventDay","$geo","$activity"].includes(key))return [];
    if(key==="$extra")return extras(fields)||[];
    if(key==="$steps"){
      const sheet=require("./sheets").describe(value,fields);
      return sheet?[sheet]:[];
    }
    return [[keys[key]||key,value]];
  });
}
module.exports={ axes, extras, attributesMessage, common, inherit, visibleFields };
