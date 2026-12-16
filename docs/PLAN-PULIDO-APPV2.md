# Plan de pulido de APPv2

Objetivo: dividir la aplicación en paquetes independientes, revisar cada flujo y
dejarla estable. Cada paquete se puede trabajar y verificar por separado.

> Regla: no tocar la clave de firma de actualizaciones ni la configuración del
> updater. Los precios siguen siendo internos (APPv2/admin), nunca en la web.

## Mapa actual

| Capa | Archivos principales |
| --- | --- |
| Arranque / navegación | `main.ts`, `bootstrap/*`, `ui/startup.ts`, `ui/sidebar.ts` |
| Cotizaciones | `ui/nueva-cotizacion.ts`, `ui/solicitudes-view.ts`, `services/cotizacion-pdf.ts` |
| OT | `ui/ot-view.ts`, `ui/ot-editor-modal.ts`, `services/ot-pdf.ts` |
| Clientes | `ui/clientes-view.ts`, `lib/contact.ts`, `lib/phone-format.ts`, `lib/rut-format.ts` |
| Productos / precios | `ui/productos-view.ts`, `services/catalog.ts`, `services/productos-import.ts`, `services/product-history.ts`, `ui/image-editor.ts` |
| Catálogos | `ui/catalogos-view.ts`, `services/catalog-config.ts` |
| Soporte | `ui/solicitudes-view.ts`, `ui/soporte-modal.ts`, `ui/soporte-create-modal.ts`, `ui/support-contact.ts` |
| Ajustes / configuración | `ui/ajustes-view.ts`, `ui/conexiones-view.ts`, `lib/email.ts`, `lib/secure-store.ts` |
| Sincronización / offline | `services/solicitudes.ts`, `lib/offline-queue.ts`, `lib/pending-changes.ts`, `lib/pending-deletes.ts`, `lib/queue-policy.ts`, `services/offline-snapshot.ts`, `services/pending-save.ts`, `services/queue-executors.ts` |
| Documentos / PDF | `services/cotizacion-pdf.ts`, `services/ot-pdf.ts`, `services/pdf-cache.ts`, `services/document-storage.ts`, `lib/pdf-image.ts`, `lib/pdf-naming.ts`, `ui/pdf-viewer.ts`, `ui/pdf-share.ts`, `ui/pdf-currency.ts` |
| Plataforma Tauri | `src-tauri/src/lib.rs`, `src-tauri/capabilities/default.json`, `services/updater.ts`, `services/pc-master.ts` |
| UI transversal | `ui/context-menu.ts`, `ui/focus.ts`, `ui/focus-trap.ts`, `ui/confirm-dialog.ts`, `ui/toast.ts`, `ui/select-*.ts`, `ui/date-picker.ts`, `ui/pagination.ts`, `ui/chunk-render.ts`, `ui/motion.ts` |
| Calidad | `tests/*`, `lib/dev-backend.ts`, `lib/dev-mode.ts`, `lib/dev-snapshot.ts` |

---

## Paquete 1 — Núcleo, arranque y navegación

**Archivos:** `main.ts`, `ui/startup.ts`, `ui/views.ts`, `ui/sidebar.ts`,
banners, atajos globales.

**Estado: hecho** (build + 119 pruebas OK).

**Revisar**
- [x] `main.ts` concentra arranque, servicios, listeners y navegación. Separado
      en `bootstrap/` (`ui`, `data`, `navigation`, `network`, `services`).
- [x] `views.ts` pintaba estadísticas/estados vacíos de ejemplo antes de los
      datos reales: eliminado.
- [x] `handleViewChange` (no-op) eliminado; la navegación vive en
      `bootstrap/navigation.ts`.
- [x] Errores de arranque: el splash muestra el motivo y permite continuar con
      datos locales.
- [x] Listeners y timers: sin duplicados al re-navegar; se limpiaron filas
      desconectadas de multi-selección.

**Cambios aplicados**
1. `main.ts` reducido a orquestador de fases.
2. Placeholders de `views.ts` eliminados junto con el archivo.
3. Se quitó la doble carga inicial de solicitudes (el polling ya la hace).
4. Se persiste la última sección visitada y se restaura al iniciar.
5. Scroll al inicio y foco al título al navegar con teclado.
6. Atajos globales y menú contextual se ignoran con un modal abierto.
7. Banner de simulación de folios: eliminado.
8. `sidebar.ts` formateado; `initConexionesView` sin parámetro sin uso.
9. Banner offline con plural correcto ("1 cambio" / "N cambios").
10. Splash con aviso de error visible (`role="alert"`).

**Verificación:** arranque en frío, arranque sin red, navegación por todas las
secciones sin errores en consola.

