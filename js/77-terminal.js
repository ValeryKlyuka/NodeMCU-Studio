"use strict";
/* Терминал: изменение высоты перетаскиванием верхней границы.

   Тянем за полосу .term-resize над шапкой терминала: вверх — выше,
   вниз — ниже. Границы 60…70% высоты окна: ниже 60px терминал
   бесполезен, выше — съедает редактор.

   Высота хранится в переменной --term-h и запоминается между сессиями
   в настройках, поэтому после F5 терминал остаётся таким, каким его
   оставил пользователь.
*/

const TERM_MIN = 60;
const TERM_MAX_RATIO = 0.7;

function termMax() {
  return Math.max(TERM_MIN + 40, Math.round(window.innerHeight * TERM_MAX_RATIO));
}

function currentTermH() {
  const t = $("terminal");
  return t ? t.getBoundingClientRect().height : 170;
}

function applyTermH(px) {
  const h = Math.max(TERM_MIN, Math.min(termMax(), Math.round(px)));
  document.documentElement.style.setProperty("--term-h", h + "px");
  return h;
}

function saveTermH(px) {
  state.settings = state.settings || {};
  state.settings.termH = Math.round(px);
  try { localStorage.setItem("nodemcu-studio", JSON.stringify(state.settings)); } catch (e) {}
}

function bindTerminalResize() {
  const handle = $("termResize");
  const term = $("terminal");
  if (!handle || !term) return;

  let dragging = false, startY = 0, startH = 0;

  const move = e => {
    if (!dragging) return;
    /* Тянем вверх — высота растёт, поэтому знак минус. */
    applyTermH(startH + (startY - e.clientY));
  };

  const stop = () => {
    if (!dragging) return;
    dragging = false;
    handle.classList.remove("active");
    document.body.classList.remove("resizing");
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", stop);
    window.removeEventListener("pointercancel", stop);
    saveTermH(currentTermH());
  };

  handle.addEventListener("pointerdown", e => {
    e.preventDefault();
    dragging = true;
    startY = e.clientY;
    startH = currentTermH();
    handle.classList.add("active");
    document.body.classList.add("resizing");
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  });

  /* Двойной клик по полосе — вернуть исходную высоту. */
  handle.addEventListener("dblclick", () => {
    applyTermH(170);
    saveTermH(170);
  });

  /* Клавиатура: полоса доступна с Tab, стрелки меняют высоту. */
  handle.tabIndex = 0;
  handle.addEventListener("keydown", e => {
    const step = e.shiftKey ? 40 : 12;
    if (e.key === "ArrowUp") { e.preventDefault(); saveTermH(applyTermH(currentTermH() + step)); }
    else if (e.key === "ArrowDown") { e.preventDefault(); saveTermH(applyTermH(currentTermH() - step)); }
  });

  /* При изменении окна высота не должна вылезать за предел. */
  window.addEventListener("resize", () => {
    applyTermH(currentTermH());
  });
}
