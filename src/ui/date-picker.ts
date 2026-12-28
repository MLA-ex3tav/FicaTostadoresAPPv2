/**
 * Custom Date Picker for Fica Tostadores APP
 * Estilo industrial oscuro alineado con la estética de la app (acero + acento naranja).
 * Soporta selección directa de días, selector de meses y selector de años.
 */

import { animate } from "motion";
import { formatIsoDate, toIsoDate } from "../lib/document-date";

const MONTH_NAMES = [
  "Enero",
  "Febrero",
  "Marzo",
  "Abril",
  "Mayo",
  "Junio",
  "Julio",
  "Agosto",
  "Septiembre",
  "Octubre",
  "Noviembre",
  "Diciembre",
];

const MONTH_SHORT_NAMES = [
  "Ene",
  "Feb",
  "Mar",
  "Abr",
  "May",
  "Jun",
  "Jul",
  "Ago",
  "Sep",
  "Oct",
  "Nov",
  "Dic",
];

const WEEKDAYS = ["Lu", "Ma", "Mi", "Ju", "Vi", "Sá", "Do"];

type PickerMode = "days" | "months" | "years";

let activePicker: {
  element: HTMLElement;
  targetInput: HTMLInputElement;
  viewYear: number;
  viewMonth: number; // 0-11
  cleanup: () => void;
} | null = null;