---

## Paquete 2 — Cotizaciones

**Archivos:** `ui/nueva-cotizacion.ts`, `ui/solicitudes-view.ts`,
`services/cotizacion-pdf.ts`, `ui/pdf-currency.ts`, `lib/currency.ts`,
`lib/cotizacion-calc` (pruebas), `lib/cotizaciones/numeracion.ts` (web).

**Revisar**
- [ ] `nueva-cotizacion.ts` (~2.700 líneas): separar estado del wizard,
      render, productos, cliente y acciones. **(Pendiente de extracción.)**
- [x] Flujo borrador/offline/edición: sin dobles creaciones y con cierre de
      modal seguro (el timeout ya no borra el modal siguiente).
- [x] Validaciones: nombre, contacto, correo y RUT con dígito verificador.
- [x] Totales: al editar se conservan moneda, IVA, tipo de cambio y los
      importes originales (`storedUnitPriceClp` / precio USD).
- [x] PDF: caché e invalidación; ya no se abre el visor automáticamente al
      aprobar (queda como acción del aviso).
- [x] Numeración CO: unificada y transaccional (hecho en la web).
- [x] Duplicados legados: botón “Revisar duplicados” en Ajustes, con
      previsualización y confirmación.

**Tareas**
1. Extraer `quote-wizard/state.ts`, `render.ts`, `products.ts`, `totals.ts`.
   **(Pendiente.)**
2. Pruebas de flujo: crear, editar, guardar sin PDF, reintentar.
3. Revisar el estado del borrador al fallar PDF/correo.
4. Botón “Revisar duplicados” en Ajustes. **Hecho.**

**Estado: correcciones aplicadas** (build + 125 pruebas OK).

- Los productos retirados del catálogo se conservan al editar y se marcan
  “Producto fuera del catálogo actual”.
- Aprobar avisa si no hay correo o si se cancela la moneda del PDF.
- Al aprobar, la app navega a **OT** y resalta la orden recién creada.
- “Requiere atención” incluye cotizaciones por aprobar, mantenciones, OT por
  iniciar/entregar, soporte abierto y entregas vencidas o de la semana.
- “Editar Orden de Trabajo” espera el guardado y muestra error si falla.
- Nuevas pruebas de `isValidEmail` y de restauración de moneda/importes.

**Verificación:** crear/editar/aprobar/rechazar, con red y sin red, moneda CLP y
USD, con y sin PDF.

---

## Paquete 3 — Órdenes de trabajo (OT)

**Archivos:** `ui/ot-view.ts`, `ui/ot-editor-modal.ts`, `services/ot-pdf.ts`,
estado/etapas.

**Revisar**
- [ ] `ot-editor-modal.ts` (~1.900 líneas): separar cabecera, cliente,
      productos, pagos, fechas y PDF. **(Pendiente de extracción.)**
- [x] Cambios de etapa y fechas: se validan entrega/despacho contra la emisión.
- [x] Totales/pagos/saldo: se muestra “Saldo a favor” si los abonos superan el total.
- [ ] PDF de OT: cache y datos (serie, garantía, capacitación).
- [x] Envío por correo: manual desde APPv2; MOVIL no lo tiene.
- [x] Numeración OT: transaccional, con rechazo de ocupado y detalle del ocupante.

**Tareas**
1. Extraer secciones del editor a módulos. **(Pendiente.)**
2. Pruebas de transición de estados y cálculo de saldos.
3. Revisar el PDF con OT de mantención y con pagos parciales.

**Estado: correcciones aplicadas** (build + 125 pruebas OK).

- Cerrar con Escape, “Cancelar” o navegando pide confirmación si hay cambios.
- Si falla la sincronización, el editor sigue abierto para reintentar.
- La OT se crea en una sola escritura (los campos de OT viajan en el POST).
- RUT y correo se validan; el número de OT ocupado muestra el detalle del 409.
- Comprobantes limitados por archivo y en total, con compresión de imágenes.
- Ya no se abre el PDF automáticamente al guardar; queda como acción del aviso.
- Si localStorage no puede guardar la copia local, se avisa al usuario.

**Verificación:** crear OT, editar, avanzar etapas, PDF, correo manual.

---

## Paquete 4 — Clientes

**Archivos:** `ui/clientes-view.ts`, `lib/contact.ts`,
`lib/phone-format.ts`, `lib/rut-format.ts`.

**Revisar**
- [x] Identidad del cliente: RUT, teléfono y correo se unen dentro del mismo
      documento; los homónimos con contactos distintos no se mezclan.
