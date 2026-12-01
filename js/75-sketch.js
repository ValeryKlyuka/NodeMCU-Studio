"use strict";
/* Скетч: сохранение и загрузка проекта целиком (.json)
   Проект = код + граф нодов + настройки.
*/

const SKETCH_FORMAT = "nodemcu-studio-sketch";
const SKETCH_VERSION = 1;

function sketchData() {
  return {
    format: SKETCH_FORMAT,
    version: SKETCH_VERSION,
    saved: new Date().toISOString(),
    code: $("editor").value,
    source: state.source,
    mode: state.mode,
    graph: (typeof NodeEditor !== "undefined" && NodeEditor) ? JSON.parse(NodeEditor.toJSON()) : null,
    settings: {
      tabSize: $("tabSize").value,
      fontSize: $("fontSize").value,
      uiScale: $("uiScale").value,
      accent: $("accent").value
    }
  };
}

function saveSketch() {
  const data = sketchData();
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
  download("sketch-" + stamp + ".json", JSON.stringify(data, null, 2), "application/json");
  log("ok", "Скетч сохранён в файл (" + new TextEncoder().encode(data.code).length + " байт кода)");
  toast("Скетч сохранён");
}

function loadSketchFile(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    let data;
    try {
      data = JSON.parse(reader.result);
    } catch (e) {
      log("err", "Файл не является скетчем: не удалось разобрать JSON");
      toast("Некорректный файл скетча");
      return;
    }
    if (!data || data.format !== SKETCH_FORMAT) {
      log("err", "Неизвестный формат файла (ожидается " + SKETCH_FORMAT + ")");
      toast("Это не файл скетча NodeMCU Studio");
      return;
    }
    if (typeof data.code !== "string") {
      log("err", "В файле нет кода");
      toast("Повреждённый скетч");
      return;
    }

    /* Порядок важен: setGraph() уведомляет подписчиков и пересобирает код
       из графа. Поэтому текст из файла присваиваем ПОСЛЕ графа — он важнее
       сгенерированного, как и при восстановлении рабочего пространства. */
    if (data.graph && typeof NodeEditor !== "undefined" && NodeEditor) {
      NodeEditor.setGraph(data.graph);
    }
    $("editor").value = data.code;

    if (data.settings) {
      const s = data.settings;
      if (s.tabSize) $("tabSize").value = s.tabSize;
      if (s.fontSize) $("fontSize").value = s.fontSize;
      if (s.uiScale) $("uiScale").value = s.uiScale;
      if (s.accent) $("accent").value = s.accent;
      applySettings();
    }

    setSource(data.source === "nodes" ? "nodes" : "code");
    updateEditor();

    /* Загруженный скетч — такая же работа пользователя, как и набранная
       руками: он обязан пережить обновление страницы. Пишем сразу, не
       дожидаясь задержки автосохранения. */
    saveWorkspace(true);

    const when = data.saved ? new Date(data.saved).toLocaleString("ru-RU") : "дата неизвестна";
    log("ok", "Скетч загружен (сохранён " + when + ")");
    toast("Скетч загружен");
  };
  reader.onerror = () => {
    log("err", "Не удалось прочитать файл");
    toast("Ошибка чтения файла");
  };
  reader.readAsText(file, "utf-8");
}

function bindSketchButtons() {
  $("sketchSaveBtn").onclick = saveSketch;
  $("sketchLoadBtn").onclick = () => $("sketchFile").click();
  $("sketchFile").addEventListener("change", e => {
    const f = e.target.files && e.target.files[0];
    loadSketchFile(f);
    e.target.value = "";   /* позволяет открыть тот же файл повторно */
  });
}
