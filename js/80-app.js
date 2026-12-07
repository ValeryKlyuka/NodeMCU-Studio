"use strict";
/* Инициализация и привязка обработчиков
   Порядок загрузки: 00-core, 15-nodes, 20-editor, 30-pinout,
   50-webrepl, 60-keyboard, 70-settings, 75-sketch, 77-terminal,
   78-workspace, 80-app.
   Важно: все модули загружаются раньше 80-app — классические скрипты
   под file:// не модули, и вызов функции из ещё не загруженного файла
   обрывает init().
*/

/* Стартовый граф: мигание встроенным светодиодом D4, 1 Гц. */
function defaultGraph() {
  return (typeof NodeEditor !== "undefined" && NodeEditor && NodeEditor.demoGraph)
    ? NodeEditor.demoGraph()
    : null;
}

/* Что показать при первом запуске.
   1. Если есть автосохранение — возвращаем работу пользователя.
   2. Иначе — стартовый граф нодов (он же даёт код мигания D4 1 Гц);
      если нодовый редактор недоступен, показываем DEFAULT_CODE. */
function restoreOrInit() {
  const saved = loadWorkspace();
  state.restored = !!saved;

  if (typeof NodeEditor !== "undefined" && NodeEditor) {
    NodeEditor.mount("nodeCanvas");

    if (saved && saved.graph) {
      try { NodeEditor.setGraph(saved.graph); } catch (e) { NodeEditor.setGraph(defaultGraph()); }
    } else {
      NodeEditor.setGraph(defaultGraph());
    }

    /* Подписка ДО присвоения кода: setGraph() уже мог сработать выше.
       Любое изменение графа пересобирает код в редакторе — кроме
       перетаскивания нодов: там меняется только вёрстка, и текст,
       набранный пользователем вручную, должен остаться нетронутым. */
    NodeEditor.onChange((graph, reason) => {
      if (reason === "layout") return;
      $("editor").value = NodeEditor.generateCode();
      setSource("nodes");
      updateEditor();
    });

    if (saved && saved.code) {
      /* Код мог быть отредактирован руками — он важнее сгенерированного. */
      $("editor").value = saved.code;
      setSource(saved.source === "nodes" ? "nodes" : "code");
    } else {
      $("editor").value = NodeEditor.generateCode();
      setSource("nodes");
    }
    return;
  }

  $("editor").value = (saved && saved.code) ? saved.code : DEFAULT_CODE;
  setSource(saved ? "code" : "nodes");
}

function init() {
  /* Если 00-core не загрузился, safe() ещё не существует: молча выходим,
     красный баннер в HTML уже показан. typeof к необъявленному имени
     не бросает — поэтому проверка безопасна. */
  if (typeof safe !== "function") return;

  /* Каждый шаг вызывается как thunk: ()=>fn(), а НЕ как безопасный(fn).
     Голый идентификатор вычисляется ДО входа в safe(), поэтому упавший
     модуль давал ReferenceError наружу и обрывал init() до bindUI() —
     кнопки оставались мёртвыми. Проверка на опровержение: при
     заблокированном js/30-pinout.js было
     «ReferenceError: renderPinout is not defined at init (80-app.js:67)». */
  safe("настройки", () => loadSettings());
  safe("восстановление работы", () => restoreOrInit());

  safe("распиновка", () => renderPinout());
  safe("клавиатура", () => renderKB());
  safe("редактор", () => updateEditor());

  safe("режим", () => setMode((state.source === "code") ? "code" : "nodes"));
  safe("применение настроек", () => applySettings());

  /* Портал из 50-webrepl.js: если модуль не загрузился, имя не объявлено.
     Подставляем стандартное значение, чтобы журнал всё равно напечатался. */
  safe("журнал запуска", () => {
    const port = (typeof WEBREPL_PORT !== "undefined") ? WEBREPL_PORT : 8266;
    log("ok", "NodeMCU Studio готова. Darcula UI, MicroPython, WebREPL.");
    log("info", "Подключитесь к плате: «Подключить» → WebREPL ws://" + WEBREPL_IP + ":" + port + ".");
    log("info", "Запуск (Ctrl+Enter) выполняет код на плате, не записывая его в main.py.");
    log("info", "Загрузка (Ctrl+S) сохраняет скетч в main.py и перезагружает плату.");
    log("info", "Палитра слева: клик по ноду ставит его на канвас, код пересобирается сам.");
    if (state.restored) log("info", "Восстановлена несохранённая работа с прошлого раза.");
    if (!store.ok) {
      log("warn", "Хранилище браузера недоступно: автосохранение и настройки работать не будут. " +
                  "Откройте файл в обычном браузере (Chrome), а не во встроенном просмотрщике.");
    }
  });

  bindUI();
  safe("подгонка под окно", () => {
    window.addEventListener("resize", updateGutter);
    /* На сенсоре экранная клавиатура нужна: системной нет. */
    if (matchMedia("(pointer:coarse)").matches) { $("kbToggle").checked = true; applySettings(); }
  });
}