- [x] Historial y productos: total del documento y moneda por solicitud.
- [x] Contacto WhatsApp/correo: se valida el correo antes de enviar.
- [x] Rendimiento con muchos clientes: paginación y render por bloques ya existentes.
- [ ] Duplicados de solicitudes que afectan el historial. **(Pendiente de unificar
      con la deduplicación del catálogo.)**

**Tareas**
1. Pruebas de agrupación con datos sucios (teléfonos con formato, email vacío). **Hecho.**
2. Revisar el sheet de historial en ventanas pequeñas.
3. Unificar deduplicación con la del catálogo.

**Estado: correcciones aplicadas** (build + 132 pruebas OK).

- Teléfono canónico compartido (`56` + 9 dígitos).
- Agrupación por RUT, teléfono o correo; el nombre solo si no hay contacto.
- Historial con la moneda real de cada documento y `item.total` como fuente.
- Etiqueta “Total OT” / “Total Cotización” según el documento.
- Cada pedido se muestra como tarjeta separada, con tipo (Cotización/OT/Soporte),
  folio CO y folio OT cuando existen.
- Los tickets de soporte aparecen en el historial del cliente; si no tienen
  contacto, se enlazan por nombre al cliente con teléfono/correo.
- Nuevas pruebas de agrupación (`clientes-groups.test.ts`).

**Verificación:** cliente con varias CO/OT, cliente sin email, cliente con
teléfonos en distintos formatos.

---

## Paquete 5 — Productos y precios

**Archivos:** `ui/productos-view.ts` (~2.300 líneas),
`services/catalog.ts`, `services/productos-import.ts`,
`services/product-history.ts`, `ui/image-editor.ts`.

**Revisar**
- [ ] Archivo monolítico: separar lista, editor, imágenes, variaciones,
      precios e importación. **(Parcial: extraídos `productos-format`,
      `productos-history`, `productos-precios` e `productos-io`; queda el
      editor y la lista.)**
- [x] Imágenes: se preparan localmente y se suben al guardar; al cancelar no
      quedan blobs huérfanos. El borrado de producto limpia sus imágenes.
- [x] Variaciones/colores: precios con confirmación de guardado.
- [x] Precios: CLP/USD con sincronización real y aviso de pendientes.
- [x] Importación Excel/JSON: filas inválidas y motivos antes de importar.
- [x] Sincronización en vivo: las ediciones en vuelo se superponen al snapshot.
- [x] Paridad con el backend DEV para precios, importación y borrado de imagen.

**Tareas**
1. Extraer `productos/` por subflujo. **(Parcial: format, historial, precios e
   importación/exportación extraídos.)**
2. Pruebas del importador con archivos reales (nuevos, actualización, errores).
   **Hecho en WEB (`excel-import.test.ts`).**
3. Revisar el editor de imágenes en pantallas pequeñas.
4. Añadir validación de precios negativos/cero. **Hecho.**

**Estado: correcciones aplicadas** (build + 132 pruebas APPv2 · 68 WEB).

- Editar precio ya no dice “Sincronizado” si el PATCH falló: queda local y avisa.
- El editor de producto confirma antes de descartar cambios.
- Las imágenes se suben al guardar, no al seleccionarlas.
- Importación muestra filas omitidas y el motivo antes de aplicar.
- Precio 0 pide confirmación; variaciones y producto avisan al guardar.
- Borrado de producto elimina sus imágenes del Blob/local.
- Los snapshots respetan las ediciones en vuelo para no revertir la UI.

**Verificación:** CRUD completo, importación, cambio de precio, sincronización
entre APPv2 y web.

---

## Paquete 6 — Catálogos

**Archivos:** `ui/catalogos-view.ts`, `services/catalog-config.ts`.

**Revisar**
- [x] Editor de catálogos/categorías: validación de duplicados y confirmación con
      productos vinculados.
- [x] Persistencia y caché: guardados en cola y reversión a la última versión
      confirmada si falla la red.
- [x] Previsualización y estados vacíos.
- [x] Sincronización con la web: ya no se queda una edición local si el PUT falla.

**Tareas**
1. Pruebas de guardado y recarga. **(Hecho: `catalog-config.test.ts` cubre guardado,
   caché y rechazo de la web.)**
2. Revisar el estado si falla la red. **Hecho.**
3. Confirmar que no se muestran precios en la web.

**Estado: correcciones aplicadas** (build + 132 pruebas APPv2 · 68 WEB).

- Los cambios se guardan en orden; ya no se pierde el segundo cambio por
  `catalogConfigBusy`.
- Si falla el guardado, se restaura la última configuración confirmada.
- Al eliminar un catálogo/categoría se avisa cuántos productos quedarán sin
  referencia válida.
- No se puede borrar el último catálogo.

