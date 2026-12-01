"use strict";
/* Редактор кода: режимы, подсветка, нумерация строк, палитра
   Источник: index.html
   Блочный режим заменён нодовым (NodeEditor, см. js/15-nodes.js).
*/

function setMode(mode){
  state.mode=mode;
  $("codeTab").classList.toggle("active",mode==="code");
  $("nodeTab").classList.toggle("active",mode==="nodes");
  $("editorWrap").style.display=mode==="code"?"grid":"none";
  $("nodeCanvas").style.display=mode==="nodes"?"block":"none";
  $("paletteTitle").textContent=mode==="nodes"?"Ноды":"Быстрые вставки";
  $("stMode").textContent=mode==="code"?"Код":"Ноды";
  renderPalette();
}
function setSource(src){state.source=src;state.dirty=src==="code";$("sourceBadge").textContent="источник: "+(src==="nodes"?"ноды":"код");$("sourceBadge").classList.toggle("dirty",state.dirty)}
/* Код всегда пересобирается из графа нодов, поэтому ручная правка помечается
   как «код» и больше не перезаписывается, пока граф не изменится снова. */
function syncFromNodes(){if(state.source==="nodes"||state.mode==="nodes"){if(typeof NodeEditor==="undefined"||!NodeEditor)return;$("editor").value=NodeEditor.generateCode();updateEditor();setSource("nodes")}}
function updateEditor(){const code=$("editor").value;highlight(code);updateGutter();updateCursor()}
function highlight(code){const re=/(#[^\n]*)|('''[\s\S]*?'''|"""[\s\S]*?"""|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")|\b(from|import|as|def|return|if|elif|else|while|for|in|break|continue|pass|and|or|not|with|try|except|finally|class|lambda|global|nonlocal|yield|raise|del|assert|is)\b|\b(True|False|None)\b|\b(\d+\.?\d*)\b|\b([A-Za-z_]\w*)(?=\s*\()|\b(D[0-8]|A0|Pin|PWM|ADC|machine|time|self)\b/g;let out="",last=0,m;while((m=re.exec(code))){out+=esc(code.slice(last,m.index));const cls=m[1]?"tok-c":m[2]?"tok-s":m[3]?"tok-k":m[4]?"tok-v":m[5]?"tok-n":m[6]?"tok-f":"tok-b";out+=`<span class="${cls}">${esc(m[0])}</span>`;last=m.index+m[0].length}out+=esc(code.slice(last));$("highlight").innerHTML=out+"\n"}
function updateGutter(){const lines=$("editor").value.split("\n").length;const g=$("gutter");if(!$("lineNums").checked){g.style.display="none";return}g.style.display="block";let html="";const cur=$("editor").value.slice(0,$("editor").selectionStart).split("\n").length;for(let i=1;i<=lines;i++)html+=`<div class="${i===cur?"active":""}">${i}</div>`;g.innerHTML=html;g.scrollTop=$("codeArea").scrollTop}
function updateCursor(){const pos=$("editor").selectionStart;const before=$("editor").value.slice(0,pos);const ln=before.split("\n").length;const col=pos-before.lastIndexOf("\n");$("stLn").textContent=ln;$("stCol").textContent=col}
/* Программная вставка текста (клик по маркеру пина, сниппет палитры,
   экранная клавиатура). setRangeText() НЕ порождает событие input,
   поэтому рассылаем его сами: на него подписаны автосохранение
   (js/78-workspace.js) и обновление подсветки (js/80-app.js). */
function afterProgrammaticEdit(){
  const ed=$("editor");
  ed.dispatchEvent(new Event("input",{bubbles:true}));
}
function insertText(text){const ed=$("editor");ed.focus();const start=ed.selectionStart,end=ed.selectionEnd;ed.setRangeText(text,start,end,"end");setSource("code");updateEditor();afterProgrammaticEdit()}

/* Палитра: в режиме кода — готовые сниппеты, в режиме нод — типы нодов */
function renderPalette(){
  const list=$("paletteList");
  list.innerHTML="";
  if(state.mode==="code"){
    const snippets=[["ADC(0).read()","Читать A0"],["PWM(Pin(D1), freq=1000)","PWM D1"],["led.duty(val)","Яркость"],["time.sleep_ms(50)","Пауза 50 мс"],['print("A0 =", val)',"Печать"],["Pin(D1, Pin.OUT).value(1)","D1 HIGH"]];
    snippets.forEach(([code,label])=>{
      const b=document.createElement("button");
      b.className="palette-block";b.style.setProperty("--cat",CATS.pin);
      b.innerHTML=`${ICONS.pin}<span>${label}<small>${esc(code)}</small></span>`;
      b.onclick=()=>insertText(code);
      list.appendChild(b);
    });
    return;
  }
  const hint=document.createElement("div");
  hint.className="drop-hint";
  hint.style.marginBottom=".6rem";
  hint.innerHTML="Кликните тип — нод появится на канвасе. Перетаскивайте ноды, тяните от порта к порту для связи, двойной клик по пустому месту — меню добавления, Delete — удалить, колесо — зум.";
  list.appendChild(hint);
  if(typeof NodeEditor==="undefined"||!NodeEditor){return}
  const NODE_META={
    on_start:{icon:"start",desc:"точка входа программы"},
    set_pin:{icon:"pin",desc:"Pin(Dx).value(0 или 1)"},
    delay:{icon:"wait",desc:"time.sleep_ms(ms)"},
    repeat:{icon:"loop",desc:"for _ in range(times)"}
  };
  const defs=NodeEditor.NODE_DEFS;
  const order=NodeEditor.NODE_ORDER||Object.keys(defs);
  order.forEach(type=>{
    const d=defs[type];
    if(!d)return;
    const meta=NODE_META[type]||{icon:"pin",desc:type};
    const b=document.createElement("button");
    b.className="palette-block";
    b.style.setProperty("--cat",d.color||CATS.pin);
    b.innerHTML=`${ICONS[meta.icon]||ICONS.pin}<span>${esc(d.title)}<small>${esc(meta.desc)}</small></span>`;
    b.onclick=()=>addNodeFromPalette(type);
    list.appendChild(b);
  });
}
function addNodeFromPalette(type){
  if(typeof NodeEditor==="undefined"||!NodeEditor)return;
  const g=NodeEditor.getGraph();
  /* ставим нод в свободное место правее последнего */
  let x=60,y=60;
  if(g.nodes.length){
    let maxX=-Infinity,lastY=60;
    g.nodes.forEach(n=>{if(n.x>maxX){maxX=n.x;lastY=n.y}});
    x=maxX+230;y=lastY;
  }
  NodeEditor.addNode(type,x,y);
  if(state.mode!=="nodes")setMode("nodes");
  toast("Нод добавлен: "+(NodeEditor.NODE_DEFS[type]?NodeEditor.NODE_DEFS[type].title:type));
}
/* «Очистить»: оставить только минимальный рабочий каркас —
   импорты, надписи пинов и пустой цикл. Дальше пользователь
   наращивает код сам (или переключается в режим нод). */
function clearCode(){
  const ok=confirm("Очистить код?\n\nОстанется только минимальный каркас: импорты, надписи пинов и пустой цикл.\nОтменить это действие нельзя.");
  if(!ok)return;
  $("editor").value=MIN_CODE;
  state.source="code";
  state.tempDirty=false;
  updateEditor();
  saveWorkspace();
  toast("Код очищен — оставлен минимальный каркас");
}
