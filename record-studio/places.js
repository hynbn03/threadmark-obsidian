const {Modal,Notice}=require("obsidian");
const {coordinates,mapLink}=require("./atlas-model");
const {placeActions,openExternal}=require("./directions");
const {action,strip}=require("./ui");
const {lookup}=require("./geocoding");
const {formatPoint}=require("./journey");
const {credit}=require("./streets");
const {drawMap}=require("./map-view");

function placeFor(row,where) {
  return {title:row.title,where,geo:coordinates(row.fields.$geo),link:mapLink(row.fields.map)};
}

class PlaceDialog extends Modal {
  constructor(p,place,onPoint) { super(p.app);this.p=p;this.place=place;this.onPoint=onPoint; }
  onClose() {
    this.pending?.abort();
    this.preview?.destroy();
    this.contentEl.empty();
  }
  onOpen() {
    this.modalEl.addClass("rs-dialog","rs-location");
    this.setTitle(this.place.title||"장소");
    const root=this.contentEl;
    const {geo,where,link}=this.place;
    const input=(name,value,placeholder)=>{
      const label=root.createEl("label",{cls:"rs-field"});
      label.createSpan({text:name});
      return label.createEl("input",{attr:{type:"text",value,placeholder,"aria-label":name}});
    };
    const line=strip(root,"rs-search-line");
    const query=input("주소 또는 장소",where||geo?.join(", ")||"","도로명, 건물명 등");
    query.maxLength=200;
    line.appendChild(query.parentElement);
    const search=action(line,"search","좌표 검색",()=>find(),"검색");
    const hint=root.createDiv("rs-lookup-note");
    hint.createSpan({text:"검색 시 Photon에 검색어 전송 · "});
    credit(hint,"© OpenStreetMap","https://www.openstreetmap.org/copyright");
    const status=root.createDiv({cls:"rs-lookup-status",attr:{role:"status"}});
    const results=root.createDiv("rs-candidates");
    const preview=root.createDiv("rs-preview");
    let point,chosen=geo?formatPoint(geo):"",matched=query.value;
    const pick=pos=>{
      reset();
      point.value=chosen=formatPoint(pos);
      matched=query.value;
      refreshActions();
      status.setText("지도에서 지정한 위치");
      this.preview.update([{geo:coordinates(chosen),title:"지정한 위치"}],{keepView:true});
    };
    const show=value=>{
      const parsed=coordinates(value);
      const items=parsed?[{geo:parsed,title:this.place.title||"위치"}]:[];
      if(this.preview)this.preview.update(items);
      else this.preview=drawMap(preview,items,null,this.onPoint?pick:null);
      if(this.onPoint)preview.addClass("rs-picking");
    };
    const reset=()=>{
      this.pending?.abort();
      search.disabled=false;
      results.empty();
      status.empty();
    };
    const choose=(value,name)=>{
      reset();
      chosen=value;
      matched=query.value;
      if(point)point.value=value;
      refreshActions();
      status.setText(point?name:name+" · "+value);
      show(value);
    };
    const find=async()=>{
      reset();
      const text=query.value.trim();
      if(coordinates(text))return choose(text,"입력한 좌표");
      if(!text || text.length>200 || text.includes("://"))return status.setText("장소명 또는 주소를 200자 이내로 입력하세요.");
      const controller=this.pending=new AbortController();
      const timeout=setTimeout(()=>{
        controller.abort();
        search.disabled=false;
        status.setText("검색 시간이 초과되었습니다. 다시 시도하세요.");
      },12000);
      controller.signal.addEventListener("abort",()=>clearTimeout(timeout),{once:true});
      search.disabled=true;
      status.setText("주소 검색 중…");
      try {
        const found=await lookup(text,controller.signal);
        if(controller.signal.aborted)return;
        status.setText(found.length?"검색 결과 "+found.length+"곳":"결과가 없습니다. 도로명이나 건물명으로 다시 검색하세요.");
        for(const item of found) {
          const row=results.createEl("button",{cls:"rs-place-title",attr:{type:"button"}});
          row.createEl("strong",{text:item.name});
          row.createEl("small",{text:item.detail});
          row.onclick=()=>{
            choose(item.format,item.name);
            preview.querySelector(".rs-layer button")?.focus({preventScroll:true});
          };
        }
      } catch {
        if(!controller.signal.aborted)status.setText("주소를 불러오지 못했습니다. 연결을 확인하거나 외부 지도를 이용하세요.");
      } finally {
        clearTimeout(timeout);
        if(this.pending===controller)search.disabled=false;
      }
    };
    query.title=query.value;
    query.oninput=()=>{reset();query.title=query.value;refreshActions();};
    query.onkeydown=e=>{
      if(e.key==="Enter" && !e.isComposing) {
        e.preventDefault();e.stopPropagation();
        if(!search.disabled)find();
      }
    };
    if(geo)show(chosen);
    if(this.onPoint) {
      const direct=action(root,"map-pin-plus","지도에서 핀 지정",()=>{reset();show("");},"지도에서 핀 지정");
      direct.addClass("rs-direct");
      preview.after(direct);
      point=input("위도, 경도",chosen,"37.5665, 126.9780");
      point.oninput=()=>{
        reset();chosen="";matched=query.value;
        this.preview?.destroy();this.preview=null;preview.empty();
        refreshActions();
      };
      point.onkeydown=e=>{
        if(e.key==="Enter" && !e.isComposing) {
          e.preventDefault();e.stopPropagation();
          if(coordinates(point.value))show(point.value);
          else status.setText("위도와 경도를 확인하세요.");
        }
      };
    }
    const refreshActions=placeActions(root,this.p,()=>{
      const target=point?.value??chosen;
      return query.value===matched && target.trim() ? (coordinates(target)?target:"") : query.value;
    });
    if(link) action(strip(root,"rs-map-links"),"link","저장한 지도 링크 열기",()=>openExternal(link),new URL(link).hostname);
    if(this.onPoint) {
      const apply=strip(root,"rs-map-links rs-pin-actions");
      if(geo) action(apply,"trash-2","핀 제거",()=>{this.onPoint("");this.close();},"핀 제거");
      action(apply,"map-pin","좌표 적용",()=>{
        const parsed=coordinates(point.value);
        if(!parsed) return new Notice("위도(-90~90), 경도(-180~180)를 확인하세요.");
        this.onPoint(point.value.trim().replace(/\s*[,;]\s*/,", "));
        this.close();
      },"핀 적용").addClass("mod-cta");
    }
  }
}
function openPlace(p,place,onPoint) { new PlaceDialog(p,place,onPoint).open(); }

module.exports={openPlace,placeFor,drawMap};
