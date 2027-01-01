"use strict";
const {localDay}=require("./model");
const {isDate,isTime}=require("./facets");
const {forms}=require("./wellness");
const {clockMinutes,formatMinutes}=require("../src/clock.mjs");
const storageKey="record-studio.reminders.v1";
function parseTimes(text){
  // Preserve legacy space-separated 24-hour input. AM/PM belongs to one comma-delimited time.
  const times=text.split(",").flatMap(part=>/오전|오후|[ap]m/i.test(part)?[part]:part.trim().split(/\s+/))
    .map(value=>clockMinutes(value));
  if(!times.length||times.length>12||times.includes(null)||new Set(times).size!==times.length)
    throw Error("시각을 중복 없이 1~12개 입력하세요. 예: 오전 8:00, 오후 8:00");
  return times.map(formatMinutes).sort();
}
function validRule(r){
  return r&&typeof r.id==="string"&&/^[a-f0-9-]{1,64}$/.test(r.id)&&forms.includes(r.type)&&
    typeof r.name==="string"&&r.name.trim()&&r.name.length<=80&&typeof r.enabled==="boolean"&&
    isDate(r.start)&&(r.end===""||isDate(r.end)&&r.end>=r.start)&&
    Array.isArray(r.weekdays)&&r.weekdays.length<=7&&new Set(r.weekdays).size===r.weekdays.length&&
    r.weekdays.every(d=>Number.isInteger(d)&&d>=0&&d<=6)&&
    Array.isArray(r.times)&&r.times.length>0&&r.times.length<=12&&r.times.every(isTime)&&
    new Set(r.times).size===r.times.length;
}
const invalid=()=>Error("이 기기의 알림 설정을 확인하세요. 원본은 변경하지 않았습니다.");
function validate(s){
  if(s?.version!==1||!Array.isArray(s.rules)||s.rules.length>100||!s.rules.every(validRule)||
     new Set(s.rules.map(r=>r.id)).size!==s.rules.length||typeof s.chime!=="boolean"||
     !s.marks||typeof s.marks!=="object"||Array.isArray(s.marks)||
     Object.entries(s.marks).some(([k,v])=>!(/^[a-f0-9-]+@\d{4}-\d\d-\d\d@\d\d:\d\d$/.test(k)&&Number.isSafeInteger(v)&&v>=0)))
    throw invalid();
  return s;
}
function read(app){
  return validate(app.loadLocalStorage(storageKey)??{version:1,rules:[],marks:{},chime:false});
}
function write(app,before,next){
  validate(next);
  if(JSON.stringify(read(app))!==JSON.stringify(before))throw invalid();
  app.saveLocalStorage(storageKey,next);
  if(JSON.stringify(read(app))!==JSON.stringify(next))throw invalid();
}
function applies(r,date){
  return date>=r.start&&(!r.end||date<=r.end)&&(!r.weekdays.length?date===r.start:
    r.weekdays.includes(new Date(date+"T12:00:00").getDay()));
}
// Identify occurrences by local calendar day and wall time, not elapsed 24-hour intervals.
function agenda(s,now=Date.now()){
  const today=localDay(0,now),yesterday=localDay(-1,now),events=[];
  for(const rule of s.rules){
    if(!rule.enabled)continue;
    for(const date of [yesterday,today]){
      if(!applies(rule,date))continue;
      for(const time of rule.times){
        const key=rule.id+"@"+date+"@"+time,mark=s.marks[key];
        if(date!==today&&(!mark||localDay(0,mark)!==today))continue;
        const at=mark||new Date(date+"T"+time).getTime();
        const status=mark===0?"seen":at<=now?"due":mark?"later":"upcoming";
        events.push({key,rule,date,time,at,status});
      }
    }
  }
  return events.sort((a,b)=>a.at-b.at);
}
function update(s,change,now=Date.now()){
  const next={...s,...change,marks:{}};
  const ids=new Set(next.rules.map(r=>r.id));
  const since=localDay(-2,now);
  for(const [k,v] of Object.entries(change.marks||s.marks)){
    const [id,day]=k.split("@");
    if(ids.has(id)&&day>=since)next.marks[k]=v;
  }
  return validate(next);
}
function mark(s,key,delay=0,now=Date.now()){
  if(!agenda(s,now).some(e=>e.key===key&&e.status==="due")||![0,10].includes(delay))throw invalid();
  return update(s,{marks:{...s.marks,[key]:delay?now+delay*60000:0}},now);
}
module.exports={read,write,parseTimes,agenda,update,mark,validRule,applies};
