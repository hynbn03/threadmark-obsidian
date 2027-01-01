const {Modal,Notice}=require("obsidian");
const {action,strip,choice,footer,revealList}=require("./ui");
const {search,initialFilter,localDay}=require("./model");
const {recordIndex}=require("./atlas-model");
const {groups,modes,accepts,defaultMode,limit,project,questions,revision,matchesForJobs,summary,verifyRows,makeDraft,verdicts,synthesis}=require("./lab");

const fieldText=row=>row.items.map(x=>x.label+": "+x.value).join("\n");
const heading=(root,text)=>root.createEl("h3",{text});
const cta=(parent,icon,text,run)=>{
  const b=action(parent,icon,text,run,text);
  b.addClass("mod-cta");
  return b;
};
function openLab(p,rows,seed,parent=null){
  if(!rows.length)return new Notice("작업할 기록이 없습니다.");
  const modal=new Lab(p,rows,seed);
  modal.originDialog=parent;
  modal.open();
  return modal;
}
class Lab extends Modal {
  constructor(p,rows,seed){
    super(p.app);
    this.p=p;
    this.rows=rows;
    this.catalog=p.byId;
    this.picked=new Set(seed?[seed]:[]);
    this.mode=defaultMode(seed?.type||(rows.every(r=>r.type===rows[0].type)?rows[0].type:""));
    this.query="";
    this.jobChoices=new Map();
  }
  onOpen(){
    this.modalEl.addClass("rs-dialog","rs-lab");
    if(this.exercise)this.quiz(this.exercise.deck);
    else this.select();
  }
  onClose(){this.contentEl.empty();}
  select(){
    if(this.exercise)return this.close();
    const {contentEl:root,rows,picked}=this;
    root.empty();
    this.setTitle("분야 작업대");
    const bar=strip(root,"rs-lab-filter");
    const options={};
    for(const id of modes){
      const n=rows.filter(r=>accepts(id,r.type)).length;
      if(n)options[id]=groups[id][0]+" · "+n;
    }
    const mode=choice(bar,"분야 도구",options,this.mode);
    const input=bar.createEl("input",{attr:{type:"search",placeholder:"검색 · 초성 · #태그","aria-label":"후보 기록 검색"}});
    input.value=this.query;
    const tools=strip(root,"rs-lab-tools");
    const count=tools.createSpan({attr:{role:"status"}});
    action(tools,"blocks","분야 도구 모음",()=>require("./lab-tool-view").openTools(this.p,picked.size?[...picked]:found,"",false,"",this),"내 도구");
    const only=action(tools,"list-checks","선택만 보기",()=>{this.only=!this.only;filter();},"선택만");
    const pick=action(tools,"list-plus","검색 결과 모두 선택",()=>{
      for(const r of found)picked.add(r);
      filter();
    });
    action(tools,"eraser","선택 지우기",()=>{picked.clear();this.only=false;filter();});
    const list=root.createDiv("rs-lab-options");
    const foot=footer(root);
    root.prepend(bar,tools);
    const status=foot.createSpan({attr:{role:"status"}});
    const next=cta(foot,"arrow-right","결과 보기",async()=>{
      next.disabled=true;
      try{
        const records=[...picked],id=this.mode;
        await verifyRows(this.p,records);
        if(!next.isConnected || this.p.stopped || id!==this.mode || records.length!==picked.size ||
          [...picked].some((r,i)=>r!==records[i]))return;
        if(this.catalog!==this.p.byId)throw Error("양식이 변경됐습니다. 작업대를 다시 열어 주세요.");
        this.sources=records;
        this.data=records.map(r=>project(r,this.catalog,id));
        if(this.previousMode!==id || this.previous?.length!==records.length || records.some((r,i)=>this.previous[i]!==r)){
          this.jobChoices.clear();
          this.decisions=[];
        }
        this.previous=records.slice();
        this.previousMode=id;
        if(this.mode==="study")this.quiz(questions(this.data));
        else this.results();
      }catch(e){new Notice(e.message);}
      finally{if(next.isConnected)update();}
    });
    let found=[],max;
    const update=()=>{
      const n=picked.size;
      status.setText(n+" / "+max+" 선택");
      next.disabled=!n || (this.mode==="writing" && n!==2);
      only.ariaPressed=String(!!this.only);
      only.disabled=!n;
      pick.disabled=this.only || !found.length || found.length>max || new Set([...found,...picked]).size>max;
      for(const box of list.querySelectorAll("input")){
        const index=[...picked].indexOf(found[+box.dataset.index]);
        box.checked=index>=0;
        box.disabled=index<0 && n>=max;
        box.parentElement.lastChild.setText(index<0?"":String(index+1));
      }
    };
    const append=start=>{
      const end=Math.min(start+50,found.length);
      for(let i=start;i<end;i++){
        const row=found[i];
        const label=list.createEl("label",{cls:"rs-lab-option"});
        const box=label.createEl("input",{attr:{type:"checkbox","aria-label":row.title}});
        box.dataset.index=i;
        const title=label.createSpan();
        title.createEl("strong",{text:row.title});
        title.createEl("small",{text:[this.catalog.get(row.type)?.name,...row.tags.slice(0,3).map(t=>"#"+t)].filter(Boolean).join(" · ")});
        label.createSpan("rs-lab-number");
        box.onchange=()=>{
          if(box.checked)picked.add(row);else picked.delete(row);
          if(this.only){
            this.only=!!picked.size;
            filter();
            if(this.only)list.querySelectorAll("input")[Math.min(i,picked.size-1)].focus();
            else input.focus();
          }else update();
        };
      }
      if(end<found.length)action(list,"chevron-down","후보 더 보기",e=>{
        e.currentTarget.remove();append(end);list.querySelector('[data-index="'+end+'"]').focus();
      },"더 보기");
      update();
    };
    const filter=()=>{
      list.empty();
      max=limit(this.mode);
      const pool=this.only?[...picked]:rows.filter(r=>accepts(this.mode,r.type));
      found=this.only || !this.query?pool:search(pool,{...initialFilter(),query:this.query},this.catalog);
      input.disabled=!!this.only;
      count.setText(found.length+"건");
      if(!found.length)list.createEl("p",{text:"일치하는 기록이 없습니다."});
      append(0);
      list.parentElement.scrollTop=0;
    };
    mode.onchange=()=>{
      this.mode=mode.value;
      for(const r of picked)if(!accepts(this.mode,r.type))picked.delete(r);
      if(picked.size>limit(this.mode))picked.clear();
      this.only=false;
      filter();
    };
    input.oninput=()=>{this.query=input.value;filter();};
    filter();
    (this.only?only:input).focus();
  }
  startResult(){
    const root=this.contentEl;
    root.empty();
    this.setTitle(this.exercise?.name||groups[this.mode][0]);
    return root;
  }
  finish(sections,review=""){
    const {contentEl:root,sources,p}=this;
    const foot=footer(root);
    const back=action(foot,"arrow-left",this.exercise?"도구로 돌아가기":"기록 재선택",()=>this.select(),this.exercise?"도구로 돌아가기":"선택");
    const places=recordIndex(sources,this.catalog).places;
    if(places.length)action(foot,"map","선택한 장소 "+places.length+"건 지도",async()=>{
      try{
        const files=await verifyRows(p,places.map(x=>x.row));
        if(!foot.isConnected || p.stopped)return;
        require("./calendar").agenda(p,null,"map","",null,{mode:"all",files:[],subset:new Set(files)});
      }catch(e){new Notice(e.message);}
    },"지도");
    if(sections){
      const save=cta(foot,"file-plus-2","결과 초안",async()=>{
        if(save.disabled)return;
        save.disabled=true;
        try{
          const draft=await makeDraft(p,this.mode,sources,sections(),review);
          if(!foot.isConnected || p.stopped)return;
          if(this.catalog!==p.byId)throw Error("양식이 변경됐습니다. 작업대를 다시 열어 주세요.");
          if(this.exercise)draft.title=this.exercise.name+" · "+localDay();
          p.edit(draft,true);
        }catch(e){new Notice(e.message);}
        finally{save.disabled=false;}
      });
    }
    back.focus({preventScroll:true});
    revealList(root.querySelector(".rs-scroll"),0,true);
  }
  results(){
    const root=this.startResult(),{data,mode}=this;
    if(mode==="writing"){
      const {summary,blocks,issue}=revision(data);
      const bar=strip(root,"rs-lab-tools");
      bar.createSpan({text:data.map(r=>r.title).join(" → ")});
      action(bar,"arrow-right-left","기준 바꾸기",()=>{
        this.data.reverse();this.sources.reverse();this.results();
        root.querySelector(".rs-lab-tools button").focus({preventScroll:true});
      });
      root.createDiv({cls:"rs-insight",text:issue||summary});
      if(issue)return this.finish();
      if(!blocks.length)root.createEl("p",{text:"동일한 원고입니다."});
      const changes=blocks.map(({added,line,text})=>{
        const label=(added?"추가":"삭제")+" · "+line+"행";
        const hunk=root.createDiv("rs-diff "+(added?"is-added":"is-removed"));
        hunk.createEl("strong",{text:label});
        hunk.createDiv({text});
        return label+"\n"+text;
      });
      return this.finish(()=>[summary,...changes]);
    }
    const out=summary(mode,data);
    if(out.length){
      const box=root.createDiv("rs-insight");
      for(const text of out)box.createDiv({text});
    }
    const jobs=mode==="career"?matchesForJobs(data):[];
    if(jobs.length){
      heading(root,"요건별 경험 근거");
      for(const [n,job] of jobs.entries()){
        const box=root.createEl("label",{cls:"rs-field rs-lab-job"});
        const title=(job.job+1)+"번 · "+job.text;
        box.createSpan({text:title});
        const options={"":"미연결"};
        for(const {index,terms} of job.options)
          options["r"+index]=(index+1)+"번 · "+data[index].title+(terms.length?" ("+terms.join(", ")+")":"");
        const el=choice(box,title,options,this.jobChoices.get(n)||"");
        el.onchange=()=>this.jobChoices.set(n,el.value);
      }
    }
    const decisions=this.decisions;
    const tally=mode==="evidence"?root.createDiv({cls:"rs-lab-tally",attr:{role:"status"}}):null;
    const counts=()=>synthesis(data,decisions);
    if(tally)tally.setText(counts().join("  /  "));
    const grid=root.createDiv("rs-lab-grid");
    data.forEach((r,i)=>{
      const article=grid.createEl("article");
      article.createEl("small",{text:(i+1)+" · "+r.name});
      heading(article,r.title);
      if(tally){
        const el=choice(article,r.title+" · 근거 판단",verdicts,decisions[i]||"0");
        el.onchange=()=>{decisions[i]=el.value;tally.setText(counts().join("  /  "));};
      }
      if(!r.items.length)article.createEl("small",{text:"비교할 항목 없음"});
      for(const {label,value} of r.items){
        article.createEl("strong",{text:label});
        article.createDiv({text:value});
      }
    });
    this.finish(()=>[...out,...(tally?counts():[]),...jobs.map(({job,text},i)=>{
      const match=this.jobChoices.get(i);
      return (job+1)+"번 · "+text+" → "+(match?Number(match.slice(1))+1+"번 경험":"미연결");
    }),...data.map((r,i)=>{
      const excluded=tally && decisions[i]==="4";
      return (i+1)+". "+r.title+(excluded?" · 제외":"\n"+fieldText(r));
    })]);
  }
  quiz(deck){
    const failed=[],missing=deck.filter(q=>!q.solution);
    const cards=deck.filter(q=>q.solution);
    let position=0;
    const draw=()=>{
      const root=this.startResult(),q=cards[position];
      if(!q){
        root.createDiv({cls:"rs-insight",text:"기억함 "+(cards.length-failed.length)+" · 다시 풀기 "+failed.length+" · 정답 미입력 "+missing.length});
        for(const item of [...failed,...missing]){
          const itemEl=root.createDiv("rs-lab-retry");
          itemEl.createEl("strong",{text:(item.index+1)+"번 · "+item.question});
          itemEl.createDiv({text:item.solution||"정답 미입력"});
        }
        if(failed.length)cta(root,"rotate-ccw","오답만 다시",()=>this.quiz([...failed,...missing]));
        this.finish(()=>this.data.map((r,i)=>{
          const mark=missing.some(c=>c.index===i)?"정답 미입력":failed.some(c=>c.index===i)?"다시 풀기":"기억함";
          const retry=failed.find(c=>c.index===i);
          return (i+1)+"번 · "+r.title+" · "+mark+(retry?"\n"+retry.question+"\n"+retry.solution:"");
        }),failed.length?localDay(1):"");
        return;
      }
      root.createEl("small",{text:(position+1)+" / "+cards.length+" · "+this.data[q.index].name});
      heading(root,q.question);
      const show=cta(root,"eye","정답 확인",()=>{
        show.remove();
        root.createDiv({cls:"rs-insight",text:q.solution});
        const step=again=>{if(again)failed.push(q);position++;draw();};
        const foot=footer(root);
        action(foot,"rotate-ccw","다시 풀기",()=>step(true),"다시 풀기");
        cta(foot,"check","기억함",()=>step(false)).focus({preventScroll:true});
      });
      action(root,"arrow-left",this.exercise?"도구로 돌아가기":"기록 재선택",()=>this.select(),this.exercise?"도구로 돌아가기":"선택");
      show.focus({preventScroll:true});
    };
    draw();
  }
}
function practice(p,name,items){
  const rows=items.map(item=>item.row);
  const lab=new Lab(p,rows);
  lab.mode="study";
  lab.sources=rows;
  lab.data=items.map(({question})=>({name,title:question}));
  lab.exercise={name,deck:items.map(({question,solution},index)=>({index,question,solution}))};
  lab.open();
  return lab;
}
module.exports={openLab,practice};
