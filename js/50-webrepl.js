"use strict";
/* WebREPL: подключение, прерывание, перезагрузка, передача, запуск, заливка
   Источник: index.html, разделён на модули
*/

const WEBREPL_PORT = 8266;
const BASE_IP = WEBREPL_IP;

/* Название платы: имя точки доступа, к которой подключён компьютер.
   Пока плата не назвалась — подставляем сам адрес. */
const BOARD_NAME_KEY = "nodemcu-studio-board-name";

/* Имя платы удаётся прочитать только через REPL, а REPL не обслуживает
   команды, пока на плате выполняется пользовательский скрипт (main.py с
   бесконечным циклом). Поэтому найденное имя запоминаем: при следующем
   подключении оно подставляется сразу, не дожидаясь опроса. Ключ привязан
   к адресу платы, чтобы имя одной платы не «переехало» на другую. */
function loadBoardName() {
  try {
    const d = JSON.parse(store.get(BOARD_NAME_KEY) || "null");
    if (d && d.ip === BASE_IP && typeof d.name === "string") return d.name;
  } catch (e) {}
  return "";
}

function saveBoardName(name) {
  try {
    store.set(BOARD_NAME_KEY, JSON.stringify({ ip: BASE_IP, name: name }));
  } catch (e) {}
}

let boardName = loadBoardName();

function boardLabel() {
  return boardName || BASE_IP;
}

function setConnUI(on) {
  if (on) {
    $("connDot").className = "dot on";
    $("connText").textContent = boardLabel();
    $("stConn").textContent = boardLabel();
    $("connectBtn").textContent = "Отключить";
    document.title = boardLabel() + " — NodeMCU Studio";
  } else {
    $("connDot").className = "dot";
    $("connText").textContent = "Offline";
    $("stConn").textContent = "нет";
    $("connectBtn").textContent = "Подключить";
    document.title = "NodeMCU Studio — среда программирования ESP8266";
  }
}

/* Блокировка кнопок на время длинной операции, чтобы не слали команды внахлёст.
   Терминал и «Копировать»/«Сохранить»/«Очистить» намеренно не блокируются:
   журнал нужно читать и выгружать именно во время операции. */
function setBusy(on, hint) {
  state.busy = !!on;
  ["runBtn", "sendBtn", "connectBtn", "sketchSaveBtn", "sketchLoadBtn", "clearBtn"].forEach(id => {
    const el = $(id);
    if (el) el.disabled = !!on;
  });
  document.body.classList.toggle("busy", !!on);
  if (on && hint) log("info", hint);
}

/* ============================================================
   Имя платы
   ============================================================ */

/* Имя точки доступа: сначала из баннера WebREPL, если он попал в буфер. */
function noteBoardName(d) {
  const m = /(?:Wi-?Fi|SSID)\s*[:=]\s*([^\r\n]+)/i.exec(d);
  if (!m) return;
  const n = m[1].trim();
  if (n && n !== boardName) {
    boardName = n;
    saveBoardName(n);
    if (state.connected) setConnUI(true);
  }
}

/* Надёжный способ: спросить у самой платы имя её точки доступа.
   Пока идёт опрос, эхо в терминал не выводим — это служебная строка.

   Важно: REPL не выполняет команды, пока на плате крутится
   пользовательский скрипт (а main.py после перезагрузки стартует сам).
   В этом случае ответа не будет вовсе — это не ошибка, поэтому опрос
   молча заканчивается по таймауту, а имя подхватывается позже, в момент
   когда REPL свободен (см. вызовы после interrupt() и noteRunFinished()). */