**Verificación:** guardar/recargar, fallo de red, borrado con productos.

---

## Paquete 7 — Soporte técnico

**Archivos:** `ui/solicitudes-view.ts` (soporte),
`ui/soporte-modal.ts`, `ui/soporte-create-modal.ts`, `ui/support-contact.ts`.

**Revisar**
- [x] Separación “Recibidas desde la web” / “Creadas en la app” con etiqueta
      visible junto al cliente.
- [x] Mantenciones: solo en Soporte, en su bloque separado. Al aprobarlas
      quedan “Aprobada” y **siguen en Soporte**; no pasan a OT.
- [x] Estados y acciones: atender, resolver y reabrir visibles y con confirmación.
- [x] Creación desde la app: validaciones, idempotencia estable y cola offline.
      Adjuntos/fotos quedan pendientes.
- [x] Contacto WhatsApp/correo: correo por SMTP configurado y Gmail como respaldo.

**Tareas**
1. Pruebas de creación y cambio de estado.
2. Revisar contadores/badges.
3. ~~Revisar el flujo de mantención aprobada → OT.~~ Ahora la mantención
   aprobada se queda en Soporte.

**Estado: correcciones aplicadas** (build + 134 pruebas APPv2).

- “Atender”, “Resolver” y “Reabrir” visibles en la tabla y en el modal.
- Confirmación al resolver y aviso de éxito o cola offline.
- El formulario confirma antes de descartar y valida teléfono/correo.
- La clave de idempotencia se genera al abrir el formulario.
- Crear soporte sin conexión queda en cola y se envía al reconectar.
- El correo usa el SMTP configurado; si no existe, abre Gmail.
- Etiqueta de origen en cada ticket.
- Aprobar una mantención ya no la mueve a OT: queda en estado “Aprobada” dentro
  de Soporte técnico, con el botón Aprobar oculto.

**Verificación:** crear ticket, cambiar estados, reabrir, contactar, offline.

---

## Paquete 8 — Ajustes y configuración

**Archivos:** `ui/ajustes-view.ts`, `ui/conexiones-view.ts`,
`lib/email.ts`, `lib/secure-store.ts`, `lib/company.ts`.

**Revisar**
- [x] Correo: validación, contraseña fuera del GET general y nube opcional.
- [x] Respaldos: restauración JSON por fusión, fecha y tamaño visibles.
- [x] Equipo: perfiles, activar/desactivar con confirmación, colores.
- [x] Sitio web: confirmación antes de publicar o poner “Muy pronto”.
- [x] Conexiones: equipos, FCM, estado y reintento manual.
- [x] Estado de los switches: refresco al entrar y al recuperar foco.
- [x] Estados y folios sin cápsulas: texto plano con color semántico.

**Tareas**
1. Pruebas de guardado/carga de cada pestaña.
2. Revisar textos de error y estados de carga.
3. Separar la vista en subpaneles (pendiente, sin bloquear).

**Estado: completado** (build + 135 pruebas APPv2 · 68 WEB · cargo check).

- La contraseña de Gmail ya no viaja en el GET normal; solo con `includePassword=true`.
- Su campo no se precarga; se muestra bajo demanda.
- Se valida correo y contraseña de aplicación de 16 caracteres en la app y en la API.
- La casilla de nube refleja si existe copia compartida y solo se borra si se
  desmarca a conciencia (con aviso si no hay conexión).
- “Desvincular” pide confirmación y avisa si la copia en la nube no se pudo quitar.
- Perfiles: crear, editar y desactivar avisan el resultado; desactivar pide
  confirmación y conserva el historial de revisiones.
- Restaurar un JSON fusiona por ID en el respaldo local, con vista previa y confirmación.
- El respaldo muestra fecha y tamaño del SQLite.
- Publicar o poner el sitio en “Muy pronto” pide confirmación.
- Ajustes se refresca al entrar y al volver a la ventana, sin pisar lo que el
  usuario está escribiendo en Correo.
- Estados, etiquetas y folios pasan de `status-pill` a `status-text` en toda la
  app (sin fondo, borde ni punto); los folios del historial dejan de ser cápsulas.

**Verificación:** guardar correo, restaurar respaldo, crear/desactivar perfil,
publicar sitio, cambiar pestañas.

---

## Paquete 9 — Sincronización, offline y delta

**Archivos:** `services/solicitudes.ts`, `lib/offline-queue.ts`,
`lib/pending-changes.ts`, `services/offline-snapshot.ts`,
`services/pending-save.ts`, `services/queue-executors.ts`, `lib/network.ts`.

