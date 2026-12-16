# Estilo visual de APPv2

Guía de interfaz para mantener consistentes las vistas, tablas, formularios y diálogos de la aplicación de escritorio. La referencia de implementación es `src/styles.css` + `src/minimal-ui.css`; antes de crear componentes nuevos, revisa los patrones existentes.

Esta guía aplica a APPv2 y a sus flujos internos. Los precios pueden mostrarse en el panel administrativo y en la aplicación de escritorio cuando sean necesarios para administrar productos y generar cotizaciones. La web pública se rige por una regla distinta: no debe mostrar precios.

## 1. Principios

- **Claridad antes que decoración**: superficies planas, sin gradientes, brillos ni texturas decorativas.
- **Una jerarquía reconocible**: tipografía, alineación y espacio indican qué mirar y qué hacer.
- **Acento reservado**: `--accent` identifica la acción principal, la selección activa o un dato que requiere atención. No usarlo como decoración masiva.
- **Estados comprensibles**: cada acción debe responder visualmente al foco, la interacción, el progreso y el resultado.
- **Densidad intencional**: la información frecuente se puede presentar de forma compacta, sin sacrificar lectura ni precisión.
- **Movimiento discreto**: animaciones breves que confirman una acción o un cambio de contexto; nada constante.

## 2. Tokens

Usar tokens compartidos para que los modos oscuro y claro mantengan la misma jerarquía. No introducir valores de color aislados en componentes; si falta un token, definirlo en la hoja de estilos central y revisar ambos modos.

### Color

| Token | Uso |
| --- | --- |
| `--bg-main` | Fondo general de la vista |
| `--bg-sidebar` | Barra lateral y navegación |
| `--bg-card` | Tarjetas, paneles, formularios y diálogos |
| `--bg-elevated` | Menús, popovers y superficies sobre otras capas |
| `--bg-hover` | Respuesta al pasar el puntero sobre elementos interactivos |
| `--text-primary` | Títulos y contenido principal |
| `--text-secondary` | Etiquetas y contenido complementario |
| `--text-muted` | Metadatos y ayudas que no son esenciales |
| `--border-subtle` | Bordes y separadores de baja prominencia |
| `--accent` | Acción primaria, selección y énfasis puntual |
| `--success` | Confirmación de resultado correcto |
| `--warning` | Situación pendiente o que requiere atención |
| `--danger` | Error o acción destructiva |
| `--info` | Información de progreso o estado informativo |

El modo claro y el oscuro deben conservar contraste y significado equivalentes. Los estados semánticos no se deben comunicar solo mediante color: acompañarlos con texto, icono o ambos.

### Tipografía

| Rol | Fuente | Uso |
| --- | --- | --- |
| UI | Inter | Cuerpo, navegación, tablas, botones y formularios |
| Números | Inter con cifras tabulares | Folios, montos, cantidades y contadores alineados |
| Títulos de vista | Inter | `view__title`, en sentence case |

Tamaños de referencia:

- Título de vista: 20–24 px.
- Título de diálogo: 18–20 px.
- Texto de lectura: 14 px como referencia; 13 px solo para interfaces densas si conserva buena legibilidad.
- Etiquetas y metadatos: 12 px como referencia.
- Texto menor de 12 px: reservar para información secundaria que no sea necesaria para completar una tarea.

No usar mayúsculas sostenidas para títulos o etiquetas, salvo eyebrows breves. Evitar usar el peso tipográfico como único indicador de estado.

### Espaciado, radios y objetivos de interacción

- Escala base de 4 px: 4, 8, 12, 16, 20, 24 y 32.
- Padding de vista: 20–24 px; reducirlo en ventanas estrechas.
- Radios: 6 px en controles, 8–10 px en tarjetas y botones, 14 px en diálogos y 999 px en pills.
- Altura de control: 38 px estándar; 32–34 px solo para herramientas compactas y secundarias; 44 px o más para acciones principales cuando el espacio lo permita.
- Los objetivos interactivos deben tener un área cómoda para usar con mouse o pantalla táctil. Si el icono visual es pequeño, ampliar su área clicable sin agrandar el icono.

## 3. Estructura de una sección

```text
view__header        → eyebrow opcional + título + descripción breve si aporta contexto
view__toolbar       → búsqueda/filtros a la izquierda; acción principal a la derecha
stats-grid          → resumen de indicadores, solo si ayuda a decidir o priorizar
panel panel--plain  → tabla, lista o contenido principal
pagination-anchor  → paginación al pie cuando el conjunto está dividido en páginas
```

Reglas:

- Presentar una acción principal claramente dominante por vista. Puede haber otras acciones principales en pasos distintos de un flujo, siempre que no compitan en el mismo contexto.
- Mostrar búsqueda cuando el usuario pueda necesitar localizar un registro. Usar `search-field` con etiqueta accesible, icono y botón para limpiar cuando corresponda.
- Añadir filtros solo si ayudan a reducir un conjunto real de resultados; mostrar los filtros activos y ofrecer una forma clara de quitarlos.
- Usar tarjetas de resumen cuando aporten contexto para decidir. No repetir en una tarjeta lo que ya se entiende inmediatamente en la tabla.
- En tablas, destacar el dato que permite reconocer el registro; presentar ID, fechas y conteos como información secundaria.
- Mantener visibles el título de vista y las acciones principales durante el desplazamiento cuando la longitud de la pantalla lo justifique.