async function detectBoardName() {
  if (!state.connected) return false;
  state.quiet = true;
  rxReset();
  let found = false;
  const cmd = "print('NMSBOARD', __import__('network').WLAN(__import__('network').AP_IF).config('essid'))\r";
  if (sendRaw(cmd)) {
    const t0 = Date.now();
    while (Date.now() - t0 < 3000) {
      await sleep(80);
      const m = /NMSBOARD\s+([^\r\n]+)/.exec(rxSince());
      if (m) {
        const n = m[1].trim();
        if (n) {
          found = true;
          if (n !== boardName) {
            boardName = n;
            saveBoardName(n);
            log("ok", "Плата: " + n);
          }
          setConnUI(true);
        }
        break;
      }
    }
  }
  state.quiet = false;
  return found;
}

/* ============================================================
   Подключение
   ============================================================ */

/* Открывает WebSocket и ждёт приглашение ">>> ".
   Возвращает Promise<boolean>. */
function wsConnect(timeoutMs) {
  const ip = BASE_IP;
  const pass = WEBREPL_PASS;
  return new Promise(resolve => {
    let settled = false, ws, timer;
    const finish = ok => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(ok);
    };

    try {
      ws = new WebSocket("ws://" + ip + ":" + WEBREPL_PORT);
    } catch (e) {
      /* Ровно эта ветка ловит запрет незашифрованных соединений (ws://)
         во встроенных браузерах Android: конструктор бросает исключение
         сразу, без onerror/onclose. Раньше пользователь не видел ничего. */
      log("err", "Браузер запретил соединение ws://" + ip + ":" + WEBREPL_PORT + " (" +
                 (e && e.message ? e.message : e) + ").");
      log("info", "Откройте файл в обычном браузере (Chrome) — встроенные " +
                  "просмотрщики Android блокируют ws:// к локальной сети.");
      finish(false);
      return;
    }

    timer = setTimeout(() => {
      finish(false);
      try { ws.close(); } catch (e) {}
    }, timeoutMs || 12000);

    state.ws = ws;
    state.auth = false;
    state.closing = false;
    state.rxBuf = "";
    state.rxBase = 0;
    state.rxMark = 0;
    state.rawQ = "";
    state.rawT = null;
    $("connDot").className = "dot warn";
    $("connText").textContent = "Connecting";

    ws.onopen = () => {
      /* Плата присылает "Password: ". Если по какой-то причине не прислала —
         отправляем пароль сами через 500 мс. */
      setTimeout(() => {
        if (!state.auth && pass && ws.readyState === 1) {
          try { ws.send(pass + "\r"); } catch (e) {}
          state.auth = true;
        }
      }, 500);
    };

    ws.onmessage = e => {
      const d = typeof e.data === "string" ? e.data : "";
      if (!state.auth && /password/i.test(d)) {
        try { ws.send(pass + "\r"); } catch (err) {}
        state.auth = true;
        return;
      }
      rxAppend(d);
      noteBoardName(d);
      if (!state.quiet) rawQ(d);
      if (d.indexOf(">>> ") !== -1) {
        if (!state.connected) {
          state.connected = true;
          setConnUI(true);
          log("ok", "Подключено к плате " + BASE_IP);
        } else if (state.running && !state.busy) {
          /* Приглашение без нашей команды = скрипт на плате закончился. */
          noteRunFinished();
        }
        finish(true);
      }
    };

    ws.onclose = () => {
      const wasConnected = state.connected;
      state.connected = false;
      state.auth = false;
      /* Обрыв связи прерывает и выполняющийся скрипт — снимаем «Остановить». */
      if (state.running) { state.running = false; setRunUI(false); }
      if (state.rawT) { clearTimeout(state.rawT); state.rawT = null; }
      if (state.rawQ) { raw(state.rawQ); state.rawQ = ""; }
      setConnUI(false);
      /* Во время перезагрузки обрыв — это норма, не пугаем пользователя. */
      if (state.rebooting || state.closing) {
        finish(false);
        return;
      }
      if (wasConnected) log("warn", "Соединение закрыто");
      finish(false);
    };

    ws.onerror = () => {
      if (!state.rebooting && !state.closing) {
        log("err", "Ошибка WebSocket: плата не ответила на ws://" + BASE_IP + ":" + WEBREPL_PORT + ".");
        if (IS_FILE) {
          log("info", "Проверьте: 1) планшет/ПК подключён к точке доступа платы; " +
                      "2) WebREPL запущен; 3) браузер разрешает ws:// в локальной сети.");
        }
      }
      finish(false);
    };
  });
}