**Revisar**
- [x] Consistencia entre snapshot, cola offline, delta y overrides locales.
- [x] Reintentos e idempotencia (crear/editar/borrar).
- [x] Conflictos entre equipos (mismo documento).
- [x] Cursor delta, tumbas y ventanas de reloj.
- [x] Cambios propios vs cambios remotos.
- [x] Estado de red y mensajes al usuario.

**Tareas**
1. Matriz de pruebas: crear/editar/borrar online, offline y reconexión.
2. Simular dos equipos editando a la vez.
3. Revisar el snapshot antiguo (>7 días) y la carga completa.
4. Pruebas de la cola con fallos 4xx/5xx.

**Estado: completado** (build + 148 pruebas APPv2 · 73 WEB · cargo check).

- La cola distingue errores reintentables (sin red, 429, 5xx) de definitivos
  (4xx). Los definitivos se apartan en `queue-rejected:` y avisan con un toast;
  antes una operación inválida bloqueaba la cola para siempre.
- El orden se conserva **por documento**: un documento bloqueado no detiene a
  los demás. Tras 10 intentos reintentables se aparta para no bloquear.
- Las operaciones de tipo desconocido (versión anterior) se apartan en vez de
  atascarse.
- Un borrado encolado se marca como pendiente y no reaparece en los refrescos
  hasta que el servidor confirma (404 al borrar cuenta como éxito).
- Las cotizaciones y tickets creados sin conexión se muestran al instante
  (`pendienteSync`) y se conservan durante los refrescos hasta llegar al
  servidor.
- Solo se sincronizan precios y se recarga la lista si el flush envió algo y no
  quedó nada bloqueado; así un fallo no borra el cambio optimista de la vista.
- El snapshot guarda `syncedAt` real (distinto de la hora de guardado): un
  snapshot de más de 7 días fuerza carga completa aunque la app se haya abierto.
- Si el usuario borra lo último que había, el snapshot queda vacío y no
  reaparecen documentos eliminados al reabrir sin red.
- Aprobar/rechazar sin conexión aplica el estado en la vista (antes esperaba al
  refresco).
- La red se marca `online` tras un refresco exitoso (no solo con la sonda).
- **Cursor delta (WEB):** con colecciones limitadas por separado, el cursor ya
  no avanza al máximo global cuando una colección se saturó (podía saltarse
  cambios de la otra para siempre). Lógica aislada en `lib/delta-cursor.ts`.
- Conexiones muestra los cambios pendientes y las operaciones rechazadas, con
  opción de limpiar el registro.
- Conflictos entre equipos: última escritura gana (PATCH); los cambios locales
  pendientes se superponen a la vista hasta guardarse.

**Verificación:** crear/editar/borrar sin conexión, reconectar, forzar 409 y 500,
reabrir con snapshot viejo y con la lista vacía.

---

## Paquete 10 — Documentos y PDF

**Archivos:** `services/cotizacion-pdf.ts`, `services/ot-pdf.ts`,
`services/pdf-cache.ts`, `services/document-storage.ts`,
`ui/pdf-viewer.ts`, `ui/pdf-share.ts`, `ui/pdf-currency.ts`.

**Revisar**
- [x] Totales/IVA/moneda: misma lógica en cotización y OT.
- [x] Cache: invalidación al editar, numerar o cambiar moneda.
- [x] Almacenamiento: rutas, nombres, duplicados, limpieza.
- [x] Visor: zoom, páginas, teclado, cierre.
- [x] Compartir: Windows/hoja nativa.
- [x] Adjuntos de correo (tamaño y nombre).

**Tareas**
1. Extraer estilos y totales comunes a un módulo.
2. Pruebas de PDF con CLP/USD, exento, mantención y pagos.
3. Revisar el tamaño de PDFs con imágenes.

**Estado: completado** (build + 165 pruebas APPv2 · 6 pruebas Rust).

- Cotización y OT calculan neto/IVA/total con la misma función
  (`computeDocumentTotals`); el IVA en USD es 21 % y CLP 19 %.
- **Corregido el mantenimiento en USD**: el PDF trataba el monto como total con
  IVA incluido, pero la app y el servidor lo tratan como neto + 21 %. Ahora el
  PDF coincide con lo guardado.
- **Corregido el exento**: los PDF de cotización y OT aplican `aplicaIva` del
  documento (antes siempre mostraban IVA).
- La etiqueta del IVA (`IVA` / `IVA 21%`) se comparte en `lib/currency.ts`.
- Los nombres de archivo se centralizan en `lib/pdf-naming.ts`: `CO 03240.pdf`
  y `OT-01286.pdf`, con sufijo `-USD` para no sobrescribir el oficial en CLP.
- Las cotizaciones ahora **sí quedan en la carpeta Cotizaciones** del respaldo
  local (antes solo se guardaban las OT).
