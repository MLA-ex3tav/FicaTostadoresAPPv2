# Design System · Fica Tostadores App v2

## Dirección visual vigente

La capa `src/minimal-ui.css`, cargada después de `src/styles.css`, define
la presentación actual: blancos y grises neutros en modo claro, carbón neutro
en oscuro y naranja reservado a acciones y selección. Sin fondos café ni
tipografía serif. Los títulos usan la fuente sans de la aplicación, en
sentence case; las superficies son planas y los bordes sutiles. Los indicadores
mantienen su tamaño al pasar el cursor, para evitar superposiciones.
Estos criterios prevalecen sobre los valores históricos descritos abajo.

Guía de diseño de la aplicación de escritorio. Define la identidad visual,
los tokens, los componentes y las reglas de implementación. La fuente de
verdad es `src/styles.css`; este documento describe cómo y por qué.

> **Diseño propio (minimalista).** La App v2 comparte con
> FicaTostadoresMOVIL la tipografía (Inter/Oswald) y el acento `#e85d04`,
> pero adopta un lenguaje **minimalista** propio: superficies planas, bordes
> sutiles, radios moderados y sin gradientes ni brillos decorativos.

## 1. Principios

- **Acero y calor**: superficies neutras tipo metal + acento naranja "fuego"
  que evoca el tostado. Sin tintes azulados, sin gradientes decorativos.
- **El acento se reserva**: el naranja solo se usa para acciones primarias,
  estados activos y momentos puntuales (nunca para decoración masiva).
- **Jerarquía tipográfica**: títulos en Oswald (display), cuerpo en Inter.
- **Calma en movimiento**: transiciones cortas (140–320 ms) con easing
  `cubic-bezier(0.22, 1, 0.36, 1)`; nunca movimiento constante.
- **Accesibilidad primero**: foco visible en `--accent`, soporte de
  `prefers-reduced-motion`, contraste AA en textos.
- **Sin pills, nunca**: ningún estado, etiqueta, folio, dato o versión se
  encierra en una cápsula (`border-radius` tipo pill, fondo redondeado o borde
  cerrado). Siempre es texto plano con color semántico y, si acaso, una
  flecha o separador. Esta regla aplica a toda la interfaz.

## 2. Tipografía

| Rol            | Fuente     | Peso  | Uso                                             |
| -------------- | ---------- | ----- | ----------------------------------------------- |
| Display        | Oswald     | 400+  | Títulos de vista, números grandes, encabezados  |
| Sans / UI      | Inter      | 100–900 | Cuerpo, tablas, botones, formularios           |
| Mono (números) | Inter tabular | – | Folios, precios, valores (alineación de columnas) |

Base: `15px`, `line-height: 1.55`. Nada de `letter-spacing` excesivo salvo
eyebrows (microetiquetas en mayúsculas con `0.6px`).

## 3. Color

### Modo oscuro (por defecto)

| Token                 | Valor        | Uso                                  |
| --------------------- | ------------ | ------------------------------------ |
| `--bg-main`           | `#12151a`    | Fondo general                        |
| `--bg-sidebar`        | `#1a1e26`    | Sidebar / navegación                 |
| `--bg-card`           | `#1c2027`    | Tarjetas y paneles                   |
| `--bg-elevated`       | `#242933`    | Modales, menús, popovers             |
| `--input-bg`          | `#1c2027`    | Campos de formulario                 |
| `--text-primary`      | `#eef0f3`    | Texto principal                      |
| `--text-secondary`    | `#bcc2c9`    | Texto secundario                     |
| `--text-muted`        | `#9aa2ab`    | Pistas, placeholders                 |
| `--border-subtle`     | `rgba(238,240,243,.12)` | Bordes de superficies     |
| `--accent`            | `#e85d04`    | Acción primaria, estados activos     |
| `--accent-hover`      | `#ff6b0a`    | Hover del acento                     |

### Estados semánticos

| Token       | Valor      | Uso                          |
| ----------- | ---------- | ---------------------------- |
| `--success` | `#3ecf8e`  | OK, entregado, sincronizado  |
| `--warning` | `#f5a623`  | Avisos, pendiente            |
| `--info`    | `#4da3ff`  | Información, en progreso     |
| `--danger`  | `#e5484d`  | Errores, borrar, inesperado  |

> Los semánticos son idénticos en ambos temas y en ambas apps (desktop/móvil).

### Modo claro

Café claro tirando a blanco: fondo `#efe8df`, sidebar `#f7f2ea`, tarjetas y
elevados `#ffffff`, hover `#e9e0d3`. Textos en tonos café `#2c2620` /
`#5c463c` / `#8a7368`. Mismo acento `#e85d04` y hover `#ff6b0a`.

## 4. Forma, sombra y espacio

