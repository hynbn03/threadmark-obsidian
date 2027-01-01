"use strict";
const {isDate,isTime}=require("./facets");
const {transport}=require("./map-providers");

const kinds={move:"이동",visit:"방문",booking:"예약",buffer:"여유",meal:"식사",day:"다음 날"};
const minutes=t=>Number(t.slice(0,2))*60+Number(t.slice(3));
const clock=m=>String(Math.floor(m/60)%24).padStart(2,"0")+":"+String(m%60).padStart(2,"0");
function dateAt(base,day){
  if(!isDate(base))return "";
  const date=new Date(Date.parse(base+"T00:00:00Z")+day*86400000).toISOString().slice(0,10);
  return isDate(date)?date:"";
}

const durationOf=row=>/^\d+$/.test(row.a)&&+row.a<=1440?+row.a:null;
// A day with no departure can be planned backwards from its first reservation.
// Never bridge a day break, unknown duration or negative local start.
function departure(rows,index){
  let sum=0;
  for(let i=index;i<rows.length;i++){
    const r=rows[i];
    if(i>index&&r.kind==="day")return null;
    if(r.skip)continue;
    if(isTime(r.time))return minutes(r.time)>=sum?minutes(r.time)-sum:null;
    const duration=durationOf(r);
    if(duration==null)return null;
    sum+=duration;
  }
  return null;
}

// Use local calendar minutes, not elapsed UTC time. An earlier booking is a
// conflict, never an implicit day break. A blank duration breaks propagation.
function itinerary(rows,fields={}){
  const base=fields.$when??fields.departure;
  let cursor=isTime(fields.$time)?minutes(fields.$time):null;
  let day=0,wait=0,late=0,missing=0,travel=0,stay=0,cost=0,priced=0,started=false;
  const days=new Map();
  const items=rows.map((row,i)=>{
    const kind=row.kind||"visit";
    if(row.skip)return {day,date:dateAt(base,day),info:"일정에서 제외"};
    if(kind==="day"&&i>0)day=Math.max(day+1,Math.floor((cursor??0)/1440));
    else if(cursor!=null)day=Math.max(day,Math.floor(cursor/1440));
    const target=isTime(row.time)?day*1440+minutes(row.time):null;
    if(kind==="day"&&i>0&&target==null)cursor=null;
    let inferred=false;
    if((!started||kind==="day")&&cursor==null&&target==null){
      const inferredStart=departure(rows,i);
      if(inferredStart!=null){cursor=day*1440+inferredStart;inferred=true;}
    }
    started=true;
    const gap=target==null||cursor==null?0:target-cursor;
    const delayed=gap<0,early=gap>0&&kind!=="day";
    if(delayed)late++;
    if(early)wait+=gap;
    if(target!=null)cursor=Math.max(target,cursor??0);
    const start=cursor,date=dateAt(base,day);
    const duration=durationOf(row);
    if(duration==null)missing++;
    else if(kind==="move")travel+=duration;
    else stay+=duration;
    if(/^\d+$/.test(row.b)&&+row.b<=1e9){priced++;cost+=+row.b;}
    cursor=start==null||duration==null?null:start+duration;
    const time=start==null?"":clock(start);
    const until=cursor==null||!duration?"":(Math.floor(cursor/1440)>day?"+1 ":"")+clock(cursor);
    const first=!days.has(day);
    if(first)days.set(day,{date,time,title:row.title,count:0,index:i});
    days.get(day).count++;
    const warning=delayed?(-gap)+"분 지연":kind==="booking"&&target==null?"예약 시각 미정":"";
    return {day,date,first,time,until,warning,wait:early?gap:0,
      info:[kinds[kind],inferred&&"역산 출발",duration==null?"소요 미정":duration+"분",early&&gap+"분 대기",warning].filter(Boolean).join(" · ")};
  });
  const info=["이동 "+travel+"분","체류·여유 "+stay+"분",wait&&"대기 "+wait+"분",late&&"지연 "+late+"건",
    missing&&"소요 미정 "+missing+"건",priced&&"입력 비용 "+cost.toLocaleString("ko-KR")+"원"].filter(Boolean).join(" · ");
  return {items,days,travel,stay,wait,late,missing,cost,info};
}

// Only copy a snapshot. Editing a fine-grained stop must never rewrite map links,
// provider coordinates, the itinerary body, or the original transit timetable.
function fromLegs(stops,plan){
  const rows=[];
  plan.legs.forEach((leg,i)=>{
    const origin=stops[i].title,destination=stops[i+1].title;
    const step={kind:"move",title:origin+" → "+destination};
    if(leg){
      step.a=String(leg.minutes);
      step.note=[transport[leg.mode],leg.line].filter(Boolean).join(" · ");
      if(leg.fare!=null)step.b=String(leg.fare);
    }
    if(!i&&plan.start?.clock&&!plan.start.date)step.time=plan.start.clock;
    rows.push(step);
    if(leg?.buffer)rows.push({kind:"buffer",title:destination,a:String(leg.buffer)});
    if(leg?.stay)rows.push({kind:"visit",title:destination,a:String(leg.stay)});
  });
  return rows;
}
function importRoute(p,row){
  const stops=require("./journey").readStops(p.app,row).map(file=>{
    const match=p.rows.find(r=>r.path===file.path);
    const geo=require("./map-providers").coordinates(match?.fields.$geo);
    if(!geo)throw Error("장소 기록과 핀을 확인하세요.");
    return {file,geo,title:match.title};
  });
  if(!stops.length)throw Error("본문에 번호가 있는 장소 링크가 두 곳 이상 필요합니다.");
  const {restore,schedule}=require("./transit");
  const saved=restore(stops,row.fields["detail-transit"]);
  if(saved.stale)throw Error("동선이나 구간표가 바뀌어 이전 시간은 불러오지 않았습니다.");
  return fromLegs(stops,schedule(stops,saved.times,saved.anchor));
}
module.exports={kinds,itinerary,fromLegs,importRoute};
