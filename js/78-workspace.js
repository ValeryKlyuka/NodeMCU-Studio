"use strict";
/* Автосохранение рабочего пространства.
   Код и граф нодов пишутся в localStorage при каждом изменении
   (с небольшой задержкой), поэтому обновление страницы — в том числе
   случайное F5 — не отнимает работу. Пользователь ничего не нажимает.

   Почему localStorage, а не файл: страница открывается с диска по file://
   и не имеет права писать файлы сама. localStorage привязан к источнику
   file:// и переживает перезагрузку. Для переноса между машинами
   остаётся кнопка «Скетч» (файл .json).
*/

const WORKSPACE_KEY = "nodemcu-studio-workspace";
const WORKSPACE_VERSION = 1;

let wsTimer = null;

/* Снимок текущего состояния. Пишем и код, и граф: если пользователь
   правил код руками, вернётся код; если работал с нодами — граф. */
function workspaceData() {
  return {
    format: "nodemcu-studio-workspace",
    version: WORKSPACE_VERSION,
    saved: new Date().toISOString(),
    code: $("editor") ? $("editor").value : "",
    source: state.source,
    mode: state.mode,
    graph: (typeof NodeEditor !== "undefined" && NodeEditor)
      ? JSON.parse(NodeEditor.toJSON()) : null
  };
}

/* Отложенная запись: при быстром наборе не дёргаем localStorage
   на каждое нажатие. */
function saveWorkspace(now) {
  if (wsTimer) { clearTimeout(wsTimer); wsTimer = null; }
  const write = () => {
    wsTimer = null;
    try {
      localStorage.setItem(WORKSPACE_KEY, JSON.stringify(workspaceData()));
    } catch (e) {
      /* Переполнение хранилища или приватный режим — молча продолжаем:
         автосохранение не должно мешать работе. */
    }
  };
  if (now) write();
  else wsTimer = setTimeout(write, 500);
}

function loadWorkspace() {
  try {
    const d = JSON.parse(localStorage.getItem(WORKSPACE_KEY) || "null");
    if (!d || d.format !== "nodemcu-studio-workspace") return null;
    if (typeof d.code !== "string" && !d.graph) return null;
    return d;
  } catch (e) {
    return null;
  }
}

function clearWorkspace() {
  try { localStorage.removeItem(WORKSPACE_KEY); } catch (e) {}
}

/* Дописать незавершённую запись при уходе со страницы. */
function flushWorkspace() {
  if (wsTimer) saveWorkspace(true);
}

/* Вызывается один раз при старте: вешаем автосохранение на все
   источники изменений. */
function bindAutosave() {
  const ed = $("editor");
  if (ed) ed.addEventListener("input", () => saveWorkspace());

  if (typeof NodeEditor !== "undefined" && NodeEditor) {
    NodeEditor.onChange(() => saveWorkspace());
  }
  window.addEventListener("beforeunload", flushWorkspace);
  window.addEventListener("pagehide", flushWorkspace);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushWorkspace();
  });
}