## 4. Tablas y listas

- Encabezados ordenables usan `data-table__sort` y comunican la columna activa y la dirección del orden.
- Las filas pueden usar `--bg-hover` si son interactivas. Mostrar cursor de interacción solo cuando la fila completa tenga una acción.
- Si una fila abre un detalle, conservar botones y enlaces internos como acciones independientes; no hacer que sus clics abran también la fila.
- La selección múltiple usa fondo o borde suave con acento y una indicación accesible además del color.
- Las acciones por fila pueden ser botones de texto o icono. Los botones de icono deben tener nombre accesible y área clicable suficiente.
- Alinear números y montos de manera consistente. Usar cifras tabulares cuando ayuden a comparar columnas.
- Definir qué ocurre con nombres largos, columnas estrechas y ventanas pequeñas: ajustar el ancho, truncar con acceso al texto completo o permitir desplazamiento horizontal, según el caso.
- Si no hay resultados, indicar si la tabla está vacía o si la búsqueda/filtros no encontraron coincidencias. Ofrecer una acción útil cuando exista.

## 5. Botones y acciones

| Variante | Uso |
| --- | --- |
| `btn btn--primary` | Acción principal del contexto |
| `btn btn--secondary` | Acción alternativa de importancia similar o menor |
| `btn btn--ghost` | Acción terciaria, cancelar o acción de baja prominencia |
| `btn--danger` | Acción destructiva; explicar el efecto antes de confirmar si es irreversible |

- Altura estándar de 34–38 px; radio de 6–8 px; icono de 14–16 px junto al texto cuando aporte claridad.
- Hover: fondo `--bg-hover` o borde de acento. No desplazar ni escalar el botón.
- Todo elemento clicable (botón de texto, fila, tarjeta, pestaña o enlace) cambia su texto principal a `--accent` al pasar el cursor, sin mover ni escalar el elemento. Los botones sólidos y las acciones destructivas conservan su contraste propio.
- Foco: indicador visible, distinto del hover.
- Presionado: respuesta breve que confirma la interacción sin cambiar la geometría del control.
- Deshabilitado: conservar texto legible y explicar el motivo cuando no sea evidente. No depender únicamente de una opacidad baja.
- Durante una operación, mostrar progreso en el botón o cerca de la acción y evitar envíos duplicados.
- Para acciones destructivas, usar lenguaje específico (“Eliminar categoría”) en vez de etiquetas ambiguas como “Aceptar”.

## 6. Formularios

- Inputs con `form-input`: alto estándar de 38 px, radio de 6–8 px y fondo `--bg-card`.
- Cada campo tiene una etiqueta persistente; el placeholder es un ejemplo o una pista breve, nunca reemplaza la etiqueta.
- Etiquetas: 12–13 px, peso medio y color con contraste suficiente.
- Ayuda: próxima al campo y visible cuando sea necesaria para completar la tarea. No usar el placeholder para instrucciones importantes.
- Indicar campos obligatorios de forma consistente y explicar formatos especiales antes de que ocurra un error.
- Foco: borde o contorno perceptible con `--accent`, sin sombra gruesa. No eliminar el indicador de foco del teclado.
- Validación: asociar el mensaje al campo, describir el problema y orientar cómo corregirlo. Mantener el valor ingresado cuando sea posible.
- Distinguir errores de validación, errores del sistema y avisos. El color se acompaña con texto o icono.
- Agrupar campos relacionados y seguir el orden en que el usuario necesita completarlos.
- Si guardar puede tardar, mostrar progreso y confirmar el resultado sin borrar el contexto del formulario.

## 7. Pills y estados

- Los estados se muestran como texto: sin cápsula, sin borde y sin punto. Mantener el texto legible en ambos temas.
- Estados sugeridos: pendiente (warning), en progreso (info), listo (success), error (danger).
- “Nueva” puede usar acento naranja si señala contenido reciente y no un estado de proceso.
- Evitar chips de color para datos neutros o etiquetas que no requieren atención.
- Expresar el estado con una palabra concreta. No depender únicamente del color, la posición o un icono.

## 8. Diálogos y paneles modales

- Superficie `--bg-card`, borde `--border-subtle` y radio de 14 px.
- Ancho orientativo: 420–680 px para formularios simples; hasta 1120 px para flujos maestro-detalle si la ventana disponible lo permite.
- En ventanas pequeñas, limitar el diálogo al espacio visible y permitir desplazamiento dentro del cuerpo sin ocultar las acciones principales.
- Cabecera: título claro, subtítulo solo si aporta contexto y botón de cierre con nombre accesible.
- Cuerpo: padding de 20–24 px; separar grupos con espacio antes que con líneas repetidas.
- Pie: acciones alineadas a la derecha; cancelar como terciaria y confirmar como principal. Mantener el pie visible en diálogos largos si es posible.
- Evitar diálogos anidados. Para una selección de apoyo, preferir un panel integrado o un diálogo que reemplace al anterior con retorno claro.
- Para maestro-detalle: pestañas con estado activo distinguible por más de color y columnas que se apilen cuando el ancho sea insuficiente.
- En diálogos destructivos, explicar qué se eliminará y si puede recuperarse.
- Al abrir, mover el foco al diálogo; al cerrar, devolverlo al control que lo abrió. Permitir cierre por teclado cuando la operación no exija una decisión explícita.

