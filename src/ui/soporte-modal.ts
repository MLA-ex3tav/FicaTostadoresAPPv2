import "./soporte-modal.css";
import { openSupportContact, supportContactIcon } from "./support-contact";
import type { SolicitudRemota } from "../lib/web-api";
import { estadoSoporte, avanzarEstadoSolicitud, getSolicitudDate } from "../services/solicitudes";
import { renderIcon } from "./icons";
import { showToast } from "./toast";
import { showConfirmDialog } from "./confirm-dialog";
import { trapFocus } from "./focus-trap";

import { animateModalIn, animateModalOut } from "./motion";

const ISSUE_CATEGORY_LABELS: Record<string, string> = {
  mantenimiento: "Mantenimiento preventivo",
  falla_electrica: "Falla eléctrica o electrónica",
  falla_mecanica: "Falla mecánica",
  falla_operativa: "Falla / dejó de funcionar",
  calibracion: "Calibración / Sensores",
  repuestos: "Repuestos",
  software: "Software Artisan / Conectividad",
  instalacion: "Instalación o puesta en marcha",
  otro: "Otro",
};

export function formatIssueCategory(categoryRaw: unknown): string {
  const key = String(categoryRaw ?? "").trim().toLowerCase();
  if (!key) return "Consulta técnica general";
  if (ISSUE_CATEGORY_LABELS[key]) return ISSUE_CATEGORY_LABELS[key];
  return key
    .replace(/[_-]+/g, " ")
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function escapeHtml(value: unknown): string {
  const entities: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  };
  return String(value ?? "").replace(/[&<>"']/g, (char) => entities[char] ?? char);
}

function formatFechaHora(date: Date | null): string {
  if (!date) return "—";
  return date.toLocaleString("es-CL", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function getEstado(item: SolicitudRemota): string {
  return estadoSoporte(item);
}

function renderEstadoTexto(estado: string): string {
  const labels: Record<string, string> = {
    abierta: "Abierta",
    en_curso: "En atención",
    resuelta: "Resuelta",
    cerrada: "Cerrada",
  };
  const cls = ["resuelta", "cerrada"].includes(estado)
    ? "status-text status-text--done"
    : estado === "en_curso"
      ? "status-text status-text--progress"
      : "status-text status-text--pending";

  return `<span class="${cls}">${labels[estado] ?? estado}</span>`;
}

/** Abre el modal con el detalle completo del ticket de soporte técnico. */
export function openSoporteModal(item: SolicitudRemota): void {
  const estado = getEstado(item);
  const clienteNombre = String(item.clientName ?? "Cliente no registrado").trim();
  const telefono = String(item.clientPhone ?? "").trim();
  const correo = String(item.clientEmail ?? "").trim();
  const ubicacion = String(item.equipmentLocation ?? item.clientAddress ?? item.address ?? "").trim();
  const equipo = String(item.equipmentModel ?? item.modelo ?? "No especificado").trim();
  const categoriaLabel = formatIssueCategory(item.issueCategory);
  const mensaje = String(
    item.issueDescription ?? item.message ?? item.comments ?? item.description ?? "Sin descripción adicional proporcionada.",
  ).trim();
  const fecha = formatFechaHora(getSolicitudDate(item));

  const overlay = document.createElement("div");
  overlay.className = "soporte-modal";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", `Detalle de Soporte - ${clienteNombre}`);

  overlay.innerHTML = `
    <div class="soporte-modal__panel">
      <header class="soporte-modal__header">
        <div class="soporte-modal__header-left">
          <div class="soporte-modal__icon" aria-hidden="true">
            ${renderIcon("headphones", { size: 20 })}
          </div>
          <div>
            <div class="soporte-modal__title-row">
              <h3 class="soporte-modal__title">Solicitud de soporte técnico</h3>
              ${renderEstadoTexto(estado)}
            </div>
            <p class="soporte-modal__subtitle">Ingresada el ${escapeHtml(fecha)}</p>
          </div>
        </div>
        <button type="button" class="app-close-btn soporte-modal__close" data-close aria-label="Cerrar" title="Cerrar">
          ${renderIcon("x", { size: 18 })}
        </button>
      </header>

      <div class="soporte-modal__body">
        <!-- Sección 1: Equipo y Tipo de solicitud -->
        <div class="soporte-modal__section">
          <div class="soporte-modal__grid-2">
            <div class="soporte-modal__card">
              <div class="soporte-modal__card-label">
                ${renderIcon("box", { size: 14 })} Equipo
              </div>
              <div class="soporte-modal__card-val soporte-modal__card-val--highlight">
                ${escapeHtml(equipo)}
              </div>
            </div>

            <div class="soporte-modal__card">
              <div class="soporte-modal__card-label">
                ${renderIcon("clipboardList", { size: 14 })} Tipo de solicitud
              </div>
              <div class="soporte-modal__card-val">
                <span class="soporte-modal__cat-badge">${escapeHtml(categoriaLabel)}</span>
              </div>
            </div>
          </div>

          ${
            ubicacion
              ? `
            <div class="soporte-modal__card" style="margin-top: 10px;">
              <div class="soporte-modal__card-label">
                ${renderIcon("mapPoint", { size: 14 })} Ubicación del equipo
              </div>
              <div class="soporte-modal__card-val">${escapeHtml(ubicacion)}</div>
            </div>`
              : ""
          }
        </div>

        <!-- Sección 2: Mensaje del Cliente -->
        <div class="soporte-modal__section">
          <div class="soporte-modal__section-title">
            ${renderIcon("fileText", { size: 14 })} Descripción del problema
          </div>
          <div class="soporte-modal__message-box">${escapeHtml(mensaje).replace(/\n/g, "<br>")}</div>
        </div>

        <!-- Sección 3: Contacto del cliente -->
        <div class="soporte-modal__section">
          <div class="soporte-modal__section-title">
            ${renderIcon("users", { size: 14 })} Contacto del cliente
          </div>
          <div class="soporte-modal__client-grid">
            <div class="soporte-modal__client-item">
              <span class="soporte-modal__client-label">Nombre:</span>
              <strong class="soporte-modal__client-val">${escapeHtml(clienteNombre)}</strong>
            </div>

            <div class="soporte-modal__client-item">
              <span class="soporte-modal__client-label">Teléfono:</span>
              <span class="soporte-modal__client-val">${escapeHtml(telefono || "—")}</span>
            </div>

            <div class="soporte-modal__client-item">
              <span class="soporte-modal__client-label">Correo:</span>
              <span class="soporte-modal__client-val">${escapeHtml(correo || "—")}</span>
            </div>
          </div>
        </div>
      </div>

      <footer class="soporte-modal__footer">
        <div class="soporte-modal__footer-left">
          ${
            telefono
              ? `
            <button type="button" class="btn btn--secondary btn--sm" data-action="whatsapp">
              ${supportContactIcon("whatsapp")} WhatsApp
            </button>`
              : ""
          }
          ${
            correo
              ? `
            <button type="button" class="btn btn--secondary btn--sm" data-action="correo">
              ${renderIcon("mail", { size: 16 })} Correo
            </button>`
              : ""
          }
        </div>

        <div class="soporte-modal__footer-right">
          ${
            estado === "abierta"
              ? `
            <button type="button" class="btn btn--info btn--sm" data-action="atender">
              ${renderIcon("headphones", { size: 14 })} Atender solicitud
            </button>`
              : ""
          }
          ${
            ["abierta", "en_curso"].includes(estado)
              ? `
            <button type="button" class="btn btn--success btn--sm" data-action="resolver">
              ${renderIcon("check", { size: 14 })} Marcar resuelta
            </button>`
              : ""
          }
        </div>
      </footer>
    </div>
  `;

  document.body.appendChild(overlay);
  animateModalIn(overlay, ".soporte-modal__panel");
  const releaseTrap = trapFocus(overlay);

  let cerrado = false;
  const close = (): void => {
    if (cerrado) return;
    cerrado = true;
    releaseTrap();
    void animateModalOut(overlay, ".soporte-modal__panel").then(() => overlay.remove());
    document.removeEventListener("keydown", handleKey);
  };

  const handleKey = (event: KeyboardEvent): void => {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    }
  };

  overlay.querySelectorAll("[data-close]").forEach((btn) => {
    btn.addEventListener("click", close);
  });

  let pressOnBackdrop = false;
  overlay.addEventListener("pointerdown", (event) => {
    pressOnBackdrop = event.target === overlay;
  });
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay && pressOnBackdrop) close();
  });
  document.addEventListener("keydown", handleKey);

  overlay.querySelector('[data-action="whatsapp"]')?.addEventListener("click", async () => {
    try { await openSupportContact(item, "whatsapp"); }
    catch { showToast({ title: "No se pudo abrir el contacto", message: "Intenta nuevamente.", tone: "error" }); }
  });

  overlay.querySelector('[data-action="correo"]')?.addEventListener("click", async () => {
    try { await openSupportContact(item, "gmail"); }
    catch { showToast({ title: "No se pudo abrir el correo", message: "Intenta nuevamente.", tone: "error" }); }
  });

  const cambiarEstado = async (next: string): Promise<void> => {
    if (next === "resuelta" || next === "cerrada") {
      const confirmado = await showConfirmDialog({
        title: "Cerrar ticket",
        message: `¿Marcar como resuelta la solicitud de ${clienteNombre}? Podrás reabrirla después.`,
        confirmText: "Sí, resolver",
        cancelText: "Cancelar",
        tone: "warning",
      });
      if (!confirmado) return;
    }

    const res = await avanzarEstadoSolicitud(item.id, next);
    if (!res.ok) {
      showToast({
        title: "Error al actualizar",
        message: res.error ?? "No se pudo actualizar el estado.",
        tone: "error",
      });
      return;
    }

    close();
    showToast({
      title: res.queued ? "Cambio guardado sin conexión" : "Ticket actualizado",
      message: res.queued
        ? "La nueva etapa se enviará automáticamente al reconectar."
        : `El ticket quedó ${next === "en_curso" ? "en curso" : next === "resuelta" ? "resuelto" : "abierto"}.`,
      tone: res.queued ? "info" : "success",
      icon: res.queued ? "information" : "check",
    });
  };

  overlay.querySelector('[data-action="atender"]')?.addEventListener("click", () => {
    void cambiarEstado("en_curso");
  });

  overlay.querySelector('[data-action="resolver"]')?.addEventListener("click", () => {
    void cambiarEstado("resuelta");
  });
}

