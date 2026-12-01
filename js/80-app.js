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
  loadSettings();
  restoreOrInit();

  renderPinout();
  renderKB();
  updateEditor();

  setMode((state.source === "code") ? "code" : "nodes");
  applySettings();

  log("ok", "NodeMCU Studio готова. Darcula UI, MicroPython, WebREPL.");
  log("info", "Подключитесь к плате: «Подключить» → WebREPL ws://" + WEBREPL_IP + ":" + WEBREPL_PORT + ".");
  log("info", "Запуск (Ctrl+Enter) выполняет код на плате, не записывая его в main.py.");
  log("info", "Загрузка (Ctrl+S) сохраняет скетч в main.py и перезагружает плату.");
  log("info", "Палитра слева: клик по ноду ставит его на канвас, код пересобирается сам.");
  if (state.restored) log("info", "Восстановлена несохранённая работа с прошлого раза.");

  /* --- редактор кода --- */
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

  /* --- режимы и палитра --- */
  $("codeTab").onclick = () => setMode("code");
  $("nodeTab").onclick = () => setMode("nodes");

  /* --- плата --- */
  $("connectBtn").onclick = connect;
  $("runBtn").onclick = runButton;
  $("sendBtn").onclick = flashBoard;

  /* --- терминал --- */
  $("termClear").onclick = () => { $("termOut").innerHTML = ""; rawEl = null; rawBuf = ""; };
  $("termCopy").onclick = () => navigator.clipboard.writeText($("termOut").innerText)
    .then(() => toast("Терминал скопирован"))
    .catch(() => toast("Не удалось скопировать"));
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

  /* --- настройки --- */
  ["fontSize", "uiScale", "blockScale", "tabSize", "accent"].forEach(id => $(id).addEventListener("input", applySettings));
  ["kbToggle", "lineNums", "wrapToggle", "gridToggle", "autoScroll"].forEach(id => $(id).addEventListener("change", applySettings));

  /* --- прочее --- */
  $("clearBtn").onclick = clearCode;
  $("copyBtn").onclick = () => navigator.clipboard.writeText($("editor").value)
    .then(() => toast("Код скопирован"))
    .catch(() => toast("Не удалось скопировать"));
  bindSketchButtons();
  bindAutosave();
  bindTerminalResize();

  window.addEventListener("resize", updateGutter);
  if (matchMedia("(pointer:coarse)").matches) { $("kbToggle").checked = true; applySettings(); }
}

init();
