const {contextOf}=require("./facets");

function related(seed,rows,byId,limit=5) {
  const {where,when}=contextOf(seed,byId.get(seed.type));
  const tags=new Set(seed.tags);
  if (!where && !when && !tags.size && !seed.source && !seed.path) return [];
  const found=[];
  for (const row of rows) {
    if (seed.path===row.path) continue;
    const context=contextOf(row,byId.get(row.type));
    let score=0;
    const why=[];
    if (where && where===context.where) {
      score+=4;
      why.push(where.split("/").at(-1));
    } else if (where && context.where) {
      const a=where.split("/"), b=context.where.split("/");
      let i=0;
      while(i<a.length && a[i]===b[i]) i++;
      if(i>=2) {score+=1;why.push(a[i-1]+" 권역");}
    }
    if (when && when===context.when) {score+=2;why.push(when);}
    if (!seed.sourceIssue && !row.sourceIssue && seed.source && seed.source===row.source) {score+=3;why.push("같은 출처");}
    if (!seed.sourceIssue && seed.source && seed.source===row.path) {score+=6;why.push("원본 기록");}
    if (!row.sourceIssue && row.source && row.source===seed.path) {score+=6;why.push("이어서 쓴 기록");}
    const overlap=row.tags.filter(t=>t && tags.has(t));
    if (overlap.length) {
      score+=Math.min(3,overlap.length);
      why.push(...overlap.slice(0,2).map(t=>"#"+t));
    }
    if(score) found.push({row,score,why});
  }
  return found.sort((a,b)=>b.score-a.score || String(b.row.updated).localeCompare(String(a.row.updated))).slice(0,limit);
}
module.exports={related};