function connect() {
  if (state.connected) { disconnect(); return; }
  if (state.busy) { log("warn", "Идёт операция с платой — подождите."); return; }

  log("info", "Подключение к ws://" + BASE_IP + ":" + WEBREPL_PORT);
  setConnUI(false);
  $("connDot").className = "dot warn";
  $("connText").textContent = "Connecting";

  let done = false;
  /* Страховка: что бы ни случилось внутри, через 15 с кнопка снова живая,
     а пользователь видит внятную причину. */
  const guard = setTimeout(() => {
    if (done) return;
    done = true;
    log("err", "Не удалось подключиться. Проверьте, что устройство в сети платы и WebREPL запущен.");
    setConnUI(false);
  }, 15000);

  wsConnect(12000).then(ok => {
    if (done) return;
    done = true;
    clearTimeout(guard);
    if (ok) {
      detectBoardName();
    } else if (!state.connected) {
      /* Молчаливое угасание индикатора — самый непонятный исход: плата
         принимает соединение, но не присылает приглашение «>>> ». Раньше
         на этом пути не было ни одной строки в терминале, и пользователь
         видел, как «Connecting» просто гаснет. Теперь объясняем причину. */
      log("err", "Плата не ответила на ws://" + BASE_IP + ":" + WEBREPL_PORT + " (нет приглашения REPL).");
      log("info", "Проверьте: 1) открыт ли WebREPL на плате; 2) не занят ли он другим " +
                  "клиентом — WebREPL пускает только одного; 3) не крутит ли плата " +
                  "бесконечный цикл без паузы. Помогает перезагрузка платы.");
      setConnUI(false);
    }
  }).catch(e => {
    if (done) return;
    done = true;
    clearTimeout(guard);
    log("err", "Ошибка подключения: " + (e && e.message ? e.message : e));
    setConnUI(false);
  });
}

function disconnect() {
  state.closing = true;
  if (state.ws) { try { state.ws.close(); } catch (e) {} }
  setConnUI(false);
}

/* ============================================================
   Низкий уровень: ввод, ожидание приглашения, прерывание
   ============================================================ */

function sendRaw(text) {
  if (!state.ws || state.ws.readyState !== 1) return false;
  try { state.ws.send(text); return true; } catch (e) { return false; }
}

async function waitPrompt(ms) {
  const t0 = Date.now();
  const budget = ms || 8000;
  while (Date.now() - t0 < budget) {
    if (!state.ws || state.ws.readyState !== 1) return false;
    if (rxSince().indexOf(">>> ") !== -1) return true;
    await sleep(50);
  }
  return false;
}

/* Ctrl-C: останавливает выполняющийся скрипт и выходит из paste-mode.
   Шлём несколько раз — плата может быть занята циклом. */
async function interrupt(ms) {
  const t0 = Date.now();
  const budget = ms || 8000;
  if (!state.ws || state.ws.readyState !== 1) return false;

  for (let i = 0; i < 15 && Date.now() - t0 < budget; i++) {
    rxReset();
    if (!sendRaw("\x03")) return false;
    await sleep(250);
    if (rxSince().indexOf(">>> ") !== -1) return true;
  }
  return false;
}

/* Мягкая перезагрузка: Ctrl-D в обычном REPL перезапускает интерпретатор. */
async function softReboot() {
  rxReset();
  if (!sendRaw("\x04")) return false;
  await sleep(400);
  return waitPrompt(15000);
}

/* ============================================================
   Перезагрузка платы
   ============================================================ */

/* Перезагружает плату и переподключается к ней.
   machine.reset() рвёт WebSocket — это ожидаемо. */