- **Imágenes**: se reducen a 720 px y se convierten a JPEG antes de incrustarse.
  Un canvas bloqueado por CORS o una imagen lenta ya no dejan la generación
  colgada: se omite la imagen y el PDF sigue.
- Caché en memoria con tope de 12 PDFs; al reemplazar o invalidar se libera la
  URL del blob anterior. Descargar usa una URL temporal propia.
- Al editar una solicitud se invalidan los PDFs en CLP y USD (cotización y OT).
- El visor conserva página, zoom, ajuste al ancho, rotación, impresión,
  renombrado, selector de moneda y trampa de foco con Escape.
- Compartir usa el panel de Windows (`share_pdf`) en escritorio y la hoja nativa
  en navegador; nunca descarga ni envía solo.
- El adjunto del correo se guarda con el nombre visible del PDF (incluida la
  moneda) en la carpeta temporal.
- Las plantillas visuales de cotización y OT siguen siendo distintas a
  propósito; lo compartido (totales, nombres, imágenes, etiquetas) está
  extraído.

**Además — deshacer en Actividad reciente**
- Cada evento reversible muestra “Deshacer” al pasar el cursor.
- Estados: vuelve al estado anterior (avisa si la OT o el folio se conserva).
- Edición, observación, entrega y monto: reenvía los valores anteriores.
- Creación, eliminación y folios no ofrecen deshacer.

**Verificación:** generar PDF CLP/USD de cotización y OT (los dos nombres quedan
en sus carpetas), editar y regenerar, compartir, imprimir y deshacer un cambio.
Pruebas: totales CLP/USD/exento/mantención, nombres y escalado de imágenes.

---

## Paquete 11 — Plataforma Tauri

**Archivos:** `src-tauri/src/lib.rs`, `capabilities`, `services/updater.ts`,
`services/pc-master.ts`, `services/updater`.

**Revisar**
- [x] Comandos: errores claros, timeouts, archivos temporales.
- [x] Actualizador: no tocar firma; revisar UX de descarga/errores.
- [x] PC Master: backup automático, restauración, carpeta.
- [x] Keychain: secreto, Gmail, instancia.
- [x] Cierre limpio y recuperación.

**Tareas**
1. Revisar logs y mensajes de error de comandos.
2. Probar actualización y backup en una instalación real
   (pendiente: requiere un `.exe` instalado y conexión).

**Estado: completado en código** (6 pruebas Rust · 165 APPv2 · build OK).

- **Nombres de archivo saneados** en Rust: `save_pdf_document` y
  `save_export_temp` se quedan solo con el nombre (sin rutas) y limpian
  caracteres reservados; `..\..\algo` ya no puede escribir fuera de la carpeta.
  La categoría del documento se limita a Cotizaciones/OT/Documentos.
- **Adjuntos de correo validados**: `send_email` solo adjunta archivos que
  estén dentro de la carpeta temporal o de datos de la app, y ambos lados se
  canonicalizan antes de comparar.
- **Errores con contexto** en escritura de PDFs, exportaciones, Gmail y adjuntos
  (antes eran mensajes del sistema operativo).
- **Sin cuelgues**: `send_email` y `full_backup_save` corren fuera del hilo de
  la interfaz; el SMTP tiene timeout de 25 s.
- **Temporales con limpieza**: las exportaciones viven en
  `temp/fica-tostadores` y se borran automáticamente después de 7 días.
- **Actualizador**: sin tocar la firma ni los endpoints; al fallar muestra el
  motivo y ofrece “Reintentar”.
- **PC Master**: si el respaldo automático falla 3 veces seguidas, avisa una
  sola vez y remite a Ajustes → Respaldos. La restauración JSON ya estaba.
- **Keychain y cierre limpio**: revisados; sin cambios (secreto, Gmail e
  instancia en el llavero/SQLite, y aviso de cierre inesperado ya existente).
- Pruebas Rust nuevas: saneado de nombres y validación de rutas de adjuntos.

**Verificación:** instalar el `.exe`, actualizar desde una versión anterior y
respaldar/restaurar; en desarrollo, `cargo test --lib`.

---

## Paquete 12 — UI transversal y accesibilidad

**Archivos:** `ui/context-menu.ts` (ya pulido), `ui/focus.ts`,
`ui/confirm-dialog.ts`, `ui/toast.ts`, `ui/select-*.ts`,
`ui/date-picker.ts`, `ui/pagination.ts`, `ui/chunk-render.ts`, `ui/motion.ts`.

