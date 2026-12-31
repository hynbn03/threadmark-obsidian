const {transport}=require("./map-providers");
const {isDate,validContext}=require("./facets");

// A duration belongs to a direction and a pair of pins, never to a list slot.
function legKey(a,b) {
  return JSON.stringify([a.file.path,a.geo,b.file?.path??null,b.geo]);
}
const within=(value,max)=>Number.isInteger(value) && value>=0 && value<=max;
function validLeg(v) {
  return v && Object.hasOwn(transport,v.mode) && within(v.minutes,1440) && v.minutes>0 &&
    within(v.buffer??0,1440) && within(v.stay??0,1440) && (v.fare==null || within(v.fare,99999999)) &&
    (!v.line || (typeof v.line==="string" && v.line.length<=80 && !/[\r\n]/.test(v.line)));
}

// Calendar arithmetic in one local clock, not elapsed milliseconds across DST.
function stamp(day,minutes) {
  const base=isDate(day)?Date.parse(day+"T00:00:00Z"):0;
  const iso=new Date(base+minutes*60000).toISOString();
  const offset=Math.floor(minutes/1440);
  const date=day?iso.slice(0,10):"";
  if(day && !isDate(date))return null;
  const clock=iso.slice(11,16);
  return {date,clock,text:(offset?(day?date:(offset>0?"+":"")+offset+"일")+" ":"")+clock};
}
function schedule(stops,times,anchor={}) {
  let travel=0,buffer=0,stay=0,fare=0,quoted=0;
  const missing=[];
  const legs=stops.slice(1).map((b,i)=>{
    const v=times?.get(legKey(stops[i],b));
    if(!validLeg(v)){missing.push(i+1);return null;}
    const visit=i+2<stops.length?v.stay||0:0;
    travel+=v.minutes;
    buffer+=v.buffer||0;
    stay+=visit;
    if(v.fare!=null){fare+=v.fare;quoted++;}
    return {...v,stay:visit};
  });
  const total=travel+buffer+stay;
  const out={legs,missing,total,travel,buffer,stay,fare,quoted};
  if(!legs.length || missing.length || !anchor.clock ||
      !validContext({when:anchor.day||"2000-01-01",time:anchor.clock}))return out;
  let now=Number(anchor.clock.slice(0,2))*60+Number(anchor.clock.slice(3))-(anchor.arrive?total:0);
  const start=stamp(anchor.day,now),end=stamp(anchor.day,now+total);
  if(!start || !end)return out;
  for(const leg of legs) {
    leg.start=stamp(anchor.day,now);
    now+=leg.minutes+(leg.buffer||0);
    leg.end=stamp(anchor.day,now);
    now+=leg.stay;
  }
  return {...out,start,end};
}
function overview(plan) {
  const {missing,legs,total,buffer,stay,quoted,fare,start,end}=plan;
  const parts=[];
  if(missing.length)parts.push("시간 미입력: "+missing.join(", ")+"구간");
  else {
    if(start)parts.push(start.text+" 출발 → "+end.text+" 도착");
    parts.push("총 "+total+"분");
    if(buffer)parts.push("여유 "+buffer+"분");
    if(stay)parts.push("체류 "+stay+"분");
  }
  if(quoted)parts.push((quoted===legs.length?"교통비 ":"입력분 "+quoted+"/"+legs.length+"구간 ")+fare.toLocaleString("ko-KR")+"원");
  return parts.join(" · ");
}

// A compact revision tag avoids copying precise coordinates into another note.
// It guards against stale pins/order, not deliberate edits or tampering.
function revision(stops) {
  let n=2166136261;
  const text=JSON.stringify(stops.map(s=>[s.file.path,s.geo]));
  for(let i=0;i<text.length;i++)n=Math.imul(n^text.charCodeAt(i),16777619);
  return (n>>>0).toString(36);
}
// @storage-start These are tokens in the existing Markdown format, not UI labels.
const savedModes={walk:"도보",car:"자동차",transit:"대중교통",bike:"자전거"};
function timetable(stops,plan,anchor={}) {
  const lines=["동선 "+revision(stops)];
  if(anchor.clock)lines.push([anchor.arrive?"도착":"출발",anchor.day,anchor.clock].filter(Boolean).join(" "));
  plan.legs.forEach((v,i)=>{
    if(!v)return;
    const parts=[(i+1)+"→"+(i+2),savedModes[v.mode],v.minutes+"분"];
    if(v.buffer)parts.push("여유 "+v.buffer+"분");
    if(v.stay)parts.push("체류 "+v.stay+"분");
    if(v.fare!=null)parts.push(v.fare+"원");
    if(v.line)parts.push("편명 "+v.line);
    lines.push(parts.join(" "));
  });
  return lines.join("\n");
}
function restore(stops,text) {
  const times=new Map(),anchor={};
  if(!text || !/^동선 [a-z0-9]+\r?\n/.test(text))return {times,anchor};
  const fail=()=>({times:new Map(),anchor:{},stale:true});
  const lines=text.trim().split(/\r?\n/);
  if(lines.shift()!=="동선 "+revision(stops))return fail();
  const head=lines[0]?.match(/^(출발|도착) (?:(\d{4}-\d\d-\d\d) )?(\d\d:\d\d)$/);
  if(head){
    if(!validContext({when:head[2]||"2000-01-01",time:head[3]}))return fail();
    Object.assign(anchor,{arrive:head[1]==="도착",day:head[2]||"",clock:head[3]});
    lines.shift();
  }
  for(const line of lines){
    const m=line.match(/^(\d+)→(\d+) (\S+) (\d+)분(?: 여유 (\d+)분)?(?: 체류 (\d+)분)?(?: (\d+)원)?(?: 편명 (.+))?$/);
    if(!m)return fail();
    const i=Number(m[1]);
    if(!i || i>=stops.length || Number(m[2])!==i+1)return fail();
    const mode=Object.keys(savedModes).find(k=>savedModes[k]===m[3]);
    const v={mode,minutes:+m[4],buffer:+m[5]||0,stay:+m[6]||0,fare:m[7]==null?null:+m[7],line:m[8]||""};
    const key=legKey(stops[i-1],stops[i]);
    if(times.has(key) || !validLeg(v) || (v.stay && i===stops.length-1))return fail();
    times.set(key,v);
  }
  return {times,anchor};
}
// @storage-end
module.exports={legKey,validLeg,schedule,overview,timetable,restore};