| Token            | Valor                                              |
| ---------------- | -------------------------------------------------- |
| `--radius`       | `12px` (modales, paneles, tarjetas)                |
| `--radius-sm`    | `8px` (inputs, buttons)                            |
| `--shadow-sm`    | `0 1px 2px rgba(0,0,0,.24)`                        |
| `--shadow`       | `0 2px 12px rgba(0,0,0,.28)`                       |
| `--sidebar-width`| `268px` (72px colapsado)                           |

Regla: la sombra se usa para elevar superficies flotantes (modal, menú,
toast), nunca para decorar tarjetas estáticas.

> **Diseño minimalista.** La App v2 evita gradientes decorativos, brillos y
> radios exagerados: superficies planas, bordes sutiles, un único acento.
> Tampoco usa **pills**: los estados y etiquetas son texto coloreado, no
> cápsulas. El diseño toma distancia del estilo "pill/glow" del móvil para
> priorizar calma y densidad de información.

## 5. Componentes clave

### Botones (`btn`)
- **Planos**: `border-radius: 8px`, sin gradientes ni sombras de brillo.
- **`btn--primary`**: fondo plano `var(--accent)` con texto blanco; hover
  con `var(--accent-hover)`. Sin mayúsculas forzadas.
- **`btn--secondary`**: transparente con borde `--border-strong`.
- **`btn--success/danger/info/stage`**: estilo tinte (fondo `color-mix 14%`
  + borde `color-mix 28%`); al hover se rellenan con el color sólido.
- `:disabled` con opacidad y `grayscale(40%)`.

### Estados y etiquetas (sin pills)
- Los estados se muestran como **texto plano con color semántico** (`warning`,
  `info`, `success`, `danger`) y peso 600. Sin cápsula, sin borde, sin fondo y
  sin punto.
- Colores de estado: `Pendiente` y `En revisión` → `warning`; `Aprobada` /
  `Aprobada (OT)` → `success`; `Rechazada` → `danger`; `En producción` y
  `En curso` → `info`; `Terminada`, `Entregada`, `Resuelta` y `Cerrada` →
  `success`.
- Aplica a tablas, actividad reciente, ajustes, conexiones y tarjetas: ningún
  estado usa `border-radius: 999px` ni relleno tintado.
- Los folios y valores usan texto tabular. Un cambio se lee como
  `Antes → Después` con ambos valores coloreados, separados por una flecha;
  no se usan chips ni cápsulas.
- Los cambios de estado se comunican por color y jerarquía tipográfica, no por
  forma.

### Navegación lateral (`sidebar` / `nav-item`)
- Filas simples icono + texto con `border-radius: 12px`.
- **Activo**: tinte sutil `--sb-item-active-bg` + texto/icono en acento
  (sin círculos ni gradientes).
- **Badge**: número en acento, sin caja de color; en modo colapsado va
  anclada arriba a la derecha del icono.

### Stats (`stats-grid` / `stat-card`)
- Valor en Oswald con `font-variant-numeric: tabular-nums`, label en
  mayúsculas con `0.06em`. Sin glow: el color del tono se aplica plano.

### Toast (`toast`)
- El título lleva el color de lo que pasó: rojo error, verde éxito, ámbar aviso;
  lo informativo va neutro.
- Bloque con `border-radius: var(--radius)`, icono en cuadrado redondeado
  con tinte del estado, cierre redondo. Columna inferior derecha.

### Modales (`confirm-dialog`, `update-modal`)
- Panel `var(--radius)` (12px), overlay oscurecido; actualización con barra
  de progreso fina (track teñido del acento, bar sólida del acento).

### Pantallas vacías (`estado-vacio.ts`)
- Dicen por qué no hay nada y dejan el botón a mano: crear (naranja), limpiar la
  búsqueda o ir a la sección (secundario). `htmlVacio` pulsa un botón que ya
  existe en la pantalla, no repite su lógica.
- «No se pudo cargar» nunca se muestra como «no hay»: lleva «Reintentar».

### Ventanas (`ventana.ts`)
- Las anteriores a `abrirVentana` (producto, precios, cotización, historiales,
  soporte, confirmaciones) se igualan en `ventana-comun.css`: título de 18 px sin
  ícono, sin líneas divisorias, campos de 42 px, botones a la derecha del pie.
- Base para ventanas nuevas: `abrirVentana` pone título, X, foco y cierre;
  Escape cierra solo la de encima. Tres tamaños: `chica` (formularios),
  `media` (elegir de una lista) y `grande` (detalle).
- Los errores van bajo su campo con `marcarError`, no en un aviso flotante.
- Catálogos y categorías usa una sola ventana de detalle: categorías a la
  izquierda y productos de lo elegido a la derecha. La lista muestra cada
  catálogo con sus categorías debajo.