async function rebootAndReconnect() {
  state.rebooting = true;
  log("info", "Перезагрузка платы…");

  rxReset();
  sendRaw("import machine; machine.reset()\r");

  /* Ждём, пока соединение реально закроется. */
  for (let i = 0; i < 40 && state.ws && state.ws.readyState === 1; i++) await sleep(100);

  /* Плата поднимается и заново стартует WebREPL: обычно 3–8 секунд. */
  const t0 = Date.now();
  let ok = false;
  for (let i = 0; i < 30; i++) {
    await sleep(1000);
    ok = await wsConnect(10000);
    if (ok) break;
    state.closing = false;
  }

  state.rebooting = false;
  if (ok) {
    log("ok", "Плата перезагружена за " + Math.round((Date.now() - t0) / 1000) + " с");
    await interrupt(4000);
    /* Скрипт остановлен — REPL свободен, можно спросить имя платы. */
    if (!boardName) await detectBoardName();
  } else {
    log("err", "Плата не ответила после перезагрузки — нажмите «Подключить»");
    setConnUI(false);
  }
  return ok;
}

/* ============================================================
   Приём и отправка
   ============================================================ */

function rxAppend(d) {
  state.rxBuf += d;
  if (state.rxBuf.length > 40000) {
    const cut = state.rxBuf.length - 20000;
    state.rxBuf = state.rxBuf.slice(cut);
    state.rxBase += cut;
  }
}
function rxReset() { state.rxMark = state.rxBase + state.rxBuf.length }
function rxSince() {
  const from = Math.max(0, (state.rxMark || 0) - state.rxBase);
  return state.rxBuf.slice(from);
}
function rawQ(d) {
  state.rawQ += d;
  if (state.rawQ.length > 4000) { raw(state.rawQ); state.rawQ = ""; }
  if (state.rawT) clearTimeout(state.rawT);
  state.rawT = setTimeout(() => {
    if (state.rawQ) { raw(state.rawQ); state.rawQ = ""; }
    state.rawT = null;
  }, 80);
}
function b64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  bytes.forEach(b => bin += String.fromCharCode(b));
  return btoa(bin);
}
function needsB64(s) {
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) > 127) return true;
  return false;
}

/* Paste-mode: Ctrl-E … Ctrl-D. Отправляем кусками по 64 символа —
   один большой пакет плата молча обрезает. */
async function sendPaste(payload) {
  const body = payload.replace(/\r?\n/g, "\r");
  if (!state.ws || state.ws.readyState !== 1) { log("err", "Нет соединения"); return false; }

  state.ws.send("\x05");
  await sleep(120);

  for (let i = 0; i < body.length; i += 64) {
    if (!state.ws || state.ws.readyState !== 1) {
      log("err", "Соединение потеряно при отправке (пакет " + ((i / 64 | 0) + 1) + ")");
      return false;
    }
    state.ws.send(body.slice(i, i + 64));
    await sleep(12);
  }

  await sleep(150);
  if (!state.ws || state.ws.readyState !== 1) {
    log("err", "Соединение потеряно перед Ctrl-D");
    return false;
  }
  state.ws.send("\x04");
  return true;
}

async function pasteStep(cmd, ms) {
  rxReset();
  if (!await sendPaste(cmd)) return false;
  const ok = await waitPrompt(ms || 20000);
  await sleep(60);
  return ok;
}

/* Потоковая передача файла на плату через base64.
   Кириллица в исходнике ломает WebSocket (плата шлёт эхо побайтово,
   многобайтовый UTF-8 рвётся между кадрами), поэтому по проводу
   идёт только ASCII. */
