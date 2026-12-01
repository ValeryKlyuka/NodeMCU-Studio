"use strict";
/* Распиновка NodeMCU V3: фотография платы + интерактивные маркеры
   Источник: index.html (SVG-схема заменена на assets/NodeMCU.png)

   Геометрия измерена по пикселям assets/NodeMCU.png (506 x 970):
   15 контактных площадок с каждой стороны,
   Y центров = 180 + 41.214 * k  (k = 0..14),
   X центров: слева 25, справа 480.

   Маркеры окрашены в те же цвета, что и легенда (классы k-*),
   поэтому сразу видно, где на плате питание, земля, UART и ADC.

   Если в localStorage остались координаты от прежней правки распиновки,
   они применяются — работа пользователя не теряется.
*/

const PIN_LEFT=[
  ["A0","ADC, 0–3.3 В","adc"],
  ["GND","земля","gnd"],
  ["VU","5 В от USB","pwr"],
  ["S3","GPIO10","flash"],
  ["S2","GPIO9","flash"],
  ["S1","GPIO8","flash"],
  ["SC","GPIO7","flash"],
  ["S0","GPIO6","flash"],
  ["SK","GPIO5","flash"],
  ["GND","земля","gnd"],
  ["3V3","3.3 В","pwr"],
  ["EN","enable","ctrl"],
  ["RST","reset","ctrl"],
  ["GND","земля","gnd"],
  ["VIN","5 В","pwr"]
];
const PIN_RIGHT=[
  ["D0","GPIO16","gpio"],
  ["D1","GPIO5","gpio"],
  ["D2","GPIO4","gpio"],
  ["D3","GPIO0","boot"],
  ["D4","GPIO2","boot"],
  ["3V3","3.3 В","pwr"],
  ["GND","земля","gnd"],
  ["D5","GPIO14","gpio"],
  ["D6","GPIO12","gpio"],
  ["D7","GPIO13","gpio"],
  ["D8","GPIO15","boot"],
  ["RXD","GPIO3","uart"],
  ["TXD","GPIO1","uart"],
  ["GND","земля","gnd"],
  ["3V3","3.3 В","pwr"]
];
/* Цвета живут в CSS (.k-*), здесь только перечень допустимых видов пина. */
const PIN_KINDS=["gpio","pwr","gnd","boot","flash","uart","adc","ctrl"];
const PIN_INFO={
  D0:"GPIO16, без ШИМ, wake-from-sleep",
  D1:"GPIO5, безопасный ШИМ, рекомендуется для LED",
  D2:"GPIO4, безопасный ШИМ",
  D3:"GPIO0, boot-пин, подтяжка вверх",
  D4:"GPIO2, boot-пин, встроенный LED (active-LOW)",
  D5:"GPIO14, SPI SCK, безопасный",
  D6:"GPIO12, SPI MISO",
  D7:"GPIO13, SPI MOSI",
  D8:"GPIO15, boot-пин, подтяжка вниз",
  A0:"ADC, 0–3.3 В на NodeMCU, только чтение",
  RXD:"GPIO3, UART RX — не занимать при прошивке",
  TXD:"GPIO1, UART TX — не занимать при прошивке",
  "3V3":"Выход 3.3 В, питание датчиков",
  GND:"Общий провод",
  VIN:"Питание 5 В (USB или внешний источник)",
  VU:"5 В от USB, минуя стабилизатор",
  EN:"Включение чипа (CHIP_EN)",
  RST:"Сброс"
};

const BOARD_IMG={w:506,h:970};
const PINMAP_KEY="nodemcu-studio-pinmap";
const PIN_ROW_Y=[180,221,262,304,345,386,427,468,510,551,592,633,675,716,757];
const PIN_COL_X={left:25,right:480};

/* Пин, которым можно адресоваться в коде (иначе "") */
function pinCode(label){return Object.prototype.hasOwnProperty.call(PINS,label)?label:""}

function defaultPinmap(){
  const pins=[];
  const add=(side,arr)=>arr.forEach((p,i)=>pins.push({
    id:(side==="left"?"L":"R")+i,
    side:side,
    label:p[0],
    desc:p[1],
    kind:p[2],
    gpio:PINS[p[0]],
    x:+(PIN_COL_X[side]/BOARD_IMG.w*100).toFixed(3),
    y:+(PIN_ROW_Y[i]/BOARD_IMG.h*100).toFixed(3)
  }));
  add("left",PIN_LEFT);
  add("right",PIN_RIGHT);
  return {image:BOARD_IMG,pins:pins};
}

let pinmap=null;
let pinSelected=null;

