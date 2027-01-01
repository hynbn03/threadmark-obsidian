const {SuggestModal,Notice}=require("obsidian");
const {recordIndex}=require("./atlas-model");
const {textMatcher}=require("./model");
const {distance,nearby}=require("./journey");
const {current}=require("./links");

function chooseOrigin(p,destination,appointment,preview) {
  const places=recordIndex(p.rows,p.byId).places;
  const end=preview?destination:places.find(item=>item.row===destination);
  if(!end?.geo)return new Notice("목적지 핀을 확인하세요.");
  const origins=nearby(places.filter(item=>item!==end),end.geo,Infinity);
  if(!origins.length)return new Notice("출발지로 사용할 다른 기록에도 지도 핀을 지정하세요.");
  class Origin extends SuggestModal {
    getSuggestions(query){
      const keyword=query.trim();
      if(!keyword)return origins.slice(0,60);
      const match=textMatcher(keyword),found=[];
      for(const item of origins){
        if(match(item.row.title+" "+item.where+" "+item.row.path))found.push(item);
        if(found.length===60)break;
      }
      return found;
    }
    renderSuggestion({row,where,meters},el) {
      el.createDiv({cls:"rs-target",text:row.title});
      el.createEl("small",{cls:"rs-target",text:"직선 "+distance(meters)+" · "+(where||row.path)});
    }
    onChooseSuggestion({row,geo}){
      const records=preview?[row]:[row,destination];
      const files=records.map(r=>p.rows.some(v=>v.path===r.path && v.raw===r.raw) && current(p.app.vault,r.path));
      if(files.some(f=>!f))return new Notice("장소가 변경되었습니다. 다시 선택하세요.");
      const anchor=appointment.time?{arrive:true,day:appointment.when,clock:appointment.time}:{};
      if(preview)return preview([{file:files[0],title:row.title,geo},{...end,appointment}],anchor);
      require("./calendar").agenda(p,null,"map","",null,{files,anchor});
    }
  }
  const picker=new Origin(p.app);
  picker.setPlaceholder("출발지 선택 · "+destination.title+"까지");
  picker.open();
}
module.exports={chooseOrigin};