async function sendStream(code, target) {
  const chunks = b64(code).match(/.{1,1200}/g) || [""];
  const t = target || "_nms_tmp.py";
  log("info", "Передача " + chunks.length + " блоков (UTF-8 через base64)…");

  if (!await pasteStep("import gc;gc.collect();import ubinascii as _u")) {
    log("err", "Плата не ответила на старте");
    return false;
  }
  if (!await pasteStep("_f=open('" + t + "','wb')")) {
    log("err", "Не удалось открыть " + t);
    return false;
  }
  for (let i = 0; i < chunks.length; i++) {
    if (!await pasteStep("_f.write(_u.a2b_base64('" + chunks[i] + "'))", 25000)) {
      log("err", "Плата не ответила на блок " + (i + 1) + " из " + chunks.length);
      return false;
    }
    if ((i + 1) % 5 === 0 || i === chunks.length - 1) {
      log("info", "Передано блоков: " + (i + 1) + "/" + chunks.length);
    }
  }
  if (!await pasteStep("_f.close()")) {
    log("err", "Не удалось закрыть файл");
    return false;
  }
  return true;
}

/* ============================================================
   Действия
   ============================================================ */

/* Остановить то, что выполняется или отправляется на плату. */
async function stopBoard() {
  /* Отменяем текущую отправку: runOnBoard увидит смену номера и выйдет. */
  runToken++;
  if (!state.connected) { toast("Нет подключения"); setRunUI(false); return false; }
  log("in", "Ctrl-C — остановка скрипта на плате");
  const ok = await interrupt(6000);
  state.running = false;
  setRunUI(false);
  if (ok) log("ok", "Скрипт остановлен");
  else log("warn", "Плата не ответила на Ctrl-C");
  /* REPL свободен — удобный момент узнать имя платы, если оно ещё неизвестно. */
  if (ok && !boardName) await detectBoardName();
  return ok;
}

/* Запуск: выполнить код в редакторе, НЕ заливая его в main.py.
   Пока код выполняется, кнопка превращается в «Остановить». */
const ICON_RUN = '<svg viewBox="0 0 24 24"><path d="M7 5l12 7-12 7z"/></svg>';
const ICON_STOP = '<svg viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12"/></svg>';

function setRunUI(running) {
  state.running = !!running;
  const b = $("runBtn");
  if (!b) return;
  b.innerHTML = (running ? ICON_STOP : ICON_RUN) + '<span id="runBtnText">' + (running ? "Остановить" : "Запуск") + "</span>";
  b.classList.toggle("danger", !!running);
  b.title = running
    ? "Прервать выполняющийся на плате скрипт (Ctrl-C)"
    : "Выполнить код на плате, не сохраняя его в main.py";
}

/* Скрипт на плате завершился сам — плата вернула приглашение. */
function noteRunFinished() {
  if (!state.running) return;
  state.running = false;
  setRunUI(false);
  log("ok", "Скрипт на плате завершился");
  /* REPL свободен — уточняем имя платы, если оно ещё не известно. */
  if (!boardName) detectBoardName();
}

/* Номер текущего запуска. Кнопка «Остановить» увеличивает его, и
   незавершённая отправка понимает, что её отменили. */
let runToken = 0;

/* Кнопка «Запуск» / «Остановить» — одна кнопка, два состояния.
   Она становится «Остановить» сразу после нажатия и остаётся такой всё
   время, пока идёт отправка и пока код работает на плате. Признак
   завершения — приглашение ">>> ", которое плата присылает сама. */
async function runButton() {
  if (state.running) { await stopBoard(); return; }
  if (!state.connected) {
    log("err", "Нет подключения. Нажмите «Подключить».");
    toast("Нет подключения. Нажмите «Подключить».");
    return;
  }
  await runOnBoard();
}