- Quitar un producto no pide confirmación: se ofrece «Deshacer».
- La categoría de un producto es opcional: si no tiene, no se escribe nada en su
  ficha. «Sin categoría» solo se usa para filtrar o elegir.

### Envío de correos (`correo-vuelo.ts`)
- Todo correo sale con `enviarConAvion`: el avión espera mientras se envía y
  despega solo cuando se confirma; si falla, se cae. Reemplaza al aviso «Correo enviado».
- Al caer no lleva texto: el aviso dice que no salió, por qué y ofrece «Reintentar».
- El mensaje va con formato (`lib/correo-html.ts`: logo, texto, resumen, datos de
  la empresa) y con su versión en texto simple. La web tiene una copia de la
  plantilla para el móvil: se cambian juntas. Sin precios: están en el PDF.

### Banner de conectividad (`fica-banner`)
- Barra delgada full-width en el borde superior (offline rojo, pendiente
  naranja), sin empujar contenido.

### Modal de actualización (`update-modal`)
Modal centrado con fondo oscurecido y blur. Cabecera con icono en círculo
(acento), versiones actual → nueva como texto plano (sin pills), bloque de
changelog con scroll propio y acciones "Más tarde" / "Descargar e instalar".
Durante la descarga se ocultan las acciones y se muestra una barra de progreso.
- Código: `src/ui/update-modal.ts`, integrado en `src/services/updater.ts`.

### Menús contextuales (`ui/context-menu.ts`)
Radio 10px (opciones 6px). Encabezado con el cliente y el folio, y la fila de
origen marcada. Mismo orden en toda la app, armado con `agruparMenu`: ver y
editar → cambios de estado → contactar, documentos, número y fecha → eliminar.
Editar usa `pencil` y eliminar `trash`. Se manejan con flechas, Inicio/Fin,
Enter, Esc y la inicial de la opción; mientras están abiertos el teclado no
llega a la ventana de atrás.

### Diálogos (`confirm-dialog`)
Overlay `z-index: 99999`, panel centrado con icono tonal (danger/warning/info),
título, mensaje y acciones. Cierre con Esc, Enter o clic en el backdrop.

### Toasts (`toast`)
Columna inferior derecha, tonos por estado, con acciones opcionales y cierre
manual. Autocierre por defecto 10 s (0 = persistente). Se apilan sin taparse; los
que ya estaban se ocultan mientras hay una ventana abierta.
- **Rechazar** es inmediato y ofrece «Deshacer» (`ui/deshacer.ts`).
- **Correo no enviado**: queda fijo con «Reintentar» (`ui/correo-aprobacion.ts`).

### Error de carga (`ui/error-carga.ts`)
Sin datos: panel con el motivo y «Reintentar», y los contadores muestran `—`,
nunca `0`. Con datos guardados: una línea sobre ellos con la hora de los datos.
Los mensajes técnicos se traducen en `lib/error-texto.ts`.

## 6. Movimiento

- Entrada de modales: fade del overlay + el panel se expande desde el centro
  hacia arriba y hacia abajo con un recorte vertical (`clip-path`), conservando
  su ancho (420 ms). El título aparece primero en el centro y se desplaza
  hasta la cabecera mientras se revela el contenido.
- El editor de OT se abre y se cierra en horizontal desde el centro, con la altura fija.
- Salida de modales: el panel se contrae hacia el centro y el overlay se
  desvanece antes de remover el nodo (~160 ms).
- Banners: `transform translateY(-100%) → 0` con `0.25s ease`.
- Cambio de tema: transición global `280ms cubic-bezier(0.22, 1, 0.36, 1)`
  mientras dura el toggle (`html.theme-transition`).
- Con `prefers-reduced-motion: reduce` se omiten las transformaciones.

Helpers en `src/ui/motion.ts`: `animateIn`, `animateOut`, `animateScaleIn`,
`animateModalIn`, `animateModalOut`, easings `EASE_OUT` / `EASE_IN_OUT`.

## 7. Iconos

Iconos lineales de **Reicon** (grosor de trazo ~2, `stroke="currentColor"`),
tamaños típicos 14–22 px. Mapa central en `src/ui/icons.ts` (`renderIcon`).
Los elementos `[data-icon]` se montan con `mountIcons()`.

## 8. Implementación

- Tokens CSS en `:root` y `[data-theme="dark"]` / `[data-theme="light"]`.
- Un solo archivo `src/styles.css`; las vistas generan HTML por template string.
- Añadir cualquier nuevo componente siguiendo los patrones de los existentes
  (overlay + panel, animación de entrada/salida, `aria-modal`, `Esc`/backdrop).
- Los textos de la interfaz van en español (es-CL).
