"use strict";
/* Ядро: DOM-хелперы, состояние, иконки, журнал, загрузка файлов
   Источник: index.html
*/

const $=id=>document.getElementById(id);
const esc=s=>s.replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const state={mode:"code",source:"nodes",dirty:false,connected:false,auth:false,ws:null,settings:{},busy:false,rebooting:false,closing:false,tempDirty:false,running:false,quiet:false};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

/* Безопасное хранилище.
   Встроенные браузеры Android (WebView), открывающие страницу с file://,
   часто запрещают localStorage и бросают SecurityError уже при обращении
   к свойству. Обычная запись localStorage.setItem(...) без защиты обрывает
   init() — и тогда обработчики кнопок не назначаются вовсе: кнопка
   «Подключить» молча не реагирует, а в терминале нет ни одной строки.
   Поэтому весь код работает только через store: он никогда не бросает. */
const store=(()=>{
  let ok=false;
  try{const k="__nms_probe__";window.localStorage.setItem(k,"1");window.localStorage.removeItem(k);ok=true}catch(e){ok=false}
  return {
    ok:ok,
    get(k){try{return window.localStorage.getItem(k)}catch(e){return null}},
    set(k,v){try{window.localStorage.setItem(k,v);return true}catch(e){return false}},
    remove(k){try{window.localStorage.removeItem(k);return true}catch(e){return false}}
  };
})();

/* Открыта ли страница с диска (file://). От этого зависит часть подсказок. */
const IS_FILE=location.protocol==="file:";

/* Выполнить шаг инициализации, не давая одной ошибке убить всё приложение.
   Раньше любое исключение в начале init() (например запрет localStorage
   во встроенном браузере Android) обрывало init() до назначения
   обработчиков — кнопки оставались мёртвыми. Теперь шаг падает отдельно,
   в терминале появляется причина, а остальное приложение продолжает жить. */
function safe(what,fn){
  try{return fn()}catch(e){
    try{log("err","Сбой на шаге «"+what+"»: "+(e&&e.message?e.message:e))}catch(_){}
    return undefined;
  }
}
/* Цвета категорий: палитра нодов и подсветка */
const CATS={start:"#a9b7c6",pin:"#6897bb",logic:"#cc7832",loop:"#9876aa",math:"#6a8759",text:"#e8bf6a",time:"#4a88c7"};
const PINS={D0:16,D1:5,D2:4,D3:0,D4:2,D5:14,D6:12,D7:13,D8:15,A0:0};
/* Стандартные параметры WebREPL: у всех прошитых плат они одинаковые,
   поэтому в интерфейсе полей нет. Оставлены константами — будущий выбор
   платы через список точек доступа подставит сюда значения. */
const WEBREPL_IP="192.168.4.1";
const WEBREPL_PASS="12345678";

/* Минимальный каркас: кнопка «Очистить» оставляет только его.
   Импорты и расшифровка надписей платы — без них код не запустится.
   Пауза в цикле обязательна: пустой `while True: pass` занимает
   процессор целиком, плата перестаёт отвечать по WebREPL и кнопка
   «Остановить» уже не может прервать скетч. */
const MIN_CODE=`from machine import Pin, PWM, ADC
import time

# Обращение к пинам по надписям на плате NodeMCU
D0=16; D1=5; D2=4; D3=0; D4=2; D5=14; D6=12; D7=13; D8=15; A0=0

while True:
    time.sleep_ms(100)
`;

/* Стартовый скетч: классическое мигание встроенным светодиодом D4.
   Светодиод подключён active-LOW, поэтому 0 = включён.
   500 + 500 мс = 1 секунда на период, то есть ровно 1 Гц. */
