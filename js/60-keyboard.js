"use strict";
/* Экранная клавиатура
   Источник: index.html
*/

const KB={
"Символы":["{","}","[","]","(",")","<",">","=",":",";","'","\"","\\","/","|","_","#","$","%","&","*","+","-","!","?","~","^","@",".",","],
"Python":["def","if","else","elif","while","for","in","range","True","False","None","import","from","as","print","len","str","int","and","or","not","break","continue","pass","return","with","try","except"],
"NodeMCU":["machine","Pin","PWM","ADC","time","sleep_ms","duty","read","value","freq","Pin.OUT","Pin.IN","D0","D1","D2","D3","D4","D5","D6","D7","D8","A0"],
"Навигация":["Tab","⇤ Tab","Enter","⌫","←","→","↑","↓","Home","End","Ctrl+C","Ctrl+D","Space"]
};
let kbTab="Символы";
function renderKB(){const tabs=$("kbTabs");tabs.innerHTML="";Object.keys(KB).forEach(k=>{const b=document.createElement("button");b.className="kb-tab"+(k===kbTab?" active":"");b.textContent=k;b.onclick=()=>{kbTab=k;renderKB()};tabs.appendChild(b)});const grid=$("kbGrid");grid.innerHTML="";KB[kbTab].forEach(k=>{const b=document.createElement("button");b.className="key"+(k.length>3?" wide":"")+(k.startsWith("Ctrl")?" accent":"");b.textContent=k;b.onclick=()=>kbKey(k);grid.appendChild(b)})}
function kbKey(k){const ed=$("editor");if(k==="Enter"){insertText("\n");return}if(k==="Space"){insertText(" ");return}if(k==="⌫"){const s=ed.selectionStart,e=ed.selectionEnd;if(s===e&&s>0)ed.setRangeText("",s-1,e,"end");else ed.setRangeText("",s,e,"end");setSource("code");updateEditor();afterProgrammaticEdit();return}if(k==="Tab"){insertText(" ".repeat(+$("tabSize").value));return}if(k==="⇤ Tab"){const s=ed.selectionStart;const lineStart=ed.value.lastIndexOf("\n",s-1)+1;const removed=Math.min(+$("tabSize").value,ed.value.slice(lineStart).match(/^ */)[0].length);if(removed)ed.setRangeText("",lineStart,lineStart+removed,"end");setSource("code");updateEditor();afterProgrammaticEdit();return}if(k==="←"||k==="→"||k==="↑"||k==="↓"||k==="Home"||k==="End"){ed.focus();const dir={"←":-1,"→":1}[k];if(dir)ed.selectionStart=ed.selectionEnd=ed.selectionStart+dir;return}if(k==="Ctrl+C"){if(state.connected)state.ws.send("\x03");log("in","Ctrl+C");return}if(k==="Ctrl+D"){if(state.connected)state.ws.send("\x04");log("in","Ctrl+D");return}insertText(k)}
