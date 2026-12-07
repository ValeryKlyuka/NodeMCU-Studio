"use strict";
/* Нодовый редактор (Blueprint-подобный) для NodeMCU Studio
   Раздел: 15-nodes.js
   Глобальный объект: NodeEditor

   ВАЖНО: приложение работает из file://, поэтому ES-модули запрещены.
   Файл подключается обычным <script src="js/15-nodes.js"></script> и
   публикует ровно один глобальный объект NodeEditor. Ни import, ни export,
   ни внешних зависимостей/CDN — только DOM + SVG.

   Потоки:
     exec — БЕЛЫЙ ТРЕУГОЛЬНИК по направлению потока, порядок выполнения;
     data — ЦВЕТНОЙ КРУЖОК, значения. Если во вход данных входит связь,
     выражение берётся из нода-источника рекурсивно; если связи нет —
     из свойства самого нода.

   Автообновление кода в студии:
     const off = NodeEditor.onChange(function(graph){ ... });
   Хук вызывается ровно один раз на изменение графа. Во время перетаскивания
   нода на mousemove хук не вызывается — только один раз на mouseup.

   Доступные глобальные функции из js/00-core.js: $, esc, log, toast, state,
   sleep, download. Все обращения к ним — через typeof-проверку.
*/

var NodeEditor = (function () {

  /* ============================================================
     Константы геометрии и данных
     ============================================================ */
  const SVG_NS = "http://www.w3.org/2000/svg";
  const XHTML_NS = "http://www.w3.org/1999/xhtml";

  const NODE_W = 200;   /* ширина нода, ед. канваса */
  const HEAD_H = 26;    /* высота заголовка */
  const ROW_H = 22;     /* высота строки портов */
  const PROP_H = 24;    /* высота строки свойства */
  const PAD_X = 10;     /* боковой отступ внутри нода */
  const PORT_R = 5;     /* размер порта */
  const PORT_HIT_R = 11;/* радиус зоны попадания порта на сенсоре */
  const GRID = 16;      /* шаг сетки */
  const MIN_K = 0.4;    /* минимальный зум */
  const MAX_K = 2.0;    /* максимальный зум */
  const MAX_DEPTH = 40; /* предохранитель рекурсии по данным */

  /* Базовые импорты и строка констант сохраняются как в v1 — обратная
     совместимость со старыми графами. neopixel добавляется только при
     использовании ленты. */
  const PIN_CONSTS = "D0=16; D1=5; D2=4; D3=0; D4=2; D5=14; D6=12; D7=13; D8=15; A0=0";
  const PIN_OPTIONS = ["D0", "D1", "D2", "D3", "D4", "D5", "D6", "D7", "D8"];
  const MAP_HELPER = ["def _map(x, a, b, c, d):", "    return (x - a) * (d - c) // (b - a) + c"];

  const MATH_OPS = { "+": "+", "−": "-", "-": "-", "×": "*", "*": "*", "÷": "/", "/": "/", "//": "//", "%": "%", "**": "**" };
  const CMP_OPS = { "= =": "==", "==": "==", "≠": "!=", "!=": "!=", ">": ">", "<": "<", "≥": ">=", ">=": ">=", "≤": "<=", "<=": "<=" };
  const LOGIC_OPS = ["И", "ИЛИ", "НЕ"];
  const MATH_OP_OPTIONS = ["+", "−", "×", "÷", "//", "%", "**"];
  const CMP_OP_OPTIONS = ["= =", "≠", ">", "<", "≥", "≤"];

  /* Цвета — только переменные темы Darcula */
  const C_EXEC = "var(--accent)";
  const C_FLOW = "var(--warn)";
  const C_LOGIC = "var(--err)";
  const C_DATA = "var(--ok)";
  const C_VAR = "var(--text-bright)";

  /* ============================================================
     Конструкторы описаний портов и свойств
     ============================================================ */
  function inExec(label) { return { id: "in", type: "exec", label: label || "выполнить" }; }
  function outExec(id, label) { return { id: id, type: "exec", label: label }; }
  function inData(id, label) { return { id: id, type: "data", label: label }; }
  function outData(id, label) { return { id: id, type: "data", label: label || "значение" }; }
  function sel(id, label, options, dflt) { return { id: id, label: label, kind: "select", options: options, default: dflt }; }
  function num(id, label, dflt, extra) {
    const p = { id: id, label: label, kind: "number", default: dflt };
    if (extra) for (const k in extra) p[k] = extra[k];
    return p;
  }
  function txt(id, label, dflt) { return { id: id, label: label, kind: "text", default: dflt }; }

  /* ============================================================
     NODE_DEFS — 25 типов нодов
     ============================================================ */
  const NODE_DEFS = {
    on_start: {
      type: "on_start", title: "При старте", color: C_LOGIC,
      inputs: [],
      outputs: [outExec("out", "выполнить")],
      props: []
    },
    forever: {
      type: "forever", title: "Повторять всегда", color: C_FLOW,
      inputs: [inExec()],
      outputs: [outExec("body", "тело")],
      props: []
    },
    repeat: {
      type: "repeat", title: "Повторять N раз", color: C_FLOW,
      inputs: [inExec()],
      outputs: [outExec("body", "тело"), outExec("after", "после")],
      props: [num("times", "Повторов", 3, { min: 0, step: 1 })]
    },
    set_pin: {
      type: "set_pin", title: "Цифровой выход", color: C_EXEC,
      inputs: [inExec()],
      outputs: [outExec("out", "далее")],
      props: [
        sel("pin", "Пин", PIN_OPTIONS, "D4"),
        sel("value", "Значение", ["0", "1"], "1")
      ]
    },
    pwm_out: {
      type: "pwm_out", title: "ШИМ-выход", color: C_EXEC,
      inputs: [inExec(), inData("duty_in", "яркость")],
      outputs: [outExec("out", "далее")],
      props: [
        sel("pin", "Пин", PIN_OPTIONS, "D1"),
        num("freq", "Частота", 1000, { min: 1, step: 100 }),
        txt("duty", "Заполнение", "512")
      ],
      dataProps: { duty_in: "duty" }
    },
    adc_read: {
      type: "adc_read", title: "Аналоговый вход", color: C_EXEC,
      inputs: [inExec()],
      outputs: [outExec("out", "далее"), outData("val", "значение")],
      props: [txt("var", "Переменная", "val")]
    },
    delay: {
      type: "delay", title: "Пауза", color: C_EXEC,
      inputs: [inExec(), inData("ms_in", "мс")],
      outputs: [outExec("out", "далее")],
      props: [num("ms", "Миллисекунд", 500, { min: 0, step: 50 })],
      dataProps: { ms_in: "ms" }
    },
    servo: {
      type: "servo", title: "Сервопривод", color: C_EXEC,
      inputs: [inExec(), inData("angle_in", "угол")],
      outputs: [outExec("out", "далее")],
      props: [
        sel("pin", "Пин", PIN_OPTIONS, "D1"),
        num("angle", "Угол", 90, { min: 0, max: 180, step: 1 })
      ],
      dataProps: { angle_in: "angle" }
    },
    buzzer: {
      type: "buzzer", title: "Пьезодинамик", color: C_EXEC,
      inputs: [inExec(), inData("freq_in", "частота"), inData("ms_in", "мс")],
      outputs: [outExec("out", "далее")],
      props: [
        sel("pin", "Пин", PIN_OPTIONS, "D5"),
        num("freq", "Частота", 1000, { min: 1, step: 100 }),
        num("ms", "Миллисекунд", 200, { min: 0, step: 50 })
      ],
      dataProps: { freq_in: "freq", ms_in: "ms" }
    },
    neo_init: {
      type: "neo_init", title: "Лента WS2812B", color: C_DATA,
      inputs: [inExec()],
      outputs: [outExec("out", "далее")],
      props: [
        sel("pin", "Пин", PIN_OPTIONS, "D2"),
        num("count", "Пикселей", 8, { min: 1, step: 1 }),
        txt("var", "Объект", "np")
      ]
    },
    neo_set: {
      type: "neo_set", title: "Пиксель ленты", color: C_DATA,
      inputs: [inExec(), inData("index_in", "индекс"), inData("r_in", "R"), inData("g_in", "G"), inData("b_in", "B")],
      outputs: [outExec("out", "далее")],
      props: [
        num("index", "Индекс", 0, { min: 0, step: 1 }),
        num("r", "R", 0, { min: 0, max: 255, step: 1 }),
        num("g", "G", 0, { min: 0, max: 255, step: 1 }),
        num("b", "B", 255, { min: 0, max: 255, step: 1 })
      ],
      dataProps: { index_in: "index", r_in: "r", g_in: "g", b_in: "b" }
    },
    neo_fill: {
      type: "neo_fill", title: "Залить ленту", color: C_DATA,
      inputs: [inExec(), inData("r_in", "R"), inData("g_in", "G"), inData("b_in", "B")],
      outputs: [outExec("out", "далее")],
      props: [
        num("r", "R", 0, { min: 0, max: 255, step: 1 }),
        num("g", "G", 0, { min: 0, max: 255, step: 1 }),
        num("b", "B", 255, { min: 0, max: 255, step: 1 })
      ],
      dataProps: { r_in: "r", g_in: "g", b_in: "b" }
    },
    neo_write: {
      type: "neo_write", title: "Показать ленту", color: C_DATA,
      inputs: [inExec()],
      outputs: [outExec("out", "далее")],
      props: []
    },
    var_set: {
      type: "var_set", title: "Переменная", color: C_VAR,
      inputs: [inExec(), inData("value_in", "значение")],
      outputs: [outExec("out", "далее")],
      props: [txt("name", "Имя", "x"), txt("value", "Значение", "0")],
      dataProps: { value_in: "value" }
    },
    if_branch: {
      type: "if_branch", title: "Если", color: C_LOGIC,
      inputs: [inExec(), inData("cond_in", "условие")],
      outputs: [outExec("then", "то"), outExec("else", "иначе")],
      props: [txt("cond", "Условие", "val > 500")],
      dataProps: { cond_in: "cond" }
    },
    elif_branch: {
      type: "elif_branch", title: "Иначе если", color: C_LOGIC,
      inputs: [inExec(), inData("cond_in", "условие")],
      outputs: [outExec("then", "то"), outExec("else", "иначе")],
      props: [txt("cond", "Условие", "val > 500")],
      dataProps: { cond_in: "cond" }
    },
    else_branch: {
      type: "else_branch", title: "Иначе", color: C_LOGIC,
      inputs: [inExec()],
      outputs: [outExec("body", "тело")],
      props: []
    },
    lit_num: {
      type: "lit_num", title: "Число", color: C_DATA,
      inputs: [],
      outputs: [outData("out", "значение")],
      props: [num("value", "Число", 1)]
    },
    lit_bool: {
      type: "lit_bool", title: "Логическое значение", color: C_DATA,
      inputs: [],
      outputs: [outData("out", "значение")],
      props: [sel("value", "Значение", ["Истина", "Ложь"], "Истина")]
    },
    math_op: {
      type: "math_op", title: "Математика", color: C_DATA,
      inputs: [inData("a_in", "A"), inData("b_in", "B")],
      outputs: [outData("out", "результат")],
      props: [
        sel("op", "Операция", MATH_OP_OPTIONS, "+"),
        txt("a", "A", "0"),
        txt("b", "B", "1")
      ],
      dataProps: { a_in: "a", b_in: "b" }
    },
    map_range: {
      type: "map_range", title: "Преобразовать диапазон", color: C_DATA,
      inputs: [inData("x_in", "значение")],
      outputs: [outData("out", "результат")],
      props: [
        txt("x", "Значение", "val"),
        num("in_min", "Из мин", 0),
        num("in_max", "Из макс", 1023),
        num("out_min", "В мин", 0),
        num("out_max", "В макс", 255)
      ],
      dataProps: { x_in: "x" }
    },
    var_get: {
      type: "var_get", title: "Значение переменной", color: C_VAR,
      inputs: [],
      outputs: [outData("out", "значение")],
      props: [txt("name", "Имя", "x")]
    },
    compare: {
      type: "compare", title: "Сравнение", color: C_DATA,
      inputs: [inData("a_in", "A"), inData("b_in", "B")],
      outputs: [outData("out", "результат")],
      props: [
        sel("op", "Операция", CMP_OP_OPTIONS, ">"),
        txt("a", "A", "a"),
        txt("b", "B", "b")
      ],
      dataProps: { a_in: "a", b_in: "b" }
    },
    logic: {
      type: "logic", title: "Логика", color: C_DATA,
      inputs: [inData("a_in", "A"), inData("b_in", "B")],
      outputs: [outData("out", "результат")],
      props: [
        sel("op", "Операция", LOGIC_OPS, "И"),
        txt("a", "A", "True"),
        txt("b", "B", "True")
      ],
      dataProps: { a_in: "a", b_in: "b" }
    },
    print: {
      type: "print", title: "Печать", color: C_EXEC,
      inputs: [inExec(), inData("expr_in", "значение")],
      outputs: [outExec("out", "далее")],
      props: [txt("expr", "Выражение", "val")],
      dataProps: { expr_in: "expr" }
    }
  };

  const NODE_ORDER = [
    "on_start", "forever", "repeat", "set_pin", "pwm_out", "adc_read", "delay",
    "servo", "buzzer", "neo_init", "neo_set", "neo_fill", "neo_write",
    "var_set", "var_get", "if_branch", "elif_branch", "else_branch",
    "lit_num", "lit_bool", "math_op", "map_range", "compare", "logic", "print"
  ];

  /* ============================================================
     Мелкие утилиты
     ============================================================ */
  function note(text) { try { if (typeof log === "function") log("info", text); } catch (e) { } }
  function say(text) { try { if (typeof toast === "function") toast(text); } catch (e) { } }

  /* ---------- подписчики на изменения графа ---------- */
  const subs = [];

  function notify(reason) {
    if (!subs.length) return;
    const snapshot = subs.slice();
    for (const cb of snapshot) {
      try { cb(graph, reason || "edit"); } catch (e) { note("NodeEditor.onChange: " + e.message); }
    }
  }

  /* Единая точка «граф изменился»: помечает скетч грязным и уведомляет.
     reason="layout" — поменялись только координаты нодов (перетаскивание):
     программа та же, поэтому скетч не помечается грязным, а подписчики
     вправе не пересобирать код. Иначе перетаскивание нода затирало бы
     текст, набранный пользователем вручную. */
  function touch(reason) {
    if (reason !== "layout") {
      try { if (typeof state !== "undefined" && state) state.dirty = true; } catch (e) { }
    }
    if (suppressNotify > 0) return;
    notify(reason);
  }

  /* Регистрация обработчика изменений графа. Несколько подписчиков,
     возвращает идемпотентную функцию отписки. */
  function onChange(cb) {
    if (typeof cb !== "function") return function () { };
    subs.push(cb);
    let active = true;
    return function off() {
      if (!active) return;
      active = false;
      const i = subs.indexOf(cb);
      if (i >= 0) subs.splice(i, 1);
    };
  }

  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function snap(v) { return Math.round((Number(v) || 0) / GRID) * GRID; }
  function pad(n) { return " ".repeat(Math.max(0, n)); }
  function s(v, d) { return (v === undefined || v === null || String(v) === "") ? d : String(v); }
  function defOf(type) { return Object.prototype.hasOwnProperty.call(NODE_DEFS, type) ? NODE_DEFS[type] : null; }
  function nodeById(id) { for (const n of graph.nodes) if (n.id === id) return n; return null; }
  function rowsOf(def) { return Math.max(def.inputs.length, def.outputs.length); }
  function propsTop(def) { return HEAD_H + 4 + rowsOf(def) * ROW_H + 4; }
  function nodeHeight(def) {
    let h = HEAD_H + 4 + rowsOf(def) * ROW_H + 6;
    if (def.props.length) h += def.props.length * PROP_H + 4;
    return h;
  }
  function newId() { seq += 1; return "n" + seq; }
  function portDef(def, portId) {
    for (const p of def.inputs) if (p.id === portId) return { p: p, dir: "in" };
    for (const p of def.outputs) if (p.id === portId) return { p: p, dir: "out" };
    return null;
  }
  function linkInto(nodeId, portId) {
    for (const l of graph.links) if (l.to.node === nodeId && l.to.port === portId) return l;
    return null;
  }
  function followExec(node, port) {
    for (const l of graph.links) {
      if (l.from.node === node.id && l.from.port === port) {
        const d = defOf(node.type);
        const pd = d ? portDef(d, port) : null;
        if (pd && pd.p.type === "exec") return nodeById(l.to.node);
      }
    }
    return null;
  }

  /* Поиск предка по селектору — свой, чтобы не зависеть от Element.closest */
  function closestEl(el, sel2) {
    let cur = el;
    while (cur && cur.nodeType === 1) {
      if (cur.matches && cur.matches(sel2)) return cur;
      cur = cur.parentNode;
    }
    return null;
  }

  /* ============================================================
     Состояние
     ============================================================ */
  const graph = { nodes: [], links: [] };
  let seq = 0;
  let selected = null;
  let selectedLink = -1;
  const view = { x: 0, y: 0, k: 1 };

  let root = null, svg = null, world = null, linkLayer = null,
    tempLayer = null, nodeLayer = null, tempPath = null,
    hud = null, zoomEl = null, menuEl = null;
  let drag = null, spaceDown = false;
  let suppressNotify = 0;
  const listeners = [];

  function on(target, type, fn, opts) {
    target.addEventListener(type, fn, opts);
    listeners.push([target, type, fn, opts]);
  }
  function offAll() {
    while (listeners.length) {
      const l = listeners.pop();
      try { l[0].removeEventListener(l[1], l[2], l[3]); } catch (e) { }
    }
  }

  /* ============================================================
     Модель: нормализация, узлы, связи
     ============================================================ */
  function normalizeProps(def, src) {
    const out = {};
    for (const p of def.props) {
      let v = (src && src[p.id] !== undefined && src[p.id] !== null) ? src[p.id] : p.default;
      if (p.kind === "number") {
        v = Number(v);
        if (!isFinite(v)) v = p.default;
      } else if (p.kind === "checkbox") {
        v = (v === true || v === "true" || v === 1 || v === "1");
      } else {
        v = String(v);
        if (p.options && p.options.indexOf(v) < 0) v = String(p.default);
      }
      out[p.id] = v;
    }
    return out;
  }

  function makeNode(type, x, y) {
    const def = defOf(type);
    if (!def) return null;
    return { id: newId(), type: type, x: snap(x), y: snap(y), props: normalizeProps(def, null) };
  }

  function portPos(ref) {
    const n = nodeById(ref.node);
    if (!n) return null;
    const def = defOf(n.type);
    if (!def) return null;
    for (let i = 0; i < def.inputs.length; i++) {
      if (def.inputs[i].id === ref.port) return { x: n.x, y: n.y + HEAD_H + 4 + ROW_H * i + ROW_H / 2 };
    }
    for (let i = 0; i < def.outputs.length; i++) {
      if (def.outputs[i].id === ref.port) return { x: n.x + NODE_W, y: n.y + HEAD_H + 4 + ROW_H * i + ROW_H / 2 };
    }
    return null;
  }

  /* Достижимость toId из fromId по любым связям — запрет циклов */
  function reachable(fromId, toId) {
    const seen = {};
    const stack = [fromId];
    let guard = 0;
    while (stack.length && guard++ < 10000) {
      const id = stack.pop();
      if (id === toId) return true;
      if (seen[id]) continue;
      seen[id] = 1;
      for (const l of graph.links) if (l.from.node === id) stack.push(l.to.node);
    }
    return false;
  }

  function hasLink(fromRef, toRef) {
    for (const l of graph.links) {
      if (l.from.node === fromRef.node && l.from.port === fromRef.port &&
        l.to.node === toRef.node && l.to.port === toRef.port) return true;
    }
    return false;
  }

  /* Проверка и создание связи. outRef — выход, inRef — вход. */
  function tryLink(outRef, inRef) {
    const a = nodeById(outRef.node), b = nodeById(inRef.node);
    if (!a || !b) return false;
    const ad = defOf(a.type), bd = defOf(b.type);
    if (!ad || !bd) return false;
    const apd = portDef(ad, outRef.port);
    const bpd = portDef(bd, inRef.port);
    if (!apd || !bpd) return false;
    if (apd.dir !== "out" || bpd.dir !== "in") return false;
    if (a.id === b.id) { say("Нельзя соединить нод сам с собой"); return false; }
    if (apd.p.type !== bpd.p.type) { say("Нельзя соединить поток выполнения с данными"); return false; }
    if (reachable(b.id, a.id)) { say("Связь создаст цикл — запрещено"); return false; }
    if (hasLink(outRef, inRef)) { say("Такая связь уже есть"); return false; }
    /* у входа может быть только одна входящая связь (и exec, и data) */
    for (let i = graph.links.length - 1; i >= 0; i--) {
      const l = graph.links[i];
      if (l.to.node === inRef.node && l.to.port === inRef.port) graph.links.splice(i, 1);
    }
    graph.links.push({ from: { node: outRef.node, port: outRef.port }, to: { node: inRef.node, port: inRef.port } });
    touch();
    return true;
  }

  function removeNode(id) {
    let found = -1;
    for (let i = 0; i < graph.nodes.length; i++) if (graph.nodes[i].id === id) { found = i; break; }
    if (found < 0) return false;
    const def = defOf(graph.nodes[found].type);
    graph.nodes.splice(found, 1);
    for (let i = graph.links.length - 1; i >= 0; i--) {
      const l = graph.links[i];
      if (l.from.node === id || l.to.node === id) graph.links.splice(i, 1);
    }
    if (selected === id) selected = null;
    selectedLink = -1;
    touch();
    render();
    say("Нод «" + (def ? def.title : id) + "» удалён");
    return true;
  }

  function addNode(type, x, y) {
    const def = defOf(type);
    if (!def) return null;
    const n = makeNode(type, x, y);
    graph.nodes.push(n);
    selected = n.id;
    selectedLink = -1;
    touch();
    render();
    say("Нод «" + def.title + "» добавлен");
    return n;
  }

  function clear() {
    graph.nodes.length = 0;
    graph.links.length = 0;
    selected = null;
    selectedLink = -1;
    seq = 0;
    render();
    touch();
  }

  function selectNode(id) {
    selected = id;
    selectedLink = -1;
    render();
  }

  /* ============================================================
     getGraph / setGraph / toJSON / fromJSON
     ============================================================ */
  function getGraph() { return graph; }

  function setGraph(data) {
    let src = data;
    if (typeof src === "string") {
      try { src = JSON.parse(src); } catch (e) { note("NodeEditor.setGraph: некорректный JSON — " + e.message); return false; }
    }
    if (!src || typeof src !== "object") return false;

    graph.nodes.length = 0;
    graph.links.length = 0;
    selected = null;
    selectedLink = -1;

    let maxSeq = 0;
    if (Array.isArray(src.nodes)) {
      for (const raw of src.nodes) {
        if (!raw || !defOf(raw.type)) continue;
        let id = (raw.id === undefined || raw.id === null) ? newId() : String(raw.id);
        if (nodeById(id)) id = newId();
        const m = /^n(\d+)$/.exec(id);
        if (m) maxSeq = Math.max(maxSeq, parseInt(m[1], 10));
        graph.nodes.push({
          id: id,
          type: raw.type,
          x: Number(raw.x) || 0,
          y: Number(raw.y) || 0,
          props: normalizeProps(defOf(raw.type), raw.props)
        });
      }
    }
    if (Array.isArray(src.links)) {
      for (const raw of src.links) {
        if (!raw || !raw.from || !raw.to) continue;
        const outRef = { node: String(raw.from.node), port: String(raw.from.port) };
        const inRef = { node: String(raw.to.node), port: String(raw.to.port) };
        const a = nodeById(outRef.node), b = nodeById(inRef.node);
        if (!a || !b || a.id === b.id) continue;
        const apd = portDef(defOf(a.type), outRef.port);
        const bpd = portDef(defOf(b.type), inRef.port);
        if (!apd || !bpd) continue;
        if (apd.dir !== "out" || bpd.dir !== "in") continue;
        if (apd.p.type !== bpd.p.type) continue;
        if (reachable(b.id, a.id)) continue;
        for (let i = graph.links.length - 1; i >= 0; i--) {
          const l = graph.links[i];
          if (l.to.node === inRef.node && l.to.port === inRef.port) graph.links.splice(i, 1);
        }
        graph.links.push({ from: outRef, to: inRef });
      }
    }
    seq = Math.max(seq, maxSeq);
    render();
    /* setGraph/fromJSON — тоже изменение графа для подписчиков.
       notify() напрямую: программная загрузка не помечает скетч грязным. */
    notify();
    return true;
  }

  function toJSON() { return JSON.stringify(graph, null, 2); }
  function fromJSON(obj) { return setGraph(obj); }

  /* ============================================================
     Генерация MicroPython
     ------------------------------------------------------------
     Двухпроходная схема: сначала генерируется тело (при этом в
     порядке первого использования собирается preamble), затем
     собирается итоговый файл: шапка + preamble + тело.
     ============================================================ */

  /* ---------- форматирование значений ---------- */
  function fmtNum(v) {
    const n = Number(v);
    if (!isFinite(n)) return "0";
    return Number.isInteger(n) ? String(n) : String(n);
  }

  /* Значение свойства как выражение Python */
  function propExpr(node, def, propId) {
    const p = def.props.find(x => x.id === propId);
    if (!p) return "None";
    const v = node.props[propId];
    if (p.kind === "number") return fmtNum(v);
    if (p.options && p.options.length === 2 && p.options[0] === "Истина") {
      return v === "Истина" ? "True" : "False";
    }
    return s(v, "None");
  }

  /* ---------- preamble ---------- */
  function newPre() {
    return { needNeo: false, needMap: false, items: [], keys: {} };
  }

  function preAdd(pre, key, lines) {
    if (pre.keys[key]) return;
    pre.keys[key] = 1;
    pre.items.push({ key: key, lines: lines });
  }

  /* Имя объекта ленты берём из первого neo_init (по умолчанию np) */
  function neoVar() {
    for (const n of graph.nodes) {
      if (n.type === "neo_init") return s(n.props.var, "np");
    }
    return "np";
  }

  function ensurePwm(pre, kind, pin, freq) {
    const varName = "_" + kind + "_" + pin;
    preAdd(pre, kind + ":" + pin, [varName + " = PWM(Pin(" + pin + "), freq=" + fmtNum(freq) + ")"]);
    return varName;
  }

  function ensureNeo(pre, pin, count, varName) {
    pre.needNeo = true;
    preAdd(pre, "neo:" + varName, [varName + " = neopixel.NeoPixel(Pin(" + pin + "), " + fmtNum(count) + ")"]);
    return varName;
  }

  /* ---------- разрешение data-выражений ---------- */
  /* Если во вход данных входит связь — берём выражение источника
     рекурсивно; если связи нет — значение свойства. */
  function dataIn(node, portId, ctx) {
    const l = linkInto(node.id, portId);
    if (l) return dataExpr(l.from.node, l.from.port, ctx, []);
    const def = defOf(node.type);
    const propId = def && def.dataProps ? def.dataProps[portId] : null;
    if (propId) return propExpr(node, def, propId);
    return "None";
  }

  function dataExpr(nodeId, portId, ctx, path) {
    const node = nodeById(nodeId);
    if (!node) return "None";
    if (path.length > MAX_DEPTH) return "None";
    if (path.indexOf(node.id) >= 0) return "None";
    const chain = path.concat([node.id]);
    const p = node.props;

    switch (node.type) {
      case "lit_num":
        return fmtNum(p.value);
      case "lit_bool":
        return p.value === "Истина" ? "True" : "False";
      case "var_get":
        return s(p.name, "x");
      case "adc_read":
        /* data-выход отдаёт уже прочитанное значение из переменной,
           а не повторное ADC(0).read(): лишнее чтение дало бы другое
           значение и нагружало бы АЦП на каждом использовании. */
        return s(p.var, "val");
      case "math_op": {
        const op = MATH_OPS[p.op] || "+";
        return "(" + dataIn(node, "a_in", ctx) + " " + op + " " + dataIn(node, "b_in", ctx) + ")";
      }
      case "compare": {
        const op = CMP_OPS[p.op] || "==";
        return "(" + dataIn(node, "a_in", ctx) + " " + op + " " + dataIn(node, "b_in", ctx) + ")";
      }
      case "logic": {
        const op = s(p.op, "И");
        if (op === "НЕ") return "(not " + dataIn(node, "a_in", ctx) + ")";
        const pyOp = op === "ИЛИ" ? " or " : " and ";
        return "(" + dataIn(node, "a_in", ctx) + pyOp + dataIn(node, "b_in", ctx) + ")";
      }
      case "map_range": {
        ctx.pre.needMap = true;
        return "_map(" + dataIn(node, "x_in", ctx) + ", " + fmtNum(p.in_min) + ", " +
          fmtNum(p.in_max) + ", " + fmtNum(p.out_min) + ", " + fmtNum(p.out_max) + ")";
      }
      default:
        return "None";
    }
  }

  /* Выражение условия для if/elif */
  function condOf(node, ctx) { return dataIn(node, "cond_in", ctx); }

  /* ---------- простые exec-ноды ---------- */
  function emitSimple(node, indent, out, ctx) {
    const p = node.props;
    const pre = ctx.pre;
    switch (node.type) {
      case "on_start":
        return;
      case "set_pin": {
        const pin = s(p.pin, "D4");
        const val = String(p.value) === "1" ? "1" : "0";
        out.push(pad(indent) + "Pin(" + pin + ", Pin.OUT).value(" + val + ")");
        return;
      }
      case "pwm_out": {
        const pin = s(p.pin, "D1");
        const v = ensurePwm(pre, "pwm", pin, p.freq);
        out.push(pad(indent) + v + ".duty(" + dataIn(node, "duty_in", ctx) + ")");
        return;
      }
      case "adc_read": {
        out.push(pad(indent) + s(p.var, "val") + " = ADC(0).read()");
        return;
      }
      case "delay": {
        out.push(pad(indent) + "time.sleep_ms(" + dataIn(node, "ms_in", ctx) + ")");
        return;
      }
      case "servo": {
        const pin = s(p.pin, "D1");
        const v = ensurePwm(pre, "servo", pin, 50);
        out.push(pad(indent) + v + ".duty(int(26 + 102 * " + dataIn(node, "angle_in", ctx) + " / 180))");
        return;
      }
      case "buzzer": {
        const pin = s(p.pin, "D5");
        const v = ensurePwm(pre, "buzz", pin, p.freq);
        out.push(pad(indent) + v + ".freq(" + dataIn(node, "freq_in", ctx) + ")");
        out.push(pad(indent) + v + ".duty(512)");
        out.push(pad(indent) + "time.sleep_ms(" + dataIn(node, "ms_in", ctx) + ")");
        out.push(pad(indent) + v + ".duty(0)");
        return;
      }
      case "neo_init": {
        const pin = s(p.pin, "D2");
        const v = ensureNeo(pre, pin, p.count, s(p.var, "np"));
        out.push(pad(indent) + "# лента " + v + " готова");
        return;
      }
      case "neo_set": {
        const v = neoVar();
        out.push(pad(indent) + v + "[" + dataIn(node, "index_in", ctx) + "] = (" +
          dataIn(node, "r_in", ctx) + ", " + dataIn(node, "g_in", ctx) + ", " + dataIn(node, "b_in", ctx) + ")");
        return;
      }
      case "neo_fill": {
        const v = neoVar();
        out.push(pad(indent) + v + ".fill((" +
          dataIn(node, "r_in", ctx) + ", " + dataIn(node, "g_in", ctx) + ", " + dataIn(node, "b_in", ctx) + "))");
        return;
      }
      case "neo_write": {
        out.push(pad(indent) + neoVar() + ".write()");
        return;
      }
      case "var_set": {
        out.push(pad(indent) + s(p.name, "x") + " = " + dataIn(node, "value_in", ctx));
        return;
      }
      case "print": {
        out.push(pad(indent) + "print(" + dataIn(node, "expr_in", ctx) + ")");
        return;
      }
      default:
        return;
    }
  }

  /* ---------- тело ветки ----------
     emptyLines — строки для пустой ветки (по умолчанию pass).
     Для forever передаётся пауза: пустой while True — тугой цикл. */
  function emitBody(firstNode, indent, out, ctx, path, emptyLines) {
    const body = [];
    if (firstNode) emitChain(firstNode, indent, body, ctx, path);
    if (!body.length) {
      const lines = emptyLines || ["pass"];
      for (const l of lines) out.push(pad(indent) + l);
    } else for (const line of body) out.push(line);
  }

  /* ---------- циклы ---------- */
  function emitForever(node, indent, out, ctx, path) {
    out.push(pad(indent) + "while True:");
    /* Пустое тело forever — тугой цикл: плата перестаёт отвечать по WebREPL
       и остановить её можно только физической перезагрузкой. Поэтому вместо
       pass генерируем короткую паузу. */
    emitBody(followExec(node, "body"), indent + 4, out, ctx, path, [
      "# пустой цикл: пауза, чтобы плата отвечала по WebREPL",
      "time.sleep_ms(10)"
    ]);
  }

  function emitRepeat(node, indent, out, ctx, path) {
    const times = Math.floor(Number(node.props.times));
    const n = isFinite(times) && times >= 0 ? times : 0;
    const name = "_i" + ctx.n++;
    out.push(pad(indent) + "for " + name + " in range(" + n + "):");
    emitBody(followExec(node, "body"), indent + 4, out, ctx, path);
    const after = followExec(node, "after");
    if (after) emitChain(after, indent, out, ctx, path);
  }

  /* ---------- if / elif / else цепочкой ---------- */
  function emitIf(node, indent, out, ctx, path) {
    out.push(pad(indent) + "if " + condOf(node, ctx) + ":");
    emitBody(followExec(node, "then"), indent + 4, out, ctx, path);

    let cur = followExec(node, "else");
    let guard = 0;
    while (cur && guard++ < 200) {
      if (cur.type === "elif_branch") {
        /* первым нодом в else-ветке стоит «Иначе если» — генерируем elif */
        out.push(pad(indent) + "elif " + condOf(cur, ctx) + ":");
        emitBody(followExec(cur, "then"), indent + 4, out, ctx, path);
        cur = followExec(cur, "else");
        continue;
      }
      if (cur.type === "else_branch") {
        out.push(pad(indent) + "else:");
        emitBody(followExec(cur, "body"), indent + 4, out, ctx, path);
        return;
      }
      /* обычный нод в else-ветке — это просто else */
      out.push(pad(indent) + "else:");
      emitBody(cur, indent + 4, out, ctx, path);
      return;
    }
  }

  /* elif/else вне цепочки «Если» */
  function emitOrphan(node, indent, out, ctx, path) {
    if (node.type === "elif_branch") {
      out.push(pad(indent) + "# «Иначе если» вне цепочки «Если» — сгенерировано как if");
      out.push(pad(indent) + "if " + condOf(node, ctx) + ":");
      emitBody(followExec(node, "then"), indent + 4, out, ctx, path);
      return;
    }
    out.push(pad(indent) + "# «Иначе» вне цепочки «Если»");
    out.push(pad(indent) + "if True:");
    emitBody(followExec(node, "body"), indent + 4, out, ctx, path);
  }

  /* ---------- линейная цепочка exec ---------- */
  function emitChain(start, indent, out, ctx, path) {
    let cur = start;
    let guard = 0;
    const chain = path.slice();
    while (cur && guard++ < 500) {
      if (chain.indexOf(cur.id) >= 0) {
        out.push(pad(indent) + "# разрыв цикла: нод " + cur.type + " уже был в этой ветке");
        return;
      }
      chain.push(cur.id);
      const t = cur.type;
      if (t === "forever") { emitForever(cur, indent, out, ctx, chain); return; }
      if (t === "repeat") { emitRepeat(cur, indent, out, ctx, chain); return; }
      if (t === "if_branch") { emitIf(cur, indent, out, ctx, chain); return; }
      if (t === "elif_branch" || t === "else_branch") { emitOrphan(cur, indent, out, ctx, chain); return; }
      emitSimple(cur, indent, out, ctx);
      cur = followExec(cur, "out");
    }
    if (guard >= 500) out.push(pad(indent) + "# предохранитель: слишком длинная цепочка нодов");
  }

  /* ---------- сборка файла ---------- */
  function generateCode() {
    const ctx = { pre: newPre(), n: 0 };

    let start = null;
    for (const n of graph.nodes) if (n.type === "on_start") { start = n; break; }

    const body = [];
    if (start) emitChain(start, 0, body, ctx, []);
    const pre = ctx.pre;

    const lines = [];
    lines.push("# Сгенерировано нодовым редактором NodeMCU Studio");
    lines.push("from machine import Pin, PWM, ADC");
    lines.push("import time");
    if (pre.needNeo) lines.push("import neopixel");
    lines.push("");
    lines.push("# Обращение к пинам по надписям на плате NodeMCU");
    lines.push(PIN_CONSTS);

    if (pre.needMap) {
      lines.push("");
      for (const l of MAP_HELPER) lines.push(l);
    }
    if (pre.items.length) {
      lines.push("");
      for (const it of pre.items) for (const l of it.lines) lines.push(l);
    }

    lines.push("");
    if (!start) {
      lines.push("# Нет нода «При старте» — выполнять нечего.");
      return lines.join("\n") + "\n";
    }
    if (!body.length) lines.push("# Нод «При старте» пока ни с чем не связан.");
    else for (const line of body) lines.push(line);
    return lines.join("\n") + "\n";
  }

  /* ---------- предупреждения по графу ---------- */
  function validate() {
    const warns = [];
    let starts = 0;
    for (const n of graph.nodes) if (n.type === "on_start") starts++;
    if (starts === 0) warns.push("Нет нода «При старте» — код не сгенерируется.");
    if (starts > 1) warns.push("Нодов «При старте» больше одного — используется первый.");
    for (const n of graph.nodes) {
      const def = defOf(n.type);
      if (!def) continue;
      if (n.type !== "on_start" && def.inputs.some(p => p.type === "exec")) {
        const hasIn = graph.links.some(l => l.to.node === n.id && l.to.port === "in");
        if (!hasIn) warns.push("Нод «" + def.title + "» не подключён ко входу.");
      }
      for (const p of def.outputs) {
        if (p.type !== "exec") continue;
        const cnt = graph.links.filter(l => l.from.node === n.id && l.from.port === p.id).length;
        if (cnt > 1) warns.push("Из выхода «" + p.label + "» нода «" + def.title + "» идёт " + cnt + " связи — в код попадёт только первая.");
      }
    }
    return warns;
  }

  /* ============================================================
     SVG-построение
     ============================================================ */
  function el(tag, attrs, parent) {
    const e = document.createElementNS(SVG_NS, tag);
    if (attrs) for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  function hEl(tag, cls, parent) {
    const e = document.createElementNS(XHTML_NS, tag);
    if (cls) e.setAttribute("class", cls);
    if (parent) parent.appendChild(e);
    return e;
  }

  function applyView() {
    if (!world) return;
    world.setAttribute("transform", "translate(" + view.x + "," + view.y + ") scale(" + view.k + ")");
    if (zoomEl) zoomEl.textContent = Math.round(view.k * 100) + "%";
  }

  function toGraph(clientX, clientY) {
    const r = root.getBoundingClientRect();
    return {
      x: (clientX - r.left - view.x) / view.k,
      y: (clientY - r.top - view.y) / view.k
    };
  }

  function headPath() {
    const r = 7;
    return "M0," + HEAD_H + " V" + r + " Q0,0 " + r + ",0 H" + (NODE_W - r) +
      " Q" + NODE_W + ",0 " + NODE_W + "," + r + " V" + HEAD_H + " Z";
  }

  function curve(a, b) {
    const dx = Math.max(45, Math.abs(b.x - a.x) * 0.55);
    return "M" + a.x + "," + a.y +
      " C" + (a.x + dx) + "," + a.y + " " + (b.x - dx) + "," + b.y + " " + b.x + "," + b.y;
  }

  function linkType(l) {
    const n = nodeById(l.from.node);
    if (!n) return "exec";
    const d = defOf(n.type);
    const pd = d ? portDef(d, l.from.port) : null;
    return pd ? pd.p.type : "exec";
  }

  function renderLink(l, i) {
    const a = portPos(l.from), b = portPos(l.to);
    if (!a || !b) return;
    const d = curve(a, b);
    const kind = linkType(l) === "data" ? " data" : " exec";
    el("path", { class: "nlink-hit", d: d, "data-i": i }, linkLayer);
    el("path", { class: "nlink" + kind + (selectedLink === i ? " sel" : ""), d: d }, linkLayer);
  }

  function drawPort(g, node, port, px, py, dir) {
    const cls = "port " + (port.type === "exec" ? "port-exec" : "port-data") + " " + dir;
    /* Невидимая зона попадания: палец крупнее порта. Класс "port"
       обязателен — по нему ищет closestEl при начале связи.
       Включается только в @media (pointer: coarse), поэтому на мыши
       поведение не меняется; r=11 при шаге строк 22 соседей не перекрывает. */
    el("circle", { class: "port port-hit", cx: px, cy: py, r: PORT_HIT_R,
      "data-node": node.id, "data-port": port.id,
      "data-dir": dir, "data-type": port.type }, g);

    let vis;
    if (port.type === "exec") {
      /* белый треугольник — направление потока вправо */
      const d = "M" + (px - PORT_R) + "," + (py - 5.5) + " L" + (px + PORT_R) + "," + py +
        " L" + (px - PORT_R) + "," + (py + 5.5) + " Z";
      vis = el("path", { class: cls, d: d,
        "data-node": node.id, "data-port": port.id,
        "data-dir": dir, "data-type": port.type }, g);
    } else {
      /* цветной кружок — данные */
      vis = el("circle", { class: cls, cx: px, cy: py, r: 4.5,
        "data-node": node.id, "data-port": port.id,
        "data-dir": dir, "data-type": port.type }, g);
    }
    /* Видимую фигуру НЕ трогаем: на мыши события должны попадать
       в неё как раньше. Зона попадания лежит ниже неё и включается
       только в @media (pointer: coarse). */
    return vis;
  }

  /* Свойства нода: select / number / text / checkbox */
  function renderProps(g, node, def) {
    if (!def.props.length) return;
    const top = propsTop(def);
    for (let i = 0; i < def.props.length; i++) {
      const p = def.props[i];
      const fo = el("foreignObject", {
        class: "node-prop-fo", x: PAD_X, y: top + i * PROP_H,
        width: NODE_W - PAD_X * 2, height: PROP_H - 4
      }, g);
      const box = hEl("div", "node-prop", fo);
      const label = hEl("span", "node-prop-label", box);
      label.textContent = p.label;

      let ctl;
      if (p.kind === "select") {
        ctl = hEl("select", null, box);
        for (const o of (p.options || [])) {
          const op = hEl("option", null, ctl);
          op.setAttribute("value", String(o));
          op.textContent = String(o);
        }
      } else if (p.kind === "checkbox") {
        ctl = hEl("input", null, box);
        ctl.setAttribute("type", "checkbox");
        ctl.checked = !!node.props[p.id];
      } else {
        ctl = hEl("input", null, box);
        ctl.setAttribute("type", p.kind === "number" ? "number" : "text");
        if (p.min !== undefined) ctl.setAttribute("min", String(p.min));
        if (p.max !== undefined) ctl.setAttribute("max", String(p.max));
        if (p.step !== undefined) ctl.setAttribute("step", String(p.step));
      }
      if (p.kind !== "checkbox") {
        const cur = node.props[p.id];
        ctl.value = cur === undefined || cur === null ? "" : String(cur);
      }

      const apply = () => {
        let next;
        if (p.kind === "checkbox") next = !!ctl.checked;
        else if (p.kind === "number") {
          const raw = ctl.value;
          const num2 = Number(raw);
          next = (raw === "" || !isFinite(num2)) ? p.default : num2;
        } else {
          next = String(ctl.value);
        }
        if (next === node.props[p.id]) return; /* значение не изменилось */
        node.props[p.id] = next;
        touch();
      };
      ctl.addEventListener("input", apply);
      ctl.addEventListener("change", () => { apply(); render(); });
      /* Поле свойства не должно начинать перетаскивание нода.
         pointerdown (а не mousedown) — иначе на сенсоре поле
         не получит фокус и его нельзя будет отредактировать. */
      const keepProp = ev => { ev.stopPropagation(); };
      ctl.addEventListener("pointerdown", keepProp);
      ctl.addEventListener("mousedown", keepProp);
      ctl.addEventListener("dblclick", keepProp);
      ctl.addEventListener("pointerup", keepProp);
      /* само поле свойств — тоже не тащим нод */
      fo.addEventListener("pointerdown", keepProp);
      fo.appendChild(box);
    }
  }

  function renderNode(node) {
    const def = defOf(node.type);
    if (!def) return;
    const h = nodeHeight(def);
    const g = el("g", {
      class: "node" + (selected === node.id ? " sel" : ""),
      "data-id": node.id,
      transform: "translate(" + node.x + "," + node.y + ")"
    }, nodeLayer);
    g.style.setProperty("--node-color", def.color);

    el("rect", { class: "node-body", x: 0, y: 0, width: NODE_W, height: h, rx: 7, ry: 7 }, g);
    el("path", { class: "node-head", d: headPath() }, g);

    const title = el("text", { class: "node-title", x: PAD_X, y: HEAD_H / 2 }, g);
    title.textContent = def.title;

    for (let i = 0; i < def.inputs.length; i++) {
      const p = def.inputs[i];
      const py = HEAD_H + 4 + ROW_H * i + ROW_H / 2;
      drawPort(g, node, p, 0, py, "in");
      const lb = el("text", { class: "port-label in", x: 12, y: py }, g);
      lb.textContent = p.label;
    }
    for (let i = 0; i < def.outputs.length; i++) {
      const p = def.outputs[i];
      const py = HEAD_H + 4 + ROW_H * i + ROW_H / 2;
      drawPort(g, node, p, NODE_W, py, "out");
      const lb = el("text", { class: "port-label out", x: NODE_W - 12, y: py }, g);
      lb.textContent = p.label;
    }
    renderProps(g, node, def);
  }

  function render() {
    if (!svg) return;
    linkLayer.textContent = "";
    nodeLayer.textContent = "";
    for (let i = 0; i < graph.links.length; i++) renderLink(graph.links[i], i);
    for (const n of graph.nodes) renderNode(n);
  }

  /* Лёгкое обновление при перетаскивании: двигаем только сам нод и связи */
  function moveNodeVisual(id) {
    if (!nodeLayer) return;
    const n = nodeById(id);
    if (!n) return;
    const g = nodeLayer.querySelector('[data-id="' + id + '"]');
    if (g) g.setAttribute("transform", "translate(" + n.x + "," + n.y + ")");
    linkLayer.textContent = "";
    for (let i = 0; i < graph.links.length; i++) renderLink(graph.links[i], i);
  }

  /* ============================================================
     Взаимодействие: Pointer Events (мышь + палец)
     ------------------------------------------------------------
     Один палец по пустому месту — панорамирование, по ноде —
     перетаскивание, от порта — создание связи. Два пальца —
     пинч-зум вокруг средней точки и панорамирование по её
     движению. Долгое нажатие по пустому месту — меню нода.
     Мышь на десктопе сохранена полностью: средняя кнопка и
     пробел+ЛКМ — панорамирование, колесо — зум, двойной клик —
     меню, ЛКМ по пустому месту — снятие выделения.
     ============================================================ */
  function hideTemp() { if (tempPath) tempPath.style.opacity = "0"; }

  /* Активные касания: pointerId -> последняя позиция.
     Пока в карте два указателя — идёт пинч, одиночные жесты
     в это время не обрабатываются. */
  const pointers = new Map();
  let activePointerId = null;
  let pinch = null;
  let longTimer = null;

  const TAP_MOVE = 8;    /* сдвиг, после которого жест уже не тап, px */
  const TAP_TIME = 400;  /* максимальная длительность тапа, мс        */
  const LONG_PRESS = 600;/* долгое нажатие -> меню, мс                */

  function isTouchLike(e) { return e.pointerType === "touch" || e.pointerType === "pen"; }
  function nowMs() { return Date.now(); }
  function dist2(a, b) { const dx = a.x - b.x, dy = a.y - b.y; return Math.sqrt(dx * dx + dy * dy); }

  /* Захват указателя: на синтетических событиях может бросить */
  function capturePointer(e) {
    try { if (root && root.setPointerCapture) root.setPointerCapture(e.pointerId); } catch (err) { }
  }
  function releasePointer(e) {
    try { if (root && root.releasePointerCapture) root.releasePointerCapture(e.pointerId); } catch (err) { }
  }

  function clearLongPress() {
    if (longTimer !== null) { clearTimeout(longTimer); longTimer = null; }
  }

  /* Долгое нажатие по ПУСТОМУ месту: если палец не сдвинулся
     больше порога тапа — открываем меню добавления нода. */
  function armLongPress(clientX, clientY) {
    clearLongPress();
    longTimer = setTimeout(function () {
      longTimer = null;
      if (!drag || drag.kind !== "pan" || drag.moved) return;
      drag = null;
      if (root) root.classList.remove("panning");
      const gp = toGraph(clientX, clientY);
      openMenu(clientX, clientY, gp.x, gp.y);
    }, LONG_PRESS);
  }

  function panDrag() { return { kind: "pan", vx: view.x, vy: view.y }; }

  function startDrag(d, e) {
    d.pointerId = e.pointerId;
    d.startX = e.clientX;
    d.startY = e.clientY;
    d.startTime = nowMs();
    d.moved = false;
    drag = d;
    return d;
  }

  /* Дополняет drag, созданный startLink(), полями жеста */
  function attachGesture(e) {
    if (!drag) return;
    drag.pointerId = e.pointerId;
    drag.startX = e.clientX;
    drag.startY = e.clientY;
    drag.startTime = nowMs();
    drag.moved = false;
  }

  function clearPan() { if (root) root.classList.remove("panning"); }

  function deselect() {
    selected = null;
    selectedLink = -1;
    render();
  }

  function updateTemp(clientX, clientY) {
    if (!tempPath || !drag) return;
    const a = portPos({ node: drag.fromNode, port: drag.fromPort });
    if (!a) return;
    let b = toGraph(clientX, clientY);
    const under = document.elementFromPoint(clientX, clientY);
    const portEl = under ? closestEl(under, ".port") : null;
    if (portEl) {
      const bp = portPos({ node: portEl.getAttribute("data-node"), port: portEl.getAttribute("data-port") });
      if (bp) b = bp;
    }
    tempPath.setAttribute("d", drag.fromDir === "out" ? curve(a, b) : curve(b, a));
    tempPath.style.opacity = "1";
  }

  function startLink(portEl) {
    const dir = portEl.getAttribute("data-dir");
    const type = portEl.getAttribute("data-type");
    const nodeId = portEl.getAttribute("data-node");
    const portId = portEl.getAttribute("data-port");
    if (dir === "in") {
      /* тянем от входа: если связь есть — отцепляем и продолжаем от источника.
         Отцепка — промежуточный шаг жеста: уведомление подавляем. */
      const l = linkInto(nodeId, portId);
      if (l) {
        const from = l.from;
        suppressNotify++;
        const i = graph.links.indexOf(l);
        if (i >= 0) graph.links.splice(i, 1);
        touch();
        suppressNotify--;
        render();
        drag = { kind: "link", fromNode: from.node, fromPort: from.port, fromDir: "out", type: type, detached: true };
        return;
      }
      drag = { kind: "link", fromNode: nodeId, fromPort: portId, fromDir: "in", type: type };
      return;
    }
    drag = { kind: "link", fromNode: nodeId, fromPort: portId, fromDir: "out", type: type };
  }

  function finishLink(clientX, clientY) {
    const d = drag;
    drag = null;
    hideTemp();
    /* Если связь была отцеплена, а новая не создалась — изменение всё равно
       состоялось, поэтому уведомляем один раз вручную. */
    const finish = () => { if (d && d.detached) notify(); render(); };
    if (!d) { render(); return; }
    const under = document.elementFromPoint(clientX, clientY);
    const target = under ? closestEl(under, ".port") : null;
    if (!target) { finish(); return; }
    const tn = target.getAttribute("data-node");
    const tp = target.getAttribute("data-port");
    const td = target.getAttribute("data-dir");
    let outRef, inRef;
    if (d.fromDir === "out" && td === "in") {
      outRef = { node: d.fromNode, port: d.fromPort };
      inRef = { node: tn, port: tp };
    } else if (d.fromDir === "in" && td === "out") {
      outRef = { node: tn, port: tp };
      inRef = { node: d.fromNode, port: d.fromPort };
    } else {
      say("Соединять можно только выход со входом");
      finish();
      return;
    }
    if (tryLink(outRef, inRef)) {
      say("Связь создана");
      render();
      return;
    }
    finish();
  }

  /* ---------- пинч-зум двумя пальцами ---------- */
  function startPinch() {
    clearLongPress();
    /* если в момент второго касания тянули нод — фиксируем его позицию */
    if (drag && drag.kind === "node") {
      const n = nodeById(drag.id);
      if (n) { n.x = snap(n.x); n.y = snap(n.y); if (drag.moved) touch("layout"); }
    }
    if (drag && drag.kind === "link") hideTemp();
    drag = null;
    clearPan();
    const ids = Array.from(pointers.keys());
    if (ids.length < 2) return;
    const a = pointers.get(ids[0]), b = pointers.get(ids[1]);
    pinch = {
      a: ids[0], b: ids[1],
      d0: Math.max(1, dist2(a, b)),
      k0: view.k,
      cx0: (a.x + b.x) / 2, cy0: (a.y + b.y) / 2,
      vx0: view.x, vy0: view.y
    };
    render();
  }

  function updatePinch() {
    if (!pinch) return;
    const a = pointers.get(pinch.a), b = pointers.get(pinch.b);
    if (!a || !b) return;
    const d = Math.max(1, dist2(a, b));
    const k2 = clamp(pinch.k0 * (d / pinch.d0), MIN_K, MAX_K);
    const r = root.getBoundingClientRect();
    const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
    /* точка графа под начальной серединой остаётся под текущей серединой:
       это даёт и зум, и панорамирование одним жестом */
    const gx = (pinch.cx0 - r.left - pinch.vx0) / pinch.k0;
    const gy = (pinch.cy0 - r.top - pinch.vy0) / pinch.k0;
    view.k = k2;
    view.x = (cx - r.left) - gx * k2;
    view.y = (cy - r.top) - gy * k2;
    applyView();
  }

  function endPinch() { pinch = null; }

  /* ---------- pointerdown ---------- */
  function onPointerDown(e) {
    if (!root || !root.contains(e.target)) { if (menuEl) closeMenu(); return; }
    if (menuEl && !menuEl.contains(e.target)) closeMenu();

    /* Поля свойств нода (foreignObject) не перехватываем: иначе поле
       не получит фокус и с сенсора его не отредактировать. */
    if (closestEl(e.target, ".node-prop")) return;
    /* правая кнопка мыши нас не интересует */
    if (e.pointerType === "mouse" && e.button === 2) return;

    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });

    /* ВТОРОЙ палец — пинч-зум (одиночный жест отменяется) */
    if (pointers.size === 2) {
      e.preventDefault();
      capturePointer(e);
      startPinch();
      return;
    }
    if (pointers.size > 2) return;

    activePointerId = e.pointerId;
    const touch = isTouchLike(e);

    /* --- мышь: средняя кнопка или пробел+ЛКМ — панорамирование --- */
    if (e.pointerType === "mouse" && (e.button === 1 || (e.button === 0 && spaceDown))) {
      e.preventDefault();
      capturePointer(e);
      startDrag(panDrag(), e);
      if (root) root.classList.add("panning");
      return;
    }
    if (e.pointerType === "mouse" && e.button !== 0) {
      pointers.delete(e.pointerId);
      return;
    }

    /* --- порт: создание связи --- */
    const portEl = closestEl(e.target, ".port");
    if (portEl) {
      e.preventDefault();
      capturePointer(e);
      startLink(portEl);
      attachGesture(e);
      return;
    }

    /* --- связь: выделение --- */
    const linkEl = closestEl(e.target, ".nlink-hit");
    if (linkEl) {
      selectedLink = parseInt(linkEl.getAttribute("data-i"), 10);
      selected = null;
      render();
      return;
    }

    /* --- нода: перетаскивание --- */
    const nodeEl = closestEl(e.target, ".node");
    if (nodeEl) {
      e.preventDefault();
      capturePointer(e);
      const id = nodeEl.getAttribute("data-id");
      const n = nodeById(id);
      if (!n) return;
      const gp = toGraph(e.clientX, e.clientY);
      selected = id;
      selectedLink = -1;
      startDrag({ kind: "node", id: id, dx: gp.x - n.x, dy: gp.y - n.y }, e);
      nodeEl.classList.add("dragging");
      nodeEl.classList.add("sel");
      return;
    }

    /* --- пустое место --- */
    if (touch) {
      /* палец по пустому месту — панорамирование холста */
      e.preventDefault();
      capturePointer(e);
      startDrag(panDrag(), e);
      if (root) root.classList.add("panning");
      armLongPress(e.clientX, e.clientY);
      return;
    }
    /* мышь по пустому месту — снять выделение (как было) */
    deselect();
  }

  /* ---------- pointermove ---------- */
  function onPointerMove(e) {
    const p = pointers.get(e.pointerId);
    if (p) { p.x = e.clientX; p.y = e.clientY; }

    if (pinch) { updatePinch(); return; }
    if (!drag || e.pointerId !== drag.pointerId) return;

    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.moved && (Math.abs(dx) > TAP_MOVE || Math.abs(dy) > TAP_MOVE)) {
      drag.moved = true;
      clearLongPress(); /* палец поехал — меню уже не открываем */
    }

    if (drag.kind === "pan") {
      view.x = drag.vx + dx;
      view.y = drag.vy + dy;
      applyView();
      return;
    }
    if (drag.kind === "node") {
      const n = nodeById(drag.id);
      if (!n) return;
      const gp = toGraph(e.clientX, e.clientY);
      n.x = gp.x - drag.dx;
      n.y = gp.y - drag.dy;
      moveNodeVisual(drag.id);
      return;
    }
    if (drag.kind === "link") updateTemp(e.clientX, e.clientY);
  }

  /* ---------- pointerup ---------- */
  function onPointerUp(e) {
    pointers.delete(e.pointerId);
    releasePointer(e);

    if (pinch) {
      if (e.pointerId === pinch.a || e.pointerId === pinch.b) {
        endPinch();
        /* оставшийся палец продолжаем как панорамирование */
        const rest = Array.from(pointers.keys());
        if (rest.length === 1) {
          const id = rest[0];
          const q = pointers.get(id);
          const fake = { pointerId: id, clientX: q.x, clientY: q.y, pointerType: q.type };
          startDrag(panDrag(), fake);
          if (root) root.classList.add("panning");
        }
      }
      return;
    }

    if (!drag || e.pointerId !== drag.pointerId) return;
    clearLongPress();
    const d = drag;
    drag = null;

    if (d.kind === "pan") {
      clearPan();
      /* тап пальцем по пустому месту — снять выделение */
      if (!d.moved && d.startTime && nowMs() - d.startTime < TAP_TIME) deselect();
      return;
    }
    if (d.kind === "node") {
      const n = nodeById(d.id);
      if (n) {
        n.x = snap(n.x);
        n.y = snap(n.y);
        /* координаты изменились — скрипт пересобирать не нужно */
        if (d.moved) touch("layout");
      }
      render();
      return;
    }
    if (d.kind === "link") {
      if (d.moved || d.detached) finishLink(e.clientX, e.clientY);
      else { hideTemp(); render(); }
    }
  }

  /* ---------- pointercancel ---------- */
  function onPointerCancel(e) {
    pointers.delete(e.pointerId);
    clearLongPress();
    if (pinch) { endPinch(); return; }
    if (!drag || e.pointerId !== drag.pointerId) return;
    const d = drag;
    drag = null;
    clearPan();
    if (d.kind === "link") hideTemp();
    if (d.kind === "node") render();
  }

  function onWheel(e) {
    if (!root) return;
    e.preventDefault();
    const r = root.getBoundingClientRect();
    const mx = e.clientX - r.left, my = e.clientY - r.top;
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    const k2 = clamp(view.k * factor, MIN_K, MAX_K);
    if (k2 === view.k) return;
    view.x = mx - (mx - view.x) * (k2 / view.k);
    view.y = my - (my - view.y) * (k2 / view.k);
    view.k = k2;
    applyView();
  }

  function onDblClick(e) {
    if (!root || !root.contains(e.target)) return;
    if (closestEl(e.target, ".node") || closestEl(e.target, ".nlink-hit") || closestEl(e.target, ".node-menu")) return;
    const gp = toGraph(e.clientX, e.clientY);
    openMenu(e.clientX, e.clientY, gp.x, gp.y);
  }

  /* Системное меню на холсте не нужно: на Android долгое нажатие
     открывало бы его вместо меню добавления нода, а pointerup
     мог бы не прийти вовсе. В полях свойств меню оставляем —
     оттуда удобно вставлять текст. */
  function onContextMenu(e) {
    if (closestEl(e.target, ".node-prop")) return;
    if (menuEl && menuEl.contains(e.target)) return;
    e.preventDefault();
  }

  function onKeyDown(e) {
    const t = e.target;
    if (t && (t.tagName === "INPUT" || t.tagName === "SELECT" || t.tagName === "TEXTAREA")) return;
    if (e.code === "Space") { spaceDown = true; if (root) root.classList.add("space"); }
    if (e.key === "Delete" || e.key === "Backspace") {
      if (selectedLink >= 0 && selectedLink < graph.links.length) {
        graph.links.splice(selectedLink, 1);
        selectedLink = -1;
        touch();
        render();
        say("Связь удалена");
        e.preventDefault();
        return;
      }
      if (selected) {
        removeNode(selected);
        e.preventDefault();
      }
    }
  }

  function onKeyUp(e) {
    if (e.code === "Space") { spaceDown = false; if (root) root.classList.remove("space"); }
  }

  /* Сброс жестов при потере фокуса окном */
  function onBlur() {
    spaceDown = false;
    clearLongPress();
    pointers.clear();
    endPinch();
    if (drag) { drag = null; hideTemp(); clearPan(); render(); }
    if (root) root.classList.remove("space");
  }

  /* ============================================================
     Контекстное меню добавления нода
     ============================================================ */
  function closeMenu() {
    if (menuEl && menuEl.parentNode) menuEl.parentNode.removeChild(menuEl);
    menuEl = null;
  }

  function openMenu(clientX, clientY, gx, gy) {
    closeMenu();
    const m = document.createElement("div");
    m.className = "node-menu";
    const head = document.createElement("div");
    head.className = "node-menu-title";
    head.textContent = "Добавить нод";
    m.appendChild(head);
    const list = document.createElement("div");
    list.className = "node-menu-list";
    for (const type of NODE_ORDER) {
      const def = NODE_DEFS[type];
      const b = document.createElement("button");
      b.className = "node-menu-item";
      b.style.setProperty("--node-color", def.color);
      b.textContent = def.title;
      b.addEventListener("click", () => { closeMenu(); addNode(type, gx, gy); });
      list.appendChild(b);
    }
    m.appendChild(list);
    document.body.appendChild(m);
    const r = m.getBoundingClientRect();
    m.style.left = Math.max(8, Math.min(clientX, window.innerWidth - r.width - 8)) + "px";
    m.style.top = Math.max(8, Math.min(clientY, window.innerHeight - r.height - 8)) + "px";
    menuEl = m;
  }

  /* ============================================================
     mount / destroy
     ============================================================ */
  function buildHud() {
    hud = document.createElement("div");
    hud.className = "nodes-hud";
    const legend = document.createElement("span");
    legend.className = "nodes-legend";
    const tri = document.createElement("i");
    tri.className = "legend-exec";
    legend.appendChild(tri);
    const t1 = document.createElement("em");
    t1.textContent = "поток";
    legend.appendChild(t1);
    const dot = document.createElement("i");
    dot.className = "legend-data";
    legend.appendChild(dot);
    const t2 = document.createElement("em");
    t2.textContent = "данные";
    legend.appendChild(t2);
    hud.appendChild(legend);
    const z = document.createElement("span");
    z.className = "nodes-zoom";
    zoomEl = z;
    hud.appendChild(z);
    const hint = document.createElement("span");
    hint.className = "nodes-hint";
    hint.textContent = "Двойной клик — добавить нод · колесо — зум · пробел/средняя кнопка — панорама · Delete — удалить";
    hud.appendChild(hint);
    root.appendChild(hud);
  }

  function mount(container) {
    let host = container;
    if (typeof host === "string") host = document.getElementById(host);
    if (!host) { note("NodeEditor.mount: контейнер не найден"); return null; }
    if (root === host) return api;
    destroy();

    root = host;
    root.classList.add("nodes-root");
    root.innerHTML = "";

    svg = el("svg", { class: "nodes-svg" }, root);
    const defs = el("defs", null, svg);
    const pattern = el("pattern", {
      id: "nodeGrid", width: GRID * 2, height: GRID * 2, patternUnits: "userSpaceOnUse"
    }, defs);
    el("path", { class: "grid-line", d: "M" + (GRID * 2) + ",0 L0,0 L0," + (GRID * 2) }, pattern);
    el("rect", { class: "grid-fill", x: 0, y: 0, width: "100%", height: "100%", fill: "url(#nodeGrid)" }, svg);

    world = el("g", { class: "nodes-world" }, svg);
    linkLayer = el("g", { class: "nodes-links" }, world);
    tempLayer = el("g", { class: "nodes-temp" }, world);
    tempPath = el("path", { class: "nlink-temp", d: "", style: "opacity:0" }, tempLayer);
    nodeLayer = el("g", { class: "nodes-nodes" }, world);

    buildHud();

    /* Pointer Events покрывают мышь, палец и стилус одним потоком.
       pointercancel обязателен: система может забрать жест
       (например, свайп от края экрана на Android). */
    on(root, "pointerdown", onPointerDown);
    on(root, "dblclick", onDblClick);
    on(root, "wheel", onWheel, { passive: false });
    on(document, "pointermove", onPointerMove);
    on(document, "pointerup", onPointerUp);
    on(document, "pointercancel", onPointerCancel);
    on(document, "keydown", onKeyDown);
    on(document, "keyup", onKeyUp);
    on(window, "blur", onBlur);
    /* Системное меню по долгому нажатию на Android глушит pointerup,
       поэтому на холсте его подавляем. */
    on(root, "contextmenu", onContextMenu);

    applyView();
    render();
    return api;
  }

  function destroy() {
    offAll();
    closeMenu();
    if (root) {
      root.classList.remove("nodes-root", "panning", "space");
      root.innerHTML = "";
    }
    root = null; svg = null; world = null; linkLayer = null;
    tempLayer = null; nodeLayer = null; tempPath = null;
    hud = null; zoomEl = null; menuEl = null;
    drag = null; spaceDown = false;
    clearLongPress();
    pointers.clear();
    activePointerId = null;
    pinch = null;
  }

  /* ============================================================
     Демо-граф: мигание D4, 1 Гц
     on_start → forever → set_pin(D4,"0") → delay(500)
              → set_pin(D4,"1") → delay(500)
     ============================================================ */
  function demoGraph() {
    return {
      nodes: [
        { id: "n1", type: "on_start", x: 64, y: 144, props: {} },
        { id: "n2", type: "forever", x: 320, y: 144, props: {} },
        { id: "n3", type: "set_pin", x: 576, y: 96, props: { pin: "D4", value: "0" } },
        { id: "n4", type: "delay", x: 832, y: 112, props: { ms: 500 } },
        { id: "n5", type: "set_pin", x: 1088, y: 96, props: { pin: "D4", value: "1" } },
        { id: "n6", type: "delay", x: 1344, y: 112, props: { ms: 500 } }
      ],
      links: [
        { from: { node: "n1", port: "out" }, to: { node: "n2", port: "in" } },
        { from: { node: "n2", port: "body" }, to: { node: "n3", port: "in" } },
        { from: { node: "n3", port: "out" }, to: { node: "n4", port: "in" } },
        { from: { node: "n4", port: "out" }, to: { node: "n5", port: "in" } },
        { from: { node: "n5", port: "out" }, to: { node: "n6", port: "in" } }
      ]
    };
  }

  /* ============================================================
     Публичный API
     ============================================================ */
  const api = {
    NODE_DEFS: NODE_DEFS,
    NODE_ORDER: NODE_ORDER,
    NODE_W: NODE_W,
    HEAD_H: HEAD_H,
    mount: mount,
    destroy: destroy,
    getGraph: getGraph,
    setGraph: setGraph,
    toJSON: toJSON,
    fromJSON: fromJSON,
    generateCode: generateCode,
    validate: validate,
    onChange: onChange,
    addNode: addNode,
    removeNode: removeNode,
    clear: clear,
    select: selectNode,
    demoGraph: demoGraph,
    get zoom() { return view.k; },
    set zoom(v) {
      view.k = clamp(Number(v) || 1, MIN_K, MAX_K);
      applyView();
    },
    get offset() { return { x: view.x, y: view.y }; }
  };

  return api;
})();

/* Доступ из консоли и из других классических скриптов */
if (typeof window !== "undefined") window.NodeEditor = NodeEditor;
if (typeof globalThis !== "undefined") globalThis.NodeEditor = NodeEditor;