/* Привязка всех обработчиков. Вынесено отдельно и обёрнуто в safe(),
   чтобы ни одна ошибка выше по стеку не оставила интерфейс мёртвым. */
function bindUI() {
  safe("редактор", () => {
  $("editor").addEventListener("input", () => { setSource("code"); updateEditor(); });
  $("editor").addEventListener("scroll", () => {
    $("highlight").style.transform = `translate(${-$("codeArea").scrollLeft}px,${-$("codeArea").scrollTop}px)`;
    $("gutter").scrollTop = $("codeArea").scrollTop;
  });
  $("codeArea").addEventListener("scroll", () => {
    $("highlight").style.transform = `translate(${-$("codeArea").scrollLeft}px,${-$("codeArea").scrollTop}px)`;
    $("gutter").scrollTop = $("codeArea").scrollTop;
  });
  $("editor").addEventListener("keydown", e => {
    if (e.key === "Tab") {
      e.preventDefault(); insertText(" ".repeat(+$("tabSize").value));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const ed = $("editor");
      const before = ed.value.slice(0, ed.selectionStart);
      const line = before.slice(before.lastIndexOf("\n") + 1);
      const indent = line.match(/^ */)[0];
      const extra = line.trim().endsWith(":") ? " ".repeat(+$("tabSize").value) : "";
      insertText("\n" + indent + extra);
    } else if (e.ctrlKey && e.key === "Enter") {
      e.preventDefault(); runButton();
    } else if (e.ctrlKey && e.key.toLowerCase() === "s") {
      e.preventDefault(); flashBoard();
    } else if (e.ctrlKey && e.key.toLowerCase() === "c" && !$("editor").value.slice($("editor").selectionStart, $("editor").selectionEnd)) {
      /* Ctrl+C без выделения — прерывание скрипта на плате, как в REPL. */
      if (state.connected) { e.preventDefault(); stopBoard(); }
    }
    updateCursor();
  });
  $("editor").addEventListener("click", updateCursor);
  $("editor").addEventListener("keyup", updateCursor);
  });

  /* --- режимы и палитра --- */
  safe("режимы", () => {
    $("codeTab").onclick = () => setMode("code");
    $("nodeTab").onclick = () => setMode("nodes");
  });

  /* --- плата: главные кнопки. Именно их отсутствие давало симптом
         «кнопка Подключить не реагирует и ничего не появляется». --- */
  safe("кнопки платы", () => {
    $("connectBtn").onclick = connect;
    $("runBtn").onclick = runButton;
    $("sendBtn").onclick = flashBoard;
  });

  /* --- терминал --- */
  safe("терминал", () => {
  $("termClear").onclick = () => { $("termOut").innerHTML = ""; rawEl = null; rawBuf = ""; };
  $("termCopy").onclick = () => copyText($("termOut").innerText, "Терминал скопирован");
  $("termSave").onclick = () => {
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
    download("terminal-" + stamp + ".txt", $("termOut").innerText, "text/plain");
    toast("Терминал сохранён в txt");
  };
  $("termInput").addEventListener("keydown", e => {
    if (e.key !== "Enter") return;
    const v = e.target.value;
    e.target.value = "";
    if (!v) return;
    log("in", v);
    if (state.connected) {
      /* Кириллица через WebREPL рвёт соединение — гоняем её в base64. */
      state.ws.send(needsB64(v)
        ? "exec(__import__('ubinascii').a2b_base64('" + b64(v) + "').decode('utf-8'))\r"
        : v + "\r");
    } else {
      log("err", "Нет подключения. Нажмите «Подключить».");
    }
  });
  });

  /* --- настройки --- */
  safe("ползунки настроек", () => {
    ["fontSize", "uiScale", "blockScale", "tabSize", "accent"].forEach(id => $(id).addEventListener("input", applySettings));
    ["kbToggle", "lineNums", "wrapToggle", "gridToggle", "autoScroll"].forEach(id => $(id).addEventListener("change", applySettings));
  });

  /* --- прочее --- */
  safe("прочие кнопки", () => {
    $("clearBtn").onclick = clearCode;
    $("copyBtn").onclick = () => copyText($("editor").value, "Код скопирован");
    bindSketchButtons();
    bindAutosave();
    bindTerminalResize();
  });

  /* Каждая точка входа проверяется отдельно: если модуль не загрузился,
     кнопка не должна молчать. Сообщаем причину в терминал. */
  safe("проверка привязки", () => {
    const need = [["кнопки платы", "connect", "runButton", "flashBoard"],
                  ["скетч", "bindSketchButtons", "bindAutosave"],
                  ["терминал", "bindTerminalResize"]];
    const miss = [];
    need.forEach(g => g.slice(1).forEach(n => {
      if (typeof window[n] !== "function") miss.push(n);
    }));
    if (miss.length) {
      log("err", "Не загрузились обработчики: " + miss.join(", ") + ".");
      log("info", "Скопируйте на устройство всю папку «NodeMCU Studio» (HTML, js, css) и откройте в Chrome.");
    }
  });
}

init();
