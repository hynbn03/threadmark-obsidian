const { strip, action}=require("./ui");
const {axes}=require("./context");
const {branches,timeline}=require("./facets");

function caption(filter) {
  return axes.filter(([key])=>filter[key]).map(([key,,label])=>label+" "+filter[key]).join(" · ");
}

class Browse {
  constructor(view,parent) {
    this.view=view;
    this.axis="";
    this.bar=strip(parent.querySelector(".rs-tabs"),"rs-axes");
    this.tabs=axes.map(([key,icon,label])=>{
      const btn=action(this.bar,icon,label+"별 탐색",()=>{
        this.axis=this.axis===key?"":key;
        this.page=0;
        view.draw();
      },label);
      return {btn,key};
    });
    this.chrono=action(this.bar,"list-ordered","일정순으로 보기",()=>{
      view.change({chronological:!view.filter.chronological});
    },"일정순");
    this.chips=strip(parent,"rs-crumbs");
    this.panel=parent.createDiv("rs-browser");
  }
  draw(base) {
    const {axis,view,chips,panel}=this;
    const {filter,p}=view;
    const rows=timeline(base,p.byId,filter);
    for (const {btn,key} of this.tabs) {
      btn.ariaExpanded = String(axis===key);
      btn.ariaPressed = String(axis===key || !!filter[key]);
    }
    this.chrono.ariaPressed = String(filter.chronological);
    chips.empty();
    for (const [key,icon,label] of axes) {
      if (!filter[key]) continue;
      action(chips,"x",label+" 조건 제거",()=>{this.page=0;view.change({[key]:""});},label+" · "+filter[key].replaceAll("/"," › "));
    }
    chips.hidden=!chips.childElementCount;
    panel.hidden=!axis;
    panel.empty();
    if (!axis) return rows;
    const node=filter[axis];
    if(axis==="where") action(panel,"map","장소 지도 열기",()=>require("./calendar").agenda(p,null,"map",node),"지도");
    if(axis==="when") action(panel,"calendar-days","월간 달력 열기",()=>{
      const date=node?.replaceAll("/","-");
      require("./calendar").agenda(p,date?.length===7?date+"-01":date);
    },"월간 달력");
    const opts=branches(rows,p.byId,axis,node);
    const select=path=>{
      this.page=0;
      view.change({[axis]:path});
      this.tabs.find(t=>t.key===axis).btn.focus({preventScroll:true});
    };
    if (node) {
      const trail=panel.createEl("nav",{cls:"rs-line rs-trail",attr:{"aria-label":"상위 분류"}});
      action(trail,"home","전체로",()=>select(""),"전체");
      const parts=node.split("/");
      parts.forEach((part,i)=>{
        const path=parts.slice(0,i+1).join("/");
        const btn=action(trail,"chevron-right",path,()=>select(path),part);
        if (i===parts.length-1) btn.ariaCurrent = "page";
      });
    }
    if (opts.length) {
      const rail=strip(panel,"rs-branches");
      const more=delta=>{this.page+=delta;this.draw(base);};
      const n=12;
      this.page=Math.min(this.page||0,Math.floor((opts.length-1)/n));
      if (this.page) action(rail,"chevron-left","이전 분류",()=>more(-1));
      for (const {path,label,count} of opts.slice(this.page*n,this.page*n+n)) {
        const b=rail.createEl("button",{cls:"rs-branch",attr:{"aria-label":path+" · "+count+"개",title:path}});
        b.createSpan({text:label});
        b.createEl("small",{text:String(count)});
        b.onclick=()=>select(path);
      }
      if (opts.length>(this.page+1)*n) action(rail,"chevron-right","다음 분류",()=>more(1));
    } else if (!node) {
      panel.createSpan({cls:"rs-no-branch",text:"현재 결과에 해당 분류가 없습니다."});
    }
    return rows;
  }
}
module.exports={Browse,caption};