const DEFAULT_CODE=`from machine import Pin
import time

# Обращение к пинам по надписям на плате NodeMCU
D0=16; D1=5; D2=4; D3=0; D4=2; D5=14; D6=12; D7=13; D8=15; A0=0

# Мигание встроенным светодиодом D4: 1 Гц (500 мс + 500 мс)
while True:
    Pin(D4, Pin.OUT).value(0)
    time.sleep_ms(500)
    Pin(D4, Pin.OUT).value(1)
    time.sleep_ms(500)
`;
const ICONS={
start:'<svg viewBox="0 0 24 24"><path d="M5 4l14 8-14 8z"/></svg>',
pin:'<svg viewBox="0 0 24 24"><rect x="7" y="7" width="10" height="10" rx="2"/><path d="M10 2v5M14 2v5M10 17v5M14 17v5M2 10h5M2 14h5M17 10h5M17 14h5"/></svg>',
pwm:'<svg viewBox="0 0 24 24"><path d="M2 12h4V6h5v12h5V6h6"/></svg>',
read:'<svg viewBox="0 0 24 24"><path d="M4 18V6M4 18h16"/><path d="M7 14l4-5 3 3 5-7"/></svg>',
print:'<svg viewBox="0 0 24 24"><path d="M4 5h16v10H4zM8 15v4h8v-4M8 9h8M8 12h5"/></svg>',
wait:'<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/></svg>',
loop:'<svg viewBox="0 0 24 24"><path d="M4 12a8 8 0 0 1 14-5M20 12a8 8 0 0 1-14 5"/><path d="M18 3v4h-4M6 21v-4h4"/></svg>',
for:'<svg viewBox="0 0 24 24"><path d="M4 6h16M4 12h10M4 18h16"/><circle cx="18" cy="12" r="2"/></svg>',
if:'<svg viewBox="0 0 24 24"><path d="M12 3v6M12 9l-6 6v6M12 9l6 6v6"/></svg>',
math:'<svg viewBox="0 0 24 24"><path d="M5 7h6M8 4v6M5 17h6M14 5l5 5M19 5l-5 5M14 17h5"/></svg>',
var:'<svg viewBox="0 0 24 24"><path d="M4 6h16M4 12h10M4 18h7"/><circle cx="18" cy="16" r="3"/></svg>',
up:'<svg viewBox="0 0 24 24"><path d="M12 19V5M6 11l6-6 6 6"/></svg>',
down:'<svg viewBox="0 0 24 24"><path d="M12 5v14M6 13l6 6 6-6"/></svg>',
del:'<svg viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/></svg>',
dup:'<svg viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M4 16V4h12"/></svg>',
plus:'<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>'
};
function toast(msg){const t=document.createElement("div");t.textContent=msg;$("toast").appendChild(t);setTimeout(()=>t.remove(),3200)}
function log(type,text){const out=$("termOut");const line=document.createElement("div");line.className="term-line "+type;const time=new Date().toLocaleTimeString("ru-RU",{hour12:false});line.innerHTML=`<span class="term-time">${time}</span><span class="term-text">${esc(String(text))}</span>`;out.appendChild(line);if($("autoScroll").checked)out.scrollTop=out.scrollHeight}
let rawEl=null,rawBuf="",rawTimer=null;
function rawFlush(){if(rawTimer){clearTimeout(rawTimer);rawTimer=null}if(rawEl&&rawBuf){rawEl.innerHTML=`<span class="term-text">${esc(rawBuf)}</span>`;rawBuf=""}if($("autoScroll").checked){const o=$("termOut");o.scrollTop=o.scrollHeight}}
function raw(text){const out=$("termOut");const parts=String(text).replace(/\r\n/g,"\n").replace(/\r/g,"\n").split("\n");for(let i=0;i<parts.length;i++){if(i>0){rawFlush();rawEl=null}if(parts[i]){if(!rawEl){rawEl=document.createElement("div");rawEl.className="term-line raw";rawEl.innerHTML='<span class="term-text"></span>';out.appendChild(rawEl)}rawBuf+=parts[i]}}if(rawEl)rawEl.innerHTML=`<span class="term-text">${esc(rawBuf)}</span>`;if(rawTimer)clearTimeout(rawTimer);rawTimer=setTimeout(rawFlush,150);if($("autoScroll").checked)out.scrollTop=out.scrollHeight}
function download(name,content,type="text/plain"){const blob=new Blob([content],{type});const a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)}

/* Копирование в буфер обмена с запасным путём.
   navigator.clipboard есть не везде: во встроенных браузерах Android и на
   file:// его может не быть, а обращение к нему без проверки ломает
   обработчик кнопки. Запасной путь — скрытая textarea + execCommand. */
function copyText(text,okMsg,errMsg){
  const fallback=()=>{
    try{
      const ta=document.createElement("textarea");
      ta.value=text;ta.setAttribute("readonly","");
      ta.style.position="fixed";ta.style.top="-1000px";
      document.body.appendChild(ta);ta.select();
      const ok=document.execCommand("copy");
      ta.remove();
      toast(ok?(okMsg||"Скопировано"):(errMsg||"Не удалось скопировать"));
      return ok;
    }catch(e){toast(errMsg||"Не удалось скопировать");return false}
  };
  try{
    if(navigator.clipboard&&navigator.clipboard.writeText){
      return navigator.clipboard.writeText(text)
        .then(()=>{toast(okMsg||"Скопировано");return true})
        .catch(()=>fallback());
    }
  }catch(e){}
  return Promise.resolve(fallback());
}
