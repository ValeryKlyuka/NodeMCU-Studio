"use strict";
/* Настройки: загрузка, применение, сохранение в localStorage
   Источник: index.html
*/

function loadSettings(){
  try{state.settings=JSON.parse(store.get("nodemcu-studio")||"{}")}catch(e){state.settings={}}
  const s=state.settings;
  if(s.fontSize)$("fontSize").value=s.fontSize;
  if(s.uiScale)$("uiScale").value=s.uiScale;
  if(s.blockScale)$("blockScale").value=s.blockScale;
  if(s.kb!==undefined)$("kbToggle").checked=s.kb;
  if(s.lineNums!==undefined)$("lineNums").checked=s.lineNums;
  if(s.wrap!==undefined)$("wrapToggle").checked=s.wrap;
  if(s.grid!==undefined)$("gridToggle").checked=s.grid;
  if(s.autoScroll!==undefined)$("autoScroll").checked=s.autoScroll;
  if(s.tabSize)$("tabSize").value=s.tabSize;
  if(s.accent)$("accent").value=s.accent;
  /* высота терминала, выставленная мышью */
  if(s.termH)document.documentElement.style.setProperty("--term-h",s.termH+"px");
}
function applySettings(){
  const fs=+$("fontSize").value,sc=+$("uiScale").value,bs=+$("blockScale").value;
  document.documentElement.style.setProperty("--code-font",fs+"px");
  document.documentElement.style.setProperty("--scale",sc/100);
  document.documentElement.style.setProperty("--block-scale",bs/100);
  document.documentElement.style.setProperty("--tab",$("tabSize").value);
  document.documentElement.style.setProperty("--accent",$("accent").value);
  $("fontSizeOut").textContent=fs;
  $("uiScaleOut").textContent=sc+"%";
  $("blockScaleOut").textContent=bs+"%";
  $("keyboard").classList.toggle("on",$("kbToggle").checked);
  $("codeArea").classList.toggle("wrap",$("wrapToggle").checked);
  $("nodeCanvas").classList.toggle("nogrid",!$("gridToggle").checked);
  /* масштаб нодов = зум канваса */
  if(typeof NodeEditor!=="undefined"&&NodeEditor){
    try{NodeEditor.zoom=bs/100}catch(e){}
  }
  updateEditor();
  state.settings={fontSize:fs,uiScale:sc,blockScale:bs,kb:$("kbToggle").checked,
    lineNums:$("lineNums").checked,wrap:$("wrapToggle").checked,grid:$("gridToggle").checked,
    autoScroll:$("autoScroll").checked,tabSize:$("tabSize").value,accent:$("accent").value,
    termH:state.settings.termH||0};
  localStorageSave();
}
/* Запись настроек не должна обрывать init(): в WebView хранилище может
   быть запрещено, а эта функция вызывается ещё до назначения обработчиков. */
function localStorageSave(){
  store.set("nodemcu-studio",JSON.stringify(state.settings));
}