async function runOnBoard() {
  if (!state.connected) { toast("Нет подключения. Нажмите «Подключить»."); return; }
  if (state.busy) { toast("Дождитесь завершения операции"); return; }

  const token = ++runToken;
  setRunUI(true);
  setBusy(true, "Запуск на плате…");
  /* Кнопка остаётся доступной: «Остановить» должна работать и во время
     передачи, если скетч большой или плата занята. */
  $("runBtn").disabled = false;
  try {
    /* 1. Останавливаем всё, что выполнялось раньше. */
    if (!await interrupt(6000)) {
      log("warn", "Плата занята — не удалось получить приглашение REPL");
    }
    if (token !== runToken) return;

    /* REPL свободен: если имя платы ещё неизвестно — спрашиваем сейчас. */
    if (!boardName) {
      await detectBoardName();
      if (token !== runToken) return;
    }

    const code = $("editor").value;
    const bytes = new TextEncoder().encode(code).length;

    if (!needsB64(code)) {
      log("in", "Отправка кода в paste-mode (" + bytes + " байт)…");
      rxReset();
      if (!await sendPaste(code)) { log("err", "Не удалось отправить код"); return; }
    } else {
      log("in", "Отправка кода с кириллицей (" + bytes + " байт, UTF-8 через base64)…");
      if (!await sendStream(code)) { log("err", "Передача прервана — проверьте соединение"); return; }
      if (token !== runToken) return;
      rxReset();
      if (!await sendPaste("exec(open('_nms_tmp.py').read())")) {
        log("err", "Не удалось запустить код");
        return;
      }
    }
    if (token !== runToken) return;

    /* Отсекаем эхо paste-mode: дальше приглашение ">>> " означает
       только одно — скрипт доработал до конца. */
    rxReset();

    /* Короткие скрипты успевают завершиться сразу. */
    await sleep(260);
    if (token !== runToken) return;
    if (rxSince().indexOf(">>> ") !== -1) {
      noteRunFinished();
      return;
    }
    log("ok", "Код выполняется на плате. Для остановки нажмите «Остановить».");
  } finally {
    setBusy(false);
    /* Если отправку отменили, кнопка уже сброшена в stopBoard(). */
    if (token === runToken) $("runBtn").disabled = false;
  }
}

/* Загрузка: записать код в main.py, затем перезагрузить плату,
   чтобы скетч стартовал сам. */
async function flashBoard() {
  if (!state.connected) {
    log("err", "Нет подключения. Нажмите «Подключить».");
    toast("Нет подключения. Нажмите «Подключить».");
    return;
  }
  if (state.busy) { toast("Дождитесь завершения операции"); return; }

  setBusy(true, "Загрузка скетча на плату…");
  try {
    /* 1. Останавливаем выполняющийся скрипт, иначе он мешает записи. */
    if (!await interrupt(6000)) {
      log("warn", "Плата занята — не удалось получить приглашение REPL");
    }

    /* REPL свободен: если имя платы ещё неизвестно — спрашиваем сейчас,
       до записи main.py, чтобы имя появилось сразу после перезагрузки. */
    if (!boardName) await detectBoardName();

    const code = $("editor").value;
    const bytes = new TextEncoder().encode(code).length;
    log("in", "Запись main.py (" + bytes + " байт)…");

    if (!needsB64(code)) {
      const payload = "import ubinascii\n"
        + "data = ubinascii.a2b_base64('" + b64(code) + "')\n"
        + "with open('main.py','wb') as f:\n"
        + "    f.write(data)\n"
        + "print('main.py saved', len(data), 'bytes')\n";
      rxReset();
      if (!await sendPaste(payload)) { log("err", "Запись main.py не удалась"); return; }
      if (!await waitPrompt(20000)) { log("err", "Плата не подтвердила запись"); return; }
    } else {
      if (!await sendStream(code, "main.py")) { log("err", "Запись main.py прервана"); return; }
    }
    log("ok", "main.py сохранён: " + bytes + " байт");

    /* 2. Перезагружаем, чтобы скетч запустился автоматически. */
    await rebootAndReconnect();
  } finally {
    setBusy(false);
  }
}

/* Совместимость со старыми именами кнопок. */
async function sendCode() { return runOnBoard(); }
async function saveMain() { return flashBoard(); }
