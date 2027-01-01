"use strict";
// A formatter per locale/precision instead of one Intl allocation per cell.
const formats=new Map();
function digits(places,locale="ko-KR"){
  const key=locale+":"+places;
  return n=>{
    let fmt=formats.get(key);
    if(!fmt){
      fmt=new Intl.NumberFormat(locale||undefined,{maximumFractionDigits:places}).format;
      formats.set(key,fmt);
    }
    return fmt(n);
  };
}
function group(rows,key){
  const map=new Map();
  for(const row of rows){
    const k=key(row);
    if(!map.has(k))map.set(k,[]);
    map.get(k).push(row);
  }
  return map;
}
function summary(data){
  const xs=data.filter(Number.isFinite).sort((a,b)=>a-b);
  const n=xs.length;
  if(!n)return {n};
  const total=xs.reduce((a,b)=>a+b,0);
  return {n,min:xs[0],max:xs[n-1],mean:total/n,total,median:(xs[(n-1)>>1]+xs[n>>1])/2};
}
// The store publishes a new array on commit. Never share between snapshots.
function reports(){
  const snapshots=new WeakMap();
  return (rows,key,create,context)=>{
    let cache=snapshots.get(rows);
    if(!cache||cache.context!==context){
      cache={context,entries:new Map()};
      snapshots.set(rows,cache);
    }
    const {entries}=cache;
    if(entries.has(key))return entries.get(key);
    const result=create();
    if(entries.size>=3)entries.delete(entries.keys().next().value);
    entries.set(key,result);
    return result;
  };
}
module.exports={digits,group,summary,reports};
