"use strict";
const {clockMinutes,formatMinutes}=require("../src/clock.mjs");

// Keep invalid intermediate text visible for correction; never silently save midnight.
function readClock(value){
  const minutes=clockMinutes(value);
  return minutes===null?value:formatMinutes(minutes);
}

function clockField(root,title,value,modal,{label=true,optional=true}={}){
  const parent=label?root.createDiv("rs-field"):root;
  if(label)parent.createSpan({text:title});
  const {timeField}=require("../src/clock-field.mjs");
  const input=timeField(parent,title,value||"",modal,{
    optional,bottomLimit:()=>modal?.saveBtn?.getBoundingClientRect().top,
  });
  input.parentElement.addClass("rs-clock");
  input.placeholder="--:--";
  input.autocapitalize="off";
  input.addEventListener("input",()=>input.removeAttribute("aria-invalid"));
  return input;
}
module.exports={clockField,readClock,clockError:"시각을 확인하세요. 예: 오후 3:30"};