**Revisar**
- [x] Teclado: Tab, Enter, Escape, flechas en menús/selectores.
- [x] Foco: trampa en modales, retorno al cerrar.
- [x] `aria-*`, contraste, lectores de pantalla (roles y avisos revisados).
- [x] Movimiento reducido.
- [x] Listas largas: paginación/chunking y scroll.
- [x] Responsive en ventanas pequeñas (revisión de puntos de quiebre).

**Tareas**
1. Auditoría de teclado en cada modal.
2. Revisar los `innerHTML` con datos externos (escape).
3. Pruebas visuales en 1366×768 y ventana angosta.
   (Pendiente: requiere abrir la app y revisar a ojo.)

**Estado: completado** (build + 169 pruebas APPv2).

- **Trampa de foco reutilizable** (`ui/focus-trap.ts`): Tab queda dentro del
  diálogo, con pila para modales anidados (una confirmación sobre el editor) y
  retorno del foco al cerrar. Se aplicó a cotización, soporte, historial de
  clientes, actualización, selector de operador, selector de moneda, alta de
  soporte y variaciones de producto.
- **Calendario navegable con teclado**: flechas (día/semana), Home/End, PageUp/
  PageDown, Escape, un solo día tabulable (roving tabindex) y foco inicial en
  el día seleccionado. Enter/Space seleccionan.
- **Diálogos seguros**: título, mensaje y botones de confirmación/prompt se
  escapan (antes se insertaban como HTML) y el listener de teclado se retira
  siempre al cerrar (antes Enter quedaba bloqueado tras cerrar con clic).
- **Toasts accesibles**: los botones de acción se escapan y el aviso se pausa
  al pasar el mouse o al enfocar un botón, en vez de cerrarse mientras se lee.
- **Menús y selectores**: siguen con flechas, Enter y Escape; los flotantes
  (calendario, menú de select) se marcan para no ser expulsados por la trampa.
- **Movimiento reducido dinámico**: se consulta en cada animación, no solo al
  cargar la página.
- **Paginación probada**: 4 pruebas de conteo, tramo y límites.

**Verificación:** tabular por un modal sin salir, abrir/cerrar confirmaciones,
recorrer el calendario solo con teclado y revisar en ventana angosta.

### Selección múltiple — correcciones

- **La barra de acciones no se montaba**: `renderToolbar` creaba el elemento pero
  nunca lo agregaba al DOM, así que no se podía aprobar/rechazar/borrar en masa.
- **La barra se quitaba al pulsarla**: `pruneStaleRows` la eliminaba en cada
  `pointerdown`; ahora solo oculta filas/cuenta obsoletas y la barra queda
  clickeable.
- **Controles de fila**: Ctrl/Shift+clic sobre un botón de la fila ya no lo
  intercepta; el botón funciona normal.
- **Marquesina**: solo comienza dentro de `.content` (no en barra lateral o
  cabecera) y se cancela si el botón se suelta fuera de la ventana.
- **Foco entre vistas**: `clearSelection` reinicia el ancla de Shift; no se
  mezclan filas de tablas distintas.
- **Re-render**: un `MutationObserver` poda las filas desconectadas y actualiza o
  oculta la barra, sin contadores fantasma.

### Actividad reciente — deshacer

- **Estado híbrido**: deshacer una aprobación devolvía a “Pendiente” pero dejaba
  `enOT: true`; la solicitud desaparecía de Cotizaciones y de OT. Ahora vuelve a
  Cotizaciones (`enOT: false`), se limpian producción/`aprobadaAt` y **se
  conserva el folio OT reservado** para reutilizarlo si se vuelve a aprobar.
- **Título y navegación**: el evento inverso se muestra como “Cotización CO …” y
  navega a Cotizaciones, no a OT.
- **Doble deshacer**: el evento original se elimina del registro al deshacerlo,
  para que no quede una acción repetible con el mismo cambio.
- **Web**: `/estado` actualiza `cotizacionEstado` para todos los estados de
  cotización y limpia `enOT`/producción al volver desde OT. MOVIL replica el
  mismo ajuste en su estado local.
- Prueba nueva de la actividad inversa (título, vista y estado a restaurar).

### Scroll al re-renderizar listas

- Aprobar una mantención re-renderiza Soporte y la página saltaba arriba porque
  el contenedor se reiniciaba antes de restaurar el scroll.
- `renderRowsChunked` acepta la posición previa y Cotizaciones, Soporte, Clientes
  y Productos la conservan al reconstruir la tabla.

### Fechas y numeración manual

- Menú contextual de Cotizaciones, OT y mantenciones: **“Cambiar fecha de
  creación”** abre el calendario existente y actualiza `createdAt` y
  `fechaEmision` (la fecha visible y del PDF).
- La API `PATCH`/`POST` de solicitudes acepta `createdAt`; la fecha se guarda a
  mediodía local para no cambiar de día por zona horaria.