## 9. Ventanas y contenido adaptable

APPv2 es una aplicación de escritorio, pero debe seguir siendo usable al redimensionar la ventana y en pantallas de menor resolución.

- Conservar una estructura de prioridad: navegación, título/acción, contenido principal.
- En ventanas estrechas, permitir que toolbar y filtros pasen a más de una línea; no comprimir controles hasta volverlos difíciles de usar.
- Las tablas pueden desplazarse horizontalmente si es necesario, pero mantener visible la columna que identifica el registro cuando el patrón existente lo permita.
- Las columnas de maestro-detalle deben apilarse o cambiar de panel cuando ya no quepan con lectura cómoda.
- Evitar que diálogos, menús o mensajes queden fuera del área visible.
- Revisar zoom del sistema y escalado de pantalla: el contenido importante debe seguir visible y operable.

## 10. Movimiento

- Hover y cambios de estado: 140–180 ms.
- Transiciones de superficies y controles: 140–220 ms.
- Entrada de diálogo: opacidad y desplazamiento de 8–12 px, 180–240 ms.
- Usar movimiento para explicar apertura, selección o progreso; no para decorar elementos estáticos.
- Respetar `prefers-reduced-motion`: reducir o eliminar desplazamientos y animaciones no esenciales.

## 11. Accesibilidad

- Mantener contraste WCAG AA para texto normal y componentes esenciales. Verificar los valores reales de tokens en modo claro y oscuro.
- El texto placeholder puede ser menos prominente que el contenido, pero debe seguir siendo legible y nunca ser la única etiqueta o instrucción del campo.
- Mostrar foco de teclado con un contorno visible, por ejemplo `outline: 2px solid var(--accent)` y offset de 2 px; comprobar que contraste contra la superficie adyacente.
- Usar controles semánticos nativos siempre que sea posible. Los botones de solo icono necesitan nombre accesible.
- Asegurar que el orden del teclado siga el orden visual y que todas las acciones principales se puedan completar sin mouse.
- Pestañas deben exponer su estado y relación con el panel. Los diálogos deben tener nombre, foco contenido mientras están abiertos y retorno de foco al cerrarse.
- No comunicar éxito, error, selección o prioridad solo con color.
- Evitar mensajes que desaparecen antes de que puedan leerse; proporcionar una confirmación persistente cuando el resultado sea importante.

## 12. Estados de pantalla

Toda vista que carga datos debe contemplar los siguientes escenarios según corresponda:

- **Carga**: indicar que la operación está en curso y evitar cambios de contexto inesperados.
- **Vacío inicial**: explicar qué contiene la sección y ofrecer el siguiente paso si el usuario puede crear el primer registro.
- **Sin resultados**: mostrar que la búsqueda o los filtros no encontraron coincidencias y ofrecer limpiar filtros.
- **Error**: explicar qué falló y cómo reintentar; conservar lo ingresado cuando sea posible.
- **Sin conexión o sincronización pendiente**: indicar el estado y si el usuario puede seguir trabajando.
- **Guardado**: confirmar el resultado de forma breve y cerca del contexto afectado.

## 13. Aplicación en Catálogos y categorías

- Sección: tabla plana con el nombre del catálogo o categoría como dato principal y metadatos secundarios.
- Filas clicables solo cuando abren un detalle; acciones de editar y eliminar se mantienen independientes.
- Modal de catálogo: pestaña “Productos vinculados”, acciones de texto y organización maestro-detalle con adaptación a ventanas estrechas.
- Selección de categoría: fondo de acento suave y marca visual lateral; incluir estado accesible de selección.
- Crear/editar catálogo o categoría: cabecera compacta, etiquetas persistentes, inputs estándar y pie con cancelar + guardar.
- Productos vinculados: mantener la jerarquía de tabla; en APPv2 los precios internos pueden aparecer cuando son necesarios para administrar o cotizar.
- Confirmar carga, lista vacía, error y guardado para que el usuario entienda qué ocurre en cada etapa.

## 14. Evitar

- Colores fijos fuera de los tokens compartidos.
- Sombras grandes, gradientes decorativos o glassmorphism.
- Botones gigantes o centrados dentro de formularios sin una razón del flujo.
- Chips de colores para información neutra.
- Texto en mayúsculas sostenidas salvo eyebrows breves.
- Placeholder como sustituto de etiqueta.
- Foco de teclado eliminado o estado comunicado solo por color.
- Filas que parecen clicables sin tener acción, o filas clicables que absorben clics de sus botones internos.
- Más de una acción compitiendo como principal en el mismo contexto.
- Animaciones constantes o estados de carga sin explicación.
