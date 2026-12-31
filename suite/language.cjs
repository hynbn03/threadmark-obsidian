"use strict";
const obsidian=require("obsidian");
const key="threadmark.language.v1";
function choice(app){
  const value=app.loadLocalStorage ? app.loadLocalStorage(key) : localStorage.getItem(app.appId+"-"+key);
  return ["ko","en"].includes(value) ? value : "auto";
}
function resolve(app){
  const pref=choice(app);
  const language=pref==="auto" ? obsidian.getLanguage?.() || document.documentElement.lang || localStorage.getItem("language") || "en" : pref;
  return !/^ko(?:$|[-_])/i.test(language);
}
function save(app,value){
  if(!["ko","en","auto"].includes(value))throw Error("Invalid language");
  if(app.saveLocalStorage)app.saveLocalStorage(key,value);
  else localStorage.setItem(app.appId+"-"+key,value);
}
module.exports={choice,resolve,save};