function loadPinmap(){
  let saved=null;
  try{saved=JSON.parse(localStorage.getItem(PINMAP_KEY)||"null")}catch(e){saved=null}
  const def=defaultPinmap();
  if(!saved||!Array.isArray(saved.pins)){pinmap=def;return}
  const byId={};
  saved.pins.forEach(p=>{if(p&&p.id)byId[p.id]=p});
  pinmap={image:BOARD_IMG,pins:def.pins.map(p=>{
    const s=byId[p.id];
    if(!s)return p;
    const out=Object.assign({},p);
    if(typeof s.label==="string"&&s.label)out.label=s.label;
    if(isFinite(s.x))out.x=+s.x;
    if(isFinite(s.y))out.y=+s.y;
    return out;
  })};
}

function pxOf(p){return {x:Math.round(p.x*BOARD_IMG.w/100),y:Math.round(p.y*BOARD_IMG.h/100)}}

function renderPinout(){
  if(!pinmap)loadPinmap();
  const wrap=$("pinWrap");
  if(!wrap)return;
  wrap.innerHTML="";

  const img=document.createElement("img");
  img.id="boardImg";
  img.src="assets/NodeMCU.png";
  img.alt="NodeMCU V3";
  img.draggable=false;
  wrap.appendChild(img);

  pinmap.pins.forEach(p=>{
    const kind=PIN_KINDS.indexOf(p.kind)>=0?p.kind:"gpio";
    const b=document.createElement("button");
    b.type="button";
    b.className="pin-mark k-"+kind+(pinSelected===p.id?" active":"");
    b.dataset.id=p.id;
    b.dataset.label=p.label;
    b.dataset.side=p.side;
    b.style.left=p.x+"%";
    b.style.top=p.y+"%";
    b.title=p.label+" · "+(PIN_INFO[p.label]||p.desc);
    b.setAttribute("aria-label",p.label);
    b.onclick=e=>{e.stopPropagation();selectPin(p.id)};
    wrap.appendChild(b);
  });

  wrap.onclick=()=>showPinInfo(null);
}

function selectPin(id){
  const p=pinmap.pins.find(x=>x.id===id);
  if(!p)return;
  pinSelected=id;
  const marks=document.querySelectorAll("#pinWrap .pin-mark");
  for(let i=0;i<marks.length;i++)marks[i].classList.toggle("active",marks[i].dataset.id===id);
  const code=pinCode(p.label);
  if(code)insertText(code);
  showPinInfo(p,code);
}

function showPinInfo(p,code){
  const el=$("pinInfo");
  if(!el)return;
  if(!p){
    el.innerHTML="<b>Выберите пин</b><br>Нажмите на маркер рядом с нужным пином на плате: появится пояснение, а имя пина вставится в код.";
    return;
  }
  const c=(code===undefined)?pinCode(p.label):code;
  const warnBoot=["D3","D4","D8"].indexOf(p.label)>=0?'<br><span class="warn">Осторожно: boot-пин, влияет на загрузку.</span>':"";
  const warnUart=["RXD","TXD"].indexOf(p.label)>=0?'<br><span class="warn">UART занят REPL и прошивкой.</span>':"";
  const warnFlash=p.kind==="flash"?'<br><span class="warn">Связан с SPI-флешем — не использовать.</span>':"";
  const pos=pxOf(p);
  el.innerHTML="<b>"+esc(p.label)+"</b> · "+esc(PIN_INFO[p.label]||p.desc)+
    (c?"<br>Обращение в коде: <code>"+esc(c)+"</code>":"")+
    (p.gpio!==undefined?"<br>GPIO: <code>"+p.gpio+"</code>":"")+
    warnBoot+warnUart+warnFlash+
    '<br><span class="dim">x='+pos.x+', y='+pos.y+' px из '+BOARD_IMG.w+'×'+BOARD_IMG.h+'</span>';
}

/* Выгрузка координат в файл — на случай, если распиновку придётся
   выверять заново. Кнопки в интерфейсе нет, вызов из консоли:
   exportPinmap() */
function exportPinmap(){
  if(!pinmap)loadPinmap();
  const out={
    format:"nodemcu-studio-pinmap",
    version:1,
    image:BOARD_IMG,
    pins:pinmap.pins.map(p=>{
      const pos=pxOf(p);
      return {id:p.id,side:p.side,label:p.label,desc:p.desc,kind:p.kind,
        gpio:p.gpio===undefined?null:p.gpio,
        x:p.x,y:p.y,px:pos.x,py:pos.y};
    })
  };
  download("pinmap.json",JSON.stringify(out,null,2),"application/json");
  toast("Распиновка экспортирована в pinmap.json");
}
