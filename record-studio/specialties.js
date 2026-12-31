const {specialties,expert}=require("./form-definitions");
const enhance=t=>({...t,fields:[...t.fields,...specialties[t.id].map(f=>({...f,tier:"deep"})),...expert[t.id]]});
const isDetail=f=>f.tier==="deep" || f.tier==="expert";
// Use a bounded window: batch refreshes don't guarantee array order.
function frequentDetails(rows,id,extra,threshold=3) {
  const recent=[];
  for(const row of rows) {
    if(row.type!==id) continue;
    const i=recent.findIndex(r=>r.updated<row.updated);
    if(i>=0) recent.splice(i,0,row);
    else if(recent.length<5) recent.push(row);
    if(recent.length>5) recent.pop();
  }
  return recent.filter(r=>extra.some(f=>r.fields[f.key]?.trim())).length>=threshold;
}
module.exports={specialties,enhance,isDetail,frequentDetails};