- Los cambios de número CO/OT siguen en sus vistas correspondientes.
- **Borrar libera el folio**: si era el último número, el contador retrocede para
  que el automático lo reutilice; si no, queda disponible para escribirlo a mano.
  Las tumbas de 30 días ya no ocultan un documento vivo que reutilice el número.
- **Mantenciones con serie CM**: las nuevas cotizaciones de mantención usan
  `CM 00001`, `CM 00002`… con contador independiente; las mantenciones antiguas
  conservan su número CO. El editor y el PDF muestran el prefijo real.
- **Origen App/Web**: la etiqueta y el filtro usan el campo `source` (y
  `clienteAppId` en registros antiguos) ya presente en las solicitudes; no
  agregan lecturas a Firestore.

### Actualizaciones

- Tras un error al buscar actualizaciones, el botón manual **puede reintentarse
  de inmediato**; el backoff de 30 minutos queda solo para las comprobaciones
  automáticas. El aviso de error incluye un botón “Reintentar”.

---

## Paquete 13 — Calidad y observabilidad

**Archivos:** `tests/*`, `lib/dev-backend.ts`, `lib/dev-mode.ts`,
`lib/dev-snapshot.ts`.

**Revisar**
- [x] Cobertura de flujos críticos (32 archivos, 170 pruebas APPv2; 73 WEB).
- [x] Paridad DEV vs API real (endpoints nuevos).
- [x] Errores silenciosos: `catch {}` y `console.error` sin aviso.
- [x] Logs útiles sin datos sensibles.
- [x] Rendimiento: arranque, listas, PDF.

**Tareas**
1. Pruebas de integración de los paquetes 2, 3, 9 y 10.
2. Completar el backend DEV para los endpoints migrados.
3. Revisar los `catch` que ocultan fallos.

**Estado: completado** (build + 170 pruebas APPv2 · 73 WEB · 6 Rust).

- **Paridad DEV**: se agregaron los endpoints que la app ya usaba y que el
  backend simulado no respondía: `ping`, `site-mode` (GET/PUT), `fcm-devices`
  (GET/DELETE), `cleanup-duplicados` y `devices/:id/alias`. Antes `ping`
  devolvía 404 en DEV y la app se marcaba como sin conexión.
- **Prueba de paridad**: un test recorre esos endpoints y verifica sus
  respuestas (incluido el alias persistido).
- **Errores no controlados**: `main.ts` registra `error` y
  `unhandledrejection` con prefijo `[app]`, sin mostrar toasts al usuario.
- **Arranque medible**: una línea `console.info` con la versión y los ms hasta
  tener la UI lista.
- **Logs**: revisados; ninguno imprime contraseñas, tokens ni secretos.
- **Cobertura**: delta sync, cola offline con 4xx/5xx, tumbas, snapshot viejo,
  totales de PDF (CLP/USD/exento/mantención), nombres y tamaño de imágenes,
  agrupación de clientes, actividad con deshacer, paginación y DEV.
- **Rendimiento**: listas paginadas (30) y por lotes; PDF con caché y tope de
  memoria; imágenes reducidas; arranque por fases sin bloquear la UI.

**Verificación:** `npm test` en APPv2 y WEB, `cargo test --lib`, y revisar en
consola el tiempo de arranque y que no haya errores `[app]` no controlados.

---

## Prioridad recomendada

| Prioridad | Paquete | Motivo |
| --- | --- | --- |
| P0 | 9. Sincronización/offline | Base de datos: pérdida/duplicados |
| P0 | 2 y 3. Cotizaciones y OT | Núcleo diario |
| P1 | 5. Productos y precios | Flujo más grande y frágil |
| P1 | 4. Clientes | Historial y contacto |
| P1 | 10. Documentos/PDF | Documentos formales |
| P2 | 8 y 7. Ajustes y Soporte | Configuración y tickets |
| P2 | 1 y 12. Arranque/UI | Pulido y accesibilidad |
| P3 | 6, 11 y 13 | Catálogos, plataforma y calidad |

## Definición de “pulido” por paquete

- Sin errores en consola en el flujo feliz y en los errores esperados.
- Estados de carga, vacío y error visibles.
- Validaciones de entrada y mensajes claros.
- Sin duplicados ni pérdida de datos.
- Pruebas automatizadas de la lógica crítica.
- Funciona sin red y al reconectar.
- Teclado y ventanas pequeñas.

## Primer paso sugerido

Empezar por el **paquete 9 (sincronización/offline)** con una matriz de pruebas
y dos equipos simulados. Después **productos** (paquete 5), que es el archivo más
grande y el que más partes toca.