function padZero(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

function formatDateString(year: number, month: number, day: number): string {
  return `${year}-${padZero(month + 1)}-${padZero(day)}`;
}

function parseDateString(str: string): { year: number; month: number; day: number } | null {
  const iso = str ? toIsoDate(str) : "";
  if (!iso) return null;
  const parts = iso.split("-").map(Number);
  if (parts.length !== 3 || isNaN(parts[0]) || isNaN(parts[1]) || isNaN(parts[2])) return null;
  return { year: parts[0], month: parts[1] - 1, day: parts[2] };
}

export function closeDatePicker(): void {
  if (!activePicker) return;
  activePicker.cleanup();
  activePicker.element.remove();
  activePicker = null;
}

export function openDatePicker(input: HTMLInputElement): void {
  if (activePicker?.targetInput === input) {
    closeDatePicker();
    return;
  }

  closeDatePicker();

  const currentParsed = parseDateString(input.value);
  const today = new Date();
  const initialYear = currentParsed ? currentParsed.year : today.getFullYear();
  const initialMonth = currentParsed ? currentParsed.month : today.getMonth();

  const pickerEl = document.createElement("div");
  pickerEl.className = "fica-datepicker";
  pickerEl.style.zIndex = "99999";
  pickerEl.setAttribute("role", "dialog");
  pickerEl.setAttribute("aria-label", "Selector de fecha");
  pickerEl.setAttribute("data-focus-allow", "");

  let mode: PickerMode = "days";
  let currentYear = initialYear;
  let currentMonth = initialMonth;
  let yearPageStart = Math.floor(currentYear / 12) * 12;

  function positionPicker(): void {
    const rect = input.getBoundingClientRect();
    const pickerWidth = 300;
    const pickerHeight = 330;
    const padding = 8;

    let left = rect.left;
    if (left + pickerWidth > window.innerWidth - padding) {
      left = window.innerWidth - pickerWidth - padding;
    }
    if (left < padding) left = padding;

    let top = rect.bottom + 6;
    if (top + pickerHeight > window.innerHeight - padding && rect.top > pickerHeight + padding) {
      top = rect.top - pickerHeight - 6;
    }

    pickerEl.style.top = `${Math.round(top)}px`;
    pickerEl.style.left = `${Math.round(left)}px`;
  }

  function render(direction: "next" | "prev" | "none" = "none"): void {
    const selectedParsed = parseDateString(input.value);
    const todayStr = formatDateString(today.getFullYear(), today.getMonth(), today.getDate());
    const animClass = direction === "next" ? "is-anim-next" : direction === "prev" ? "is-anim-prev" : "";

    if (mode === "months") {
      pickerEl.innerHTML = `
        <div class="fica-datepicker__header">
          <button type="button" class="fica-datepicker__nav-btn" data-action="prev-year" aria-label="Año anterior">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"></polyline></svg>
          </button>
          <div class="fica-datepicker__title ${animClass}">
            <button type="button" class="fica-datepicker__title-btn fica-datepicker__year-btn" data-action="open-years" title="Elegir año">
              ${currentYear}
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg>
            </button>
          </div>
          <button type="button" class="fica-datepicker__nav-btn" data-action="next-year" aria-label="Año siguiente">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"></polyline></svg>
          </button>
        </div>

        <div class="fica-datepicker__grid fica-datepicker__grid--months ${animClass}">
          ${MONTH_SHORT_NAMES.map((name, idx) => {
            const isSelected = selectedParsed && selectedParsed.year === currentYear && selectedParsed.month === idx;
            const isCurrent = today.getFullYear() === currentYear && today.getMonth() === idx;
            return `<button type="button" class="fica-datepicker__grid-cell ${isSelected ? "is-selected" : ""} ${isCurrent ? "is-today" : ""}" data-month="${idx}">${name}</button>`;
          }).join("")}
        </div>

        <div class="fica-datepicker__footer">
          <button type="button" class="fica-datepicker__btn-clear" data-action="back-to-days">Volver al calendario</button>
          <button type="button" class="fica-datepicker__btn-today" data-action="today">Hoy</button>
        </div>
      `;
      animateGrid(direction);
      return;
    }

    if (mode === "years") {
      const yearPageEnd = yearPageStart + 11;
      pickerEl.innerHTML = `
        <div class="fica-datepicker__header">
          <button type="button" class="fica-datepicker__nav-btn" data-action="prev-decade" aria-label="Años anteriores">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"></polyline></svg>
          </button>
          <div class="fica-datepicker__title ${animClass}">
            <span class="fica-datepicker__title-text">${yearPageStart} – ${yearPageEnd}</span>
          </div>
          <button type="button" class="fica-datepicker__nav-btn" data-action="next-decade" aria-label="Años siguientes">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"></polyline></svg>
          </button>
        </div>

        <div class="fica-datepicker__grid fica-datepicker__grid--years ${animClass}">
          ${Array.from({ length: 12 }, (_, i) => yearPageStart + i).map((yr) => {
            const isSelected = selectedParsed && selectedParsed.year === yr;
            const isCurrent = today.getFullYear() === yr;
            return `<button type="button" class="fica-datepicker__grid-cell ${isSelected ? "is-selected" : ""} ${isCurrent ? "is-today" : ""}" data-year="${yr}">${yr}</button>`;
          }).join("")}
        </div>

        <div class="fica-datepicker__footer">
          <button type="button" class="fica-datepicker__btn-clear" data-action="back-to-days">Volver al calendario</button>
          <button type="button" class="fica-datepicker__btn-today" data-action="today">Hoy</button>
        </div>
      `;
      animateGrid(direction);
      return;
    }

    // Modo por defecto: "days"
    const firstDay = new Date(currentYear, currentMonth, 1).getDay();
    const startDayIndex = (firstDay + 6) % 7; // Lunes=0, Domingo=6

    const daysInMonth = new Date(currentYear, currentMonth + 1, 0).getDate();
    const daysInPrevMonth = new Date(currentYear, currentMonth, 0).getDate();

    pickerEl.innerHTML = `
      <div class="fica-datepicker__header">
        <button type="button" class="fica-datepicker__nav-btn" data-action="prev-month" aria-label="Mes anterior">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"></polyline></svg>
        </button>
        <div class="fica-datepicker__title ${animClass}">
          <button type="button" class="fica-datepicker__title-btn fica-datepicker__month-btn" data-action="open-months" title="Elegir mes">
            ${MONTH_NAMES[currentMonth]}
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg>
          </button>
          <button type="button" class="fica-datepicker__title-btn fica-datepicker__year-btn" data-action="open-years" title="Elegir año">
            ${currentYear}
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg>
          </button>
        </div>
        <button type="button" class="fica-datepicker__nav-btn" data-action="next-month" aria-label="Mes siguiente">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"></polyline></svg>
        </button>
      </div>

      <div class="fica-datepicker__weekdays">
        ${WEEKDAYS.map((wd) => `<span class="fica-datepicker__weekday">${wd}</span>`).join("")}
      </div>

      <div class="fica-datepicker__days ${animClass}">
        ${(() => {
          let html = "";

          // Días del mes previo
          for (let i = startDayIndex - 1; i >= 0; i--) {
            const dayNum = daysInPrevMonth - i;
            const prevMonth = currentMonth === 0 ? 11 : currentMonth - 1;
            const prevYear = currentMonth === 0 ? currentYear - 1 : currentYear;
            const dateStr = formatDateString(prevYear, prevMonth, dayNum);
            const isSelected = selectedParsed && selectedParsed.year === prevYear && selectedParsed.month === prevMonth && selectedParsed.day === dayNum;
            const isToday = dateStr === todayStr;

            html += `<button type="button" class="fica-datepicker__day is-other-month ${isSelected ? "is-selected" : ""} ${isToday ? "is-today" : ""}" data-date="${dateStr}">${dayNum}</button>`;
          }

          // Días del mes actual
          for (let dayNum = 1; dayNum <= daysInMonth; dayNum++) {
            const dateStr = formatDateString(currentYear, currentMonth, dayNum);
            const isSelected = selectedParsed && selectedParsed.year === currentYear && selectedParsed.month === currentMonth && selectedParsed.day === dayNum;
            const isToday = dateStr === todayStr;

            html += `<button type="button" class="fica-datepicker__day ${isSelected ? "is-selected" : ""} ${isToday ? "is-today" : ""}" data-date="${dateStr}">${dayNum}</button>`;
          }

          // Días del próximo mes para completar la cuadrícula (hasta múltiplos de 7)
          const totalRendered = startDayIndex + daysInMonth;
          const remaining = totalRendered % 7 === 0 ? 0 : 7 - (totalRendered % 7);
          for (let dayNum = 1; dayNum <= remaining; dayNum++) {
            const nextMonth = currentMonth === 11 ? 0 : currentMonth + 1;
            const nextYear = currentMonth === 11 ? currentYear + 1 : currentYear;
            const dateStr = formatDateString(nextYear, nextMonth, dayNum);
            const isSelected = selectedParsed && selectedParsed.year === nextYear && selectedParsed.month === nextMonth && selectedParsed.day === dayNum;
            const isToday = dateStr === todayStr;

            html += `<button type="button" class="fica-datepicker__day is-other-month ${isSelected ? "is-selected" : ""} ${isToday ? "is-today" : ""}" data-date="${dateStr}">${dayNum}</button>`;
          }

          return html;
        })()}
      </div>

      <div class="fica-datepicker__footer">
        <button type="button" class="fica-datepicker__btn-clear" data-action="clear">Borrar</button>
        <button type="button" class="fica-datepicker__btn-today" data-action="today">Hoy</button>
      </div>
    `;

    animateGrid(direction);
    aplicarTabbable();
  }

  /** Un solo día recibe Tab; el resto se recorre con flechas. */
  function aplicarTabbable(preferido?: HTMLButtonElement | null): void {
    const dias = Array.from(
      pickerEl.querySelectorAll<HTMLButtonElement>(".fica-datepicker__day"),
    );
    if (dias.length === 0) return;

    const objetivo =
      preferido ??
      dias.find((dia) => dia.classList.contains("is-selected")) ??
      dias.find((dia) => dia.classList.contains("is-today")) ??
      dias.find((dia) => !dia.classList.contains("is-other-month")) ??
      dias[0];

    for (const dia of dias) {
      dia.tabIndex = dia === objetivo ? 0 : -1;
    }
  }

  function moverFocoDia(deltaDias: number): void {
    const activo = document.activeElement as HTMLElement | null;
    const fecha = activo?.dataset.date;
    if (!fecha) return;

    const [anio, mes, dia] = fecha.split("-").map(Number);
    if (!anio || !mes || !dia) return;

    const destino = new Date(anio, mes - 1, dia + deltaDias);
    const cambioMes =
      destino.getMonth() !== currentMonth || destino.getFullYear() !== currentYear;

    if (cambioMes) {
      currentMonth = destino.getMonth();
      currentYear = destino.getFullYear();
      render(destino.getTime() > new Date(anio, mes - 1, dia).getTime() ? "next" : "prev");
    }

    const clave = formatDateString(
      destino.getFullYear(),
      destino.getMonth(),
      destino.getDate(),
    );
    const boton = pickerEl.querySelector<HTMLButtonElement>(
      `.fica-datepicker__day[data-date="${clave}"]`,
    );
    if (boton) {
      aplicarTabbable(boton);
      boton.focus({ preventScroll: true });
    }
  }

  function animateGrid(direction: "next" | "prev" | "none"): void {    if (direction === "none") return;
    const gridEl = pickerEl.querySelector<HTMLElement>(".fica-datepicker__days, .fica-datepicker__grid, .fica-datepicker__title");
    if (!gridEl) return;
    const y = direction === "next" ? 8 : -8;
    animate(
      gridEl,
      { opacity: [0.2, 1], transform: [`translateY(${y}px)`, "none"] },
      { duration: 0.16, ease: [0.16, 1, 0.3, 1] },
    );
  }

  function setDateAndClose(val: string): void {
    // Los campos propios muestran DD-MM-AAAA; los nativos exigen ISO.
    input.value = input.type === "date" ? val : formatIsoDate(val);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    closeDatePicker();
    input.focus({ preventScroll: true });
  }

  function handleClick(e: MouseEvent): void {
    const target = e.target as HTMLElement;
    const dayBtn = target.closest<HTMLButtonElement>(".fica-datepicker__day");
    if (dayBtn) {
      const dateVal = dayBtn.dataset.date;
      if (dateVal) {
        setDateAndClose(dateVal);
      }
      return;
    }

    const monthCell = target.closest<HTMLButtonElement>("[data-month]");
    if (monthCell) {
      currentMonth = Number(monthCell.dataset.month);
      mode = "days";
      render("none");
      return;
    }

    const yearCell = target.closest<HTMLButtonElement>("[data-year]");
    if (yearCell) {
      currentYear = Number(yearCell.dataset.year);
      mode = "months";
      render("none");
      return;
    }

    const actionBtn = target.closest<HTMLButtonElement>("[data-action]");
    if (actionBtn) {
      const act = actionBtn.dataset.action;
      if (act === "open-months") {
        mode = "months";
        render("none");
      } else if (act === "open-years") {
        yearPageStart = Math.floor(currentYear / 12) * 12;
        mode = "years";
        render("none");
      } else if (act === "back-to-days") {
        mode = "days";
        render("none");
      } else if (act === "prev-month") {
        prevMonth();
      } else if (act === "next-month") {
        nextMonth();
      } else if (act === "prev-year") {
        currentYear--;
        render("prev");
      } else if (act === "next-year") {
        currentYear++;
        render("next");
      } else if (act === "prev-decade") {
        yearPageStart -= 12;
        render("prev");
      } else if (act === "next-decade") {
        yearPageStart += 12;
        render("next");
      } else if (act === "today") {
        const todayStr = formatDateString(today.getFullYear(), today.getMonth(), today.getDate());
        setDateAndClose(todayStr);
      } else if (act === "clear") {
        setDateAndClose("");
      }
    }
  }

  function prevMonth(): void {
    if (currentMonth === 0) {
      currentMonth = 11;
      currentYear--;
    } else {
      currentMonth--;
    }
    render("prev");
  }

  function nextMonth(): void {
    if (currentMonth === 11) {
      currentMonth = 0;
      currentYear++;
    } else {
      currentMonth++;
    }
    render("next");
  }

  let lastWheelTime = 0;
  function onWheel(e: WheelEvent): void {
    e.preventDefault();
    e.stopPropagation();

    const now = Date.now();
    if (now - lastWheelTime < 130) return;
    if (Math.abs(e.deltaY) < 3) return;

    lastWheelTime = now;
    if (mode === "days") {
      if (e.deltaY > 0) nextMonth();
      else prevMonth();
    } else if (mode === "months") {
      if (e.deltaY > 0) {
        currentYear++;
        render("next");
      } else {
        currentYear--;
        render("prev");
      }
    } else if (mode === "years") {
      if (e.deltaY > 0) {
        yearPageStart += 12;
        render("next");
      } else {
        yearPageStart -= 12;
        render("prev");
      }
    }
  }

  function onDocClick(e: PointerEvent): void {
    const target = e.target as Node | null;
    if (target && !pickerEl.contains(target) && target !== input && !input.contains(target)) {
      closeDatePicker();
    }
  }

  function onKeydown(e: KeyboardEvent): void {
    if (e.key === "Escape") {
      if (mode !== "days") {
        mode = "days";
        render("none");
      } else {
        closeDatePicker();
        input.focus();
      }
    } else if (
      mode === "days" &&
      (e.target as HTMLElement | null)?.closest(".fica-datepicker__day")
    ) {
      const fecha = (e.target as HTMLElement).dataset.date ?? "";
      const [anio, mes, dia] = fecha.split("-").map(Number);
      const offsetSemana = anio && mes && dia ? (new Date(anio, mes - 1, dia).getDay() + 6) % 7 : 0;

      if (e.key === "ArrowLeft") {
        e.preventDefault();
        moverFocoDia(-1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        moverFocoDia(1);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        moverFocoDia(-7);
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        moverFocoDia(7);
      } else if (e.key === "Home") {
        e.preventDefault();
        moverFocoDia(-offsetSemana);
      } else if (e.key === "End") {
        e.preventDefault();
        moverFocoDia(6 - offsetSemana);
      }
    } else if (e.key === "PageDown") {
      e.preventDefault();
      if (mode === "days") nextMonth();
      else if (mode === "months") { currentYear++; render("next"); }
      else { yearPageStart += 12; render("next"); }
    } else if (e.key === "PageUp") {
      e.preventDefault();
      if (mode === "days") prevMonth();
      else if (mode === "months") { currentYear--; render("prev"); }
      else { yearPageStart -= 12; render("prev"); }
    }
  }

  function onWindowResize(): void {
    positionPicker();
  }

  pickerEl.addEventListener("click", handleClick);
  pickerEl.addEventListener("wheel", onWheel, { passive: false });
  document.addEventListener("pointerdown", onDocClick, true);
  document.addEventListener("keydown", onKeydown, true);
  window.addEventListener("resize", onWindowResize);
  window.addEventListener("scroll", onWindowResize, true);

  render();
  document.body.appendChild(pickerEl);
  positionPicker();
  // El día seleccionado (o hoy) queda enfocado para navegar con el teclado.
  pickerEl
    .querySelector<HTMLButtonElement>('.fica-datepicker__day[tabindex="0"]')
    ?.focus({ preventScroll: true });
  animate(
    pickerEl,
    { opacity: [0, 1], scale: [0.97, 1], transform: ["translateY(-4px)", "none"] },
    { duration: 0.18, ease: [0.16, 1, 0.3, 1] },
  );

  activePicker = {
    element: pickerEl,
    targetInput: input,
    viewYear: currentYear,
    viewMonth: currentMonth,
    cleanup: () => {
      pickerEl.removeEventListener("click", handleClick);
      pickerEl.removeEventListener("wheel", onWheel);
      document.removeEventListener("pointerdown", onDocClick, true);
      document.removeEventListener("keydown", onKeydown, true);
      window.removeEventListener("resize", onWindowResize);
      window.removeEventListener("scroll", onWindowResize, true);
    },
  };
}

/**
 * Inicializa el listener global para capturar clics en inputs de tipo date
 * y abrir el datepicker personalizado con diseño FICA.
 */
export function initDatePickerGlobal(): void {
  document.addEventListener("click", (e) => {
    const target = e.target as HTMLElement | null;
    const input = target?.closest<HTMLInputElement>("input[data-datepicker], input.fica-date-input, input[type='date']");
    if (input) {
      e.preventDefault();
      e.stopPropagation();
      openDatePicker(input);
    }
  });

  document.addEventListener("keydown", (e) => {
    const target = e.target as HTMLElement | null;
    const input = target?.closest<HTMLInputElement>("input[data-datepicker], input.fica-date-input, input[type='date']");
    if (input && (e.key === "Enter" || e.key === " " || e.key === "ArrowDown")) {
      e.preventDefault();
      openDatePicker(input);
    }
  });
}
