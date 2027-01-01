const {linkFor}=require("./links");
const {transport}=require("./map-providers");
const {legKey,validLeg,schedule,overview,timetable}=require("./transit");

function formatPoint(point) {
  return point.map(n=>n.toFixed(7).replace(/\.?0+$/,"")).join(", ");
}

function meters([lat,lng],[otherLat,otherLng]) {
  const r=Math.PI/180;
  const a=Math.sin((otherLat-lat)*r/2)**2+
    Math.cos(lat*r)*Math.cos(otherLat*r)*Math.sin((otherLng-lng)*r/2)**2;
  return 12742000*Math.asin(Math.sqrt(Math.min(1,a)));
}
function distance(m) {
  return m<1000?Math.round(m)+" m":(m/1000).toFixed(m<10000?2:1)+" km";
}
function nearby(entries,origin,radius) {
  if(!origin)return [];
  return entries.filter(item=>item.geo).map(item=>({...item,meters:meters(origin,item.geo)}))
    .filter(item=>item.meters<=radius).sort((a,b)=>a.meters-b.meters);
}
// Keep the first real pin as the anchor. Moving to the centroid after grouping
// can push two labels across their cell boundary and make one unreadable.
function pinGroups(points,project,width,height) {
  const cells=new Map();
  for(const point of points){
    const {x,y}=project(point[0].geo);
    const col=Math.floor(x/width),row=Math.floor(y/height);
    let anchor;
    for(let i=col-1;i<=col+1 && !anchor;i++){
      for(let j=row-1;j<=row+1;j++){
        const other=cells.get(i+":"+j);
        if(other && Math.abs(other.x-x)<width && Math.abs(other.y-y)<height){
          anchor=other;
          break;
        }
      }
    }
    if(!anchor){
      anchor={x,y,items:[]};
      cells.set(col+":"+row,anchor);
    }
    for(const item of point)anchor.items.push(item);
  }
  return Array.from(cells.values(),cell=>cell.items);
}
function itinerary(stops,times) {
  const legs=stops.map((item,i)=>i?meters(stops[i-1].geo,item.geo):0);
  let minutes=0,count=0;
  const labels=stops.map((item,i)=>{
    const time=i && times?.get(legKey(stops[i-1],item));
    if(!validLeg(time))return "";
    minutes+=time.minutes;
    count++;
    return transport[time.mode]+" "+time.minutes+"분";
  });
  const summary=!count?"":count===legs.length-1?"예상 이동 "+minutes+"분":"시간 기록 "+count+"/"+(legs.length-1)+"구간";
  return {legs,total:legs.reduce((a,b)=>a+b,0),labels,summary};
}

// Ordered vault links are the route, so Obsidian can update them after a rename.
function tripDraft(p,stops,times,anchor={}) {
  if(stops.length<2)throw Error("두 곳 이상을 담아 주세요.");
  const {legs,total,labels,summary}=itinerary(stops,times);
  const row=p.capture("여행 동선","trip-plan");
  const plan=schedule(stops,times,anchor);
  row.fields||={};
  const steps=require("./sheet-travel").fromLegs(stops,plan);
  const sheets=require("./sheets");
  if(steps.length<=sheets.limit)row.fields.$steps=sheets.encode(row.type,steps);
  if(summary || anchor.clock)row.fields["detail-transit"]=timetable(stops,plan,anchor);
  if(plan.start?.date) {
    Object.assign(row.fields,{$when:plan.start.date,$time:plan.start.clock,departure:plan.start.date});
  }
  row.title=stops[0].title+" → "+stops.at(-1).title;
  row.refs=new Map();
  const lines=stops.map(({file},i)=>{
    linkFor(p.app,file);
    const link="[["+file.path.replace(/\.md$/i,"")+"]]";
    row.refs.set(link,{path:file.path,file});
    const leg=plan.legs[i-1];
    const clock=i?leg?.end:plan.start;
    const slot=clock?" · "+clock.text+(i?" 도착":" 출발"):"";
    const leave=leg?.stay && plan.legs[i]?.start?" · "+plan.legs[i].start.text+" 출발":"";
    return (i+1)+". "+link+slot+leave+(i?" · "+distance(legs[i]):"")+(labels[i]?" · "+labels[i]:"");
  });
  row.body="직선거리 "+distance(total)+(summary?" · "+summary:"")+"\n\n"+lines.join("\n");
  if(plan.start || plan.stay || plan.buffer || plan.quoted)row.body+="\n\n"+overview(plan);
  return row;
}
function readStops(app,row) {
  const links=[...row.body.matchAll(/^\d+\.\s+\[\[([^\]#|\r\n]+)(?:\|[^\]\r\n]*)?\]\]/gm)];
  if(links.length<2)return [];
  const files=links.map(([,name])=>{
    const file=app.metadataCache.getFirstLinkpathDest(name,row.path||"기록실/새 기록.md");
    // A removed full-path stop must not silently become a different same-name file.
    if(name.includes("/") && file?.path!==name.replace(/\.md$/i,"")+".md")return null;
    return file;
  });
  if(files.some(file=>!file) || new Set(files).size!==files.length)
    throw Error("동선의 링크가 없거나 중복됩니다. 방문 순서를 확인하세요.");
  return files;
}
module.exports={formatPoint,meters,distance,nearby,pinGroups,itinerary,legKey,tripDraft,readStops};
