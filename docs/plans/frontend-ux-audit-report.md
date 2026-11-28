# Auditoría UX del frontend de Nudge — informe

**Fecha**: 2026-11-18 · **Plan**: [frontend-ux-audit.md](frontend-ux-audit.md) ·
**Lista de comprobación**: [checklist.md](frontend-ux-audit/checklist.md) ·
**Página publicada**: https://claude.ai/artifact/RT8mx6nKG8DZboaB6YS1m8

## Resumen

- **Nudge funciona y se entiende, pero cuesta leerlo.** El gris de los textos
  secundarios (2.56:1) y los colores de estado (2.28–3.76:1) no llegan al
  mínimo de WCAG. axe encuentra fallos de contraste en 80 de 84 pantallas
  analizadas, y la letra grande del sistema Android no llega a la app.
- **Muchos controles parecen deshabilitados sin estarlo.** Les pasa a las
  papeleras rosas, al compartir lila y a los botones de icono grises. El estado
  «pulsado» es casi idéntico al «deshabilitado».
- **Los objetivos táctiles son pequeños.** El 84 % de los elementos
  interactivos mide menos de 44 px, y las acciones frecuentes (consumir, fijar)
  son iconos de 32 px sin texto en la parte alta de la pantalla.
- **Hay huecos de control.**
  - El escáner no tiene botón de cerrar.
  - El «atrás» de Android sale de la página en vez de cerrar el modal.
  - Consumir no da aviso ni permite deshacer.
  - El teclado tapa los botones de dos formularios.
- **Sin servidor, la app no sabe si hay conexión.** Las respuestas guardadas
  en caché la hacen creer a ratos que la hay: el aviso de sin conexión parpadea
  (y queda tapado por el de instalar al desplazarse) y la oferta del nombre
  oficial se repite. Es un fallo de código, para `/fix` (UX-044).
- **Lo que está bien:**
  - El gesto de deslizar funciona con el dedo real y no se dispara al hacer
    scroll.
  - El modo sin conexión se explica bien.
  - No hay scroll horizontal a 320 px.
  - El login es compatible con gestores de contraseñas.
- **Lo más rentable es arreglar la base primero**: color, tipografía y botones,
  es decir, los planes P1 y P2. Con ellos se cierran 6 de los 10 hallazgos del
  top 10.

## Metodología

| Pasada | Qué se hizo | Evidencia |
|--------|-------------|-----------|
| Lista de comprobación (T132) | 98 criterios en 10 grupos, a partir de WCAG 2.2, las heurísticas de Nielsen, Material 3, Apple HIG, Laws of UX y las guías para personas mayores (NN/g, W3C WAI) | `frontend-ux-audit/checklist.md` |
| Capturas (T133) | 43 estados × 3 anchos (`s360` Galaxy S8, `m412` Pixel 7, `d1280` escritorio), más gallego e inglés en 5 pantallas: 137 capturas | `frontend-ux-audit/screens/` |
| Mediciones (T134) | axe-core (WCAG 2.2 A/AA) en 84 análisis, matriz de contraste de tokens y de 79 parejas reales del CSS, 1 912 cajas táctiles, inventario del CSS y texto ampliado (reflow a 320 px, zoom 200 %, espaciado de texto) | `frontend-ux-audit/measurements/` |
| Dispositivo real (T135) | Samsung Galaxy S23+, Android 17, Chrome 157, 411 × 799 CSS px; toques, gestos y teclado reales, letra del sistema al máximo, PWA instalada | `frontend-ux-audit/device/NOTES.md` |
| Paleta (T136) | Roles y contraste de la paleta actual, simulación de daltonismo y tres paletas alternativas (claro y oscuro) renderizadas sobre pantallas reales | `frontend-ux-audit/palette/` |

- **Severidad**: escala de Nielsen de 0 a 4. Todo fallo de WCAG 2.2 AA tiene
  severidad ≥ 3.
- **Esfuerzo**: S, M o L.
- **Alcance**: número de grupos de pantallas afectados (1 = una pantalla,
  2 = varias, 3 = toda la app).
- **Puntuación** = severidad × alcance ÷ esfuerzo (S = 1, M = 2, L = 3).
- **Desempates**: primero los fallos de WCAG y después el orden de ID.
- Todo se midió sobre la rama con el `/fix` de PR #105 sin publicar.
- Las capturas usan solo datos ficticios de la semilla.

## Top 10

| # | Hallazgo | Sev. | Alcance | Esf. | Punt. |
|---|----------|------|---------|------|-------|
| 1 | [UX-001 — Los textos grises no se leen](#ux-001--los-textos-grises-no-se-leen) | 4 | 3 | S | 12 |
| 2 | [UX-002 — Los colores de estado no llegan al contraste mínimo](#ux-002--los-colores-de-estado-no-llegan-al-contraste-mínimo) | 3 | 3 | S | 9 |
| 3 | [UX-003 — Borrar y compartir parecen deshabilitados](#ux-003--borrar-y-compartir-parecen-deshabilitados) | 3 | 3 | S | 9 |
| 4 | [UX-004 — Los bordes de los campos y el anillo de foco casi no se ven](#ux-004--los-bordes-de-los-campos-y-el-anillo-de-foco-casi-no-se-ven) | 3 | 3 | S | 9 |
| 5 | [UX-006 — «Pulsado» y «deshabilitado» se ven igual](#ux-006--pulsado-y-deshabilitado-se-ven-igual) | 3 | 3 | S | 9 |
| 6 | [UX-012 — La barra inferior solo rotula la pestaña activa, a 10 px](#ux-012--la-barra-inferior-solo-rotula-la-pestaña-activa-a-10-px) | 3 | 3 | S | 9 |
| 7 | [UX-025 — Campos sin etiqueta para lectores de pantalla](#ux-025--campos-sin-etiqueta-para-lectores-de-pantalla) | 3 | 3 | S | 9 |
| 8 | [UX-031 — El orden de los botones cambia de un formulario a otro](#ux-031--el-orden-de-los-botones-cambia-de-un-formulario-a-otro) | 3 | 3 | S | 9 |
| 9 | [UX-040 — La página se declara siempre en inglés](#ux-040--la-página-se-declara-siempre-en-inglés) | 3 | 3 | S | 9 |
| 10 | [UX-042 — Al desplazarse, el aviso de instalar tapa el de sin conexión](#ux-042--al-desplazarse-el-aviso-de-instalar-tapa-el-de-sin-conexión) | 3 | 3 | S | 9 |

Fuera del top 10, pero de severidad 3 y que no hay que perder de vista:

- [UX-044](#ux-044--sin-servidor-la-app-cree-a-ratos-que-hay-conexión): sin servidor, la app
  cree a ratos que hay conexión y repite la oferta del nombre oficial. Es un fallo
  de código: puntúa 9 y queda fuera solo por el desempate. Conviene arreglarlo ya
  con `/fix`.
- [UX-005](#ux-005--ámbar-y-rojo-se-confunden-con-daltonismo): ámbar y rojo se
  confunden con daltonismo (cerrado por P1, T145).
- [UX-038](#ux-038--el-escáner-no-tiene-botón-de-cerrar): el escáner sin botón
  de cerrar.
- [UX-020](#ux-020--consumir-no-avisa-ni-deja-deshacer): consumir sin
  deshacer (lo cubre T129).
- [UX-027](#ux-027--el-teclado-tapa-los-botones-de-enviar): el teclado tapa
  los botones.
- [UX-019](#ux-019--el-atrás-de-android-no-cierra-los-modales): el «atrás» no
  cierra los modales.

## Hallazgos

Agrupados por tema. Cada ficha sigue el formato del plan.

### Color y contraste

### UX-001 — Los textos grises no se leen

| Campo | |
|---|---|
| Dónde | `--c-text-3` (#a1a1aa, 81 usos): fechas, «Volver a…», presentación del medicamento, iconos, pestañas inactivas. `--c-muted` (#d4d4d8, 10 usos): ayudas de formulario, «obligatorio», eslogan del login, estados vacíos. En todas las pantallas |
| Evidencia | ![](frontend-ux-audit/screens/product__detail__m412.png) `--c-text-3` 2.56:1 sobre blanco y 2.46 sobre el fondo; `--c-muted` 1.48:1. axe `color-contrast` (impacto *serious*) en **80 de 84** análisis y 1 078 nodos; Historial llega a 62 nodos |
| Guía | A-01, M-01, C-03 |
| Severidad | 4 — afecta a toda la app y a la información útil (fechas, caducidades), y los usuarios previstos incluyen personas mayores |
| Esfuerzo | S |
| Propuesta | Subir el texto terciario y el apagado a ≥ 4.5:1: `#63677a` (5.6:1) en la opción A. Fusionar `--c-muted` con `--c-text-3`, porque son el mismo rol. La jerarquía se mantiene con tamaño y peso, no con grises más claros |

### UX-002 — Los colores de estado no llegan al contraste mínimo

| Campo | |
|---|---|
| Dónde | `--c-success` («En 10 días», ✓ de la franja), `--c-warning` («En 2h», «caduca pronto», chip «Atención»), `--c-danger` («Atrasado», «Sin stock», errores). Hoy, Inventario, Producto, Historial y formularios |
| Evidencia | ![](frontend-ux-audit/screens/today__main__m412.png) éxito 2.28:1, aviso 2.94:1, peligro 3.76:1 como texto; ✓ blanco sobre verde 2.28:1; peligro sobre el fondo rosado del banner de alertas 3.39:1 |
| Guía | A-01, A-03, C-03 |
| Severidad | 3 |
| Esfuerzo | S |
| Propuesta | Usar tonos oscuros legibles como texto: verde azulado `#0f766e` (5.47:1), ámbar `#a16207` (4.92:1) y carmesí `#9f1239` (8.02:1). Añadir contenedores de estado con su texto «on-» para chips y avisos (bloques `@ext` de `palette/options.css`) |

### UX-003 — Borrar y compartir parecen deshabilitados

| Campo | |
|---|---|
| Dónde | Papelera (`.btnIconDelete`, `.btnDanger`, `.btnAddDanger`) en rosa `#fca5a5`; compartir (`.btnIconShare`) en lila `#c5c9e3`; botones de icono `.btnIcon` (gris sobre gris); «Desactivar» rosa en el detalle de rutina; el «+» de añadir contacto en gris. En Producto, Rutina, Categorías y Ajustes |
| Evidencia | ![](frontend-ux-audit/screens/routine__detail__m412.png) papelera 1.80–1.90:1, compartir 1.53:1, `.btnIcon` 2.33:1 y `.btnIconAction` 2.40:1 |
| Guía | C-04, A-03, H-04 |
| Severidad | 3 |
| Esfuerzo | S |
| Propuesta | Un control activo nunca debe ser pálido. Para destruir: icono en el rojo de peligro (≥ 3:1), con relleno solo en la confirmación. Para compartir: el color de «compartido» al completo. El gris claro queda solo para lo realmente deshabilitado, que además se explica (C-05). El pin y la píldora de grupo ya se corrigieron así en el `/fix` de PR #105 |

### UX-004 — Los bordes de los campos y el anillo de foco casi no se ven

| Campo | |
|---|---|
| Dónde | `--c-border` (#e4e4e7) como borde de `input`, `select` y botones con borde; `--c-ring` (rgba al 18 %) en el foco del buscador. En todos los formularios y en el buscador |
| Evidencia | ![](frontend-ux-audit/screens/stock-form__new__m412.png) borde de control 1.27:1 frente a 3:1 exigido; anillo de foco 1.34:1 |
| Guía | A-03, A-11 |
| Severidad | 3 |
| Esfuerzo | S |
| Propuesta | Separar el borde decorativo (tarjetas, sin umbral) del borde de control: un token `--c-outline` de ≥ 3:1 (`#8a8ea1` en la opción A). El foco siempre a ≥ 3:1 (`--c-ring` sólido, 3.85:1 en A) |

### UX-005 — Ámbar y rojo se confunden con daltonismo

| Campo | |
|---|---|
| Dónde | Franja de 4 px y punto de estado de las tarjetas de rutina (Hoy); punto de severidad de las filas del inventario |
| Evidencia | ![](frontend-ux-audit/palette/screens/current__light__today.png) Con deuteranopía simulada, «En 2h» y «Atrasado 7 días» se ven del mismo oliva (`docs/tasks/evidence/T136/cvd/current__deuteranopia__today.png`). Distancia OKLab entre ámbar y rojo: 0.052, frente a un mínimo propio de 0.08 |
| Guía | A-04, C-06 |
| Severidad | 3 |
| Esfuerzo | S |
| Propuesta | Usar los tres colores de estado de las opciones A, B y C, que se separan también con deuteranopía y protanopía (mínimo 0.082 y 0.108). Dar a la franja y al punto un segundo indicador además del color (forma o icono). **Toca una decisión previa** (`mobile-routines-visual-polish.md`: «franja izquierda en reposo: verde al día, ámbar hoy, rojo vencida»): se mantiene el significado y cambian los tonos y la forma |

### UX-006 — «Pulsado» y «deshabilitado» se ven igual

| Campo | |
|---|---|
| Dónde | Todos los botones: pulsado = `opacity: 0.7`, deshabilitado = `opacity: 0.6` |
| Evidencia | ![](frontend-ux-audit/device/09__pressed-consume.png) En el móvil real, el botón de consumir pulsado parece desactivado. Entre los dos estados hay 1.27:1 (`#7d8090` frente a `#8f92a0`) |
| Guía | T-08, C-04, C-05 |
| Severidad | 3 |
| Esfuerzo | S |
| Propuesta | Para «pulsado», oscurecer el relleno (hover/pressed de M3) o un ligero hundimiento, nunca transparencia. Para «deshabilitado», un relleno y texto propios (`--c-disabled-bg` / `--c-disabled-text`) con el motivo explicado |

### UX-007 — Los colores no tienen roles claros

| Campo | |
|---|---|
| Dónde | `index.css` y 9 ficheros con colores sueltos |
| Evidencia | ![](frontend-ux-audit/palette/screens/b__light__product.png) Con otro color principal (opción B), los títulos del prospecto se vuelven azules y parecen enlaces: `--c-primary` es a la vez «acción» y «texto destacado». Hay 21 colores literales fuera de tokens, `--c-error` no existe (`.phaseError` usa siempre `#e53e3e`) y hay dos rojos para lo mismo (`--c-danger` y `--c-delete`) |
| Guía | C-01, C-02, C-08 |
| Severidad | 2 |
| Esfuerzo | M |
| Propuesta | Roles de M3 con sus «on-». Separar `on-primary` de `--c-surface` y el texto destacado de `--c-primary`. Un solo rojo de error. Pasar los 17 literales temáticos a tokens. Es la base de UX-001 a UX-006 y del modo oscuro (`palette/current.md`) |

### UX-008 — No hay modo oscuro

| Campo | |
|---|---|
| Dónde | Toda la app; PWA (`theme-color` `#1a1a2e`, que no es ningún token; manifiesto con fondo blanco) |
| Evidencia | ![](frontend-ux-audit/palette/screens/current__dark__today.png) Con el oscurecimiento forzado de Chrome, las franjas salen oliva y marrón y no se distingue ámbar de rojo. La app instalada arranca en blanco |
| Guía | D-03, D-04, D-05, D-06 |
| Severidad | 2 |
| Esfuerzo | M |
| Propuesta | Tema oscuro con tokens propios (A, B o C en `palette/options.css`), `prefers-color-scheme`, selector «Sistema / Claro / Oscuro» en Ajustes y `theme-color` por tema. Coste en `palette/dark-mode.md` |

### UX-009 — Los banners amarillos son lo más llamativo de la pantalla

| Campo | |
|---|---|
| Dónde | Banner «Instala la app» (40 estados) y banner sin conexión; en escritorio, «Las notificaciones están apagadas» |
| Evidencia | ![](frontend-ux-audit/device/08__offline-banner.png) Con los dos banners a la vez, la cabecera ocupa ≈ 125 CSS px (16 % de la pantalla). El amarillo compite con el «+» de la acción principal |
| Guía | C-07, H-08 |
| Severidad | 2 |
| Esfuerzo | S |
| Propuesta | El aviso de instalación debe poder descartarse y no volver en cada sesión, o mostrarse una vez como tarjeta. Reservar el amarillo para «sin conexión / pendiente», que sí es estado. No apilar dos banners: uno solo con prioridad |

### Tipografía

### UX-010 — No hay escala tipográfica y hay texto muy pequeño

| Campo | |
|---|---|
| Dónde | 54 ficheros CSS; metadatos de las tarjetas, lotes, historial y barra inferior |
| Evidencia | ![](frontend-ux-audit/screens/history__main__m412.png) Hay 22 tamaños distintos y 33 usos por debajo de 12 px: 0.7 rem = 11.2 px (22 usos), 0.65 rem (6) y **0.6 rem = 9.6 px** (2) |
| Guía | TY-02, TY-03, M-01 |
| Severidad | 3 |
| Esfuerzo | M |
| Propuesta | Una escala de 6 a 8 tamaños (por ejemplo, la de M3: 12/14/16/22/28) como tokens. Ningún texto por debajo de 12 px. El texto de cuerpo a 16 px |

### UX-011 — La letra grande del sistema no llega a la app

| Campo | |
|---|---|
| Dónde | Toda la app en Android |
| Evidencia | ![](frontend-ux-audit/device/06__fontscale-max-today.png) Con la escala de fuente del sistema a 2.0, la página no cambia: Chrome Android no aplica la letra del sistema a la web, porque tiene su propio «Escalado de texto» |
| Guía | M-07, TY-07, M-01 |
| Severidad | 3 |
| Esfuerzo | M |
| Propuesta | La app tiene que ser legible por sí misma: base de 16–17 px, mínimo de 12 px (UX-010) y un ajuste «Tamaño del texto» en Ajustes (normal / grande / muy grande) que escale la raíz `rem`. Explicar en la ayuda que el escalado de Chrome sí funciona |

### UX-012 — La barra inferior solo rotula la pestaña activa, a 10 px

| Campo | |
|---|---|
| Dónde | Navegación inferior en móvil (< 600 px) |
| Evidencia | ![](frontend-ux-audit/nav/strip__today__s360.png) Las tres pestañas inactivas son solo icono, de 20 px y en `--c-text-3` (2.56:1). La activa encoge el icono a 16 px y muestra una etiqueta de 10 px, que se recorta con espaciado de texto a 320 px. Spotify, medido en el mismo móvil, rotula **las cuatro** pestañas (~11–12 px), usa iconos de ~26 px, marca la activa con icono relleno y texto blanco, y pone un degradado opaco bajo los textos. Variantes renderizadas sobre Nudge, de izquierda a derecha: actual, V1 degradado, V2 translúcida con pastilla, V3 iconos grandes sin etiquetas ([Inventario a 412 px](frontend-ux-audit/nav/strip__inventory__m412.png)) |
| Guía | TY-02, N-04, M-03, A-01 |
| Severidad | 3 |
| Esfuerzo | S |
| Propuesta | **Barra al estilo Spotify (V2)**: iconos de 26 px, las cuatro pestañas rotuladas a 12 px, la activa con una pastilla detrás del icono (los iconos de Nudge son de trazo y no tienen versión rellena), trazo más grueso y etiqueta en negrita, y fondo translúcido con desenfoque. La V3 (solo iconos más grandes) es la menos legible: los iconos inactivos siguen sin nombre. **Condición de la transparencia**: con lo más oscuro pasando por detrás (el botón azul marino), las etiquetas inactivas solo llegan a 4.5:1 con **opacidad ≥ 88 %** y el gris secundario de la paleta A (`#575c75`: 5.43:1); con el gris actual se quedan en 3.98:1. La barra pasa de 43 a ~71 px. **Contradice una decisión previa** (`mobile-routines-visual-polish.md`: «Barra inferior en móvil: solo la pestaña activa muestra etiqueta (10 px)»); revisada con el usuario el 2026-11-18, que prefiere iconos más grandes y transparencia al estilo Spotify |

### UX-013 — Los nombres de producto se recortan con espaciado de texto

| Campo | |
|---|---|
| Dónde | `StockRow .name` en Inventario a 320 px |
| Evidencia | ![](frontend-ux-audit/measurements/scaling/inventory__main__reflow320.png) Con el espaciado de WCAG 1.4.12, 12 nombres más pasan a cortarse con elipsis |
| Guía | A-07, A-06 |
| Severidad | 3 |
| Esfuerzo | S |
| Propuesta | Permitir dos líneas en el nombre y pasar la cantidad a la segunda línea en anchos estrechos, en lugar de recortar |

### Táctil y gestos

### UX-014 — Los objetivos táctiles son pequeños

| Campo | |
|---|---|
| Dónde | Consumir, papelera, pin y descargar (`.btnIcon`, 32 × 32); «+» y similares (`.btnAdd`, 40 × 40); pestañas (90 × 31); «Volver» (114 × 16); campos (41 px de alto). En toda la app |
| Evidencia | ![](frontend-ux-audit/device/01__thumb-product.png) El 84 % de los 1 912 elementos medidos (1 609) está por debajo de 44 px en algún lado |
| Guía | T-01, T-02, M-02 |
| Severidad | 3 |
| Esfuerzo | M |
| Propuesta | Meta de 44–48 px de zona tocable (el icono puede seguir siendo de 20 px). Botones de texto de ≥ 44 px de alto. «Volver» como botón con zona amplia. Se resuelve en la consolidación de botones (UX-032) |

### UX-015 — Hay controles por debajo del mínimo de 24 px

| Campo | |
|---|---|
| Dónde | «Cerrar» de dos modales (`closeBtn`, `xBtn`), «×» de quitar contacto (`formChipRemove`) y ✓ «Marcar como hecha» de la tarjeta de rutina |
| Evidencia | ![](frontend-ux-audit/screens/routine__share-modal__m412.png) axe `target-size` (impacto *serious*) en 5 análisis y 44 nodos, más 4 fallos de la sonda propia con la excepción de espaciado |
| Guía | A-18, T-01 |
| Severidad | 3 |
| Esfuerzo | S |
| Propuesta | Cerrar y quitar a ≥ 44 px de zona tocable. El ✓ de la tarjeta no puede ser un objetivo de 4 px: o se hace un botón real (UX-016) o se saca del orden de tabulación |

### UX-016 — Deslizar para completar no se descubre y su alternativa cuesta dos pasos

| Campo | |
|---|---|
| Dónde | Tarjetas de rutina en Hoy; detalle de rutina |
| Evidencia | ![](frontend-ux-audit/device/02__swipe-after.png) Nada indica que se puede deslizar: el `›` significa «abrir». La alternativa de un toque es abrir la rutina y pulsar «Marcar como hecho», y el ✓ de la tarjeta queda tras la franja de 4 px. El gesto en sí funciona bien y no se dispara al hacer scroll |
| Guía | A-17, T-05, H-10, H-06 |
| Severidad | 3 |
| Esfuerzo | M |
| Propuesta | Un botón visible «Hecho» de un toque en la tarjeta (o al mantenerla pulsada) y una pista de primer uso del gesto. **Toca una decisión previa** (`mobile-routines-visual-polish.md`: «chevron sin caja; completar es deslizar»). El mismo criterio debe aplicarse a T130 (deslizar para consumir): el plan de esa serie tiene que incluir la alternativa de un toque desde el principio |

### UX-017 — Reordenar categorías solo se puede arrastrando

| Campo | |
|---|---|
| Dónde | Página de categorías (`StockGroupsPage`) |
| Evidencia | ![](frontend-ux-audit/screens/groups__main__m412.png) El orden se cambia con arrastrar y soltar de HTML5 (`draggable`), sin botones «subir/bajar» ni teclado. El asa lleva un `aria-label` en un elemento sin rol: axe `aria-prohibited-attr` (impacto *serious*), 2 análisis y 8 nodos |
| Guía | A-17, A-09, A-25 |
| Severidad | 3 |
| Esfuerzo | M |
| Propuesta | Añadir «Subir» y «Bajar» (o un modo «Reordenar» con flechas) y dar al asa un rol de botón con nombre. Comprobar en el móvil que el arrastre funciona con el dedo |

### UX-018 — Las acciones frecuentes están fuera del alcance del pulgar

| Campo | |
|---|---|
| Dónde | Hoy («+ Nueva rutina» arriba a la derecha); Producto (consumir, fijar, editar, borrar e historial en el tercio superior); detalle de rutina |
| Evidencia | ![](frontend-ux-audit/device/01__thumb-today.png) La acción principal de crear queda en la esquina superior derecha, la zona más difícil con una mano. En Producto, consumir (la acción más frecuente) mide 32 × 32 y está arriba a la derecha |
| Guía | T-03, T-04, N-03 |
| Severidad | 2 |
| Esfuerzo | M |
| Propuesta | En móvil, la acción principal de cada pantalla abajo: botón flotante o barra de acción inferior. En Producto, «Consumir 1» como botón con texto cerca del pulgar y las acciones raras (borrar, historial) en un menú |

### UX-019 — El «atrás» de Android no cierra los modales

| Campo | |
|---|---|
| Dónde | Todos los modales en el navegador (comprobado con cambiar contraseña) |
| Evidencia | ![](frontend-ux-audit/device/07__back-2-modal.png) El primer «atrás» cierra el teclado. El segundo no cierra el modal: sale de Ajustes a la página anterior y se pierde lo escrito |
| Guía | T-10, H-03 |
| Severidad | 3 |
| Esfuerzo | M |
| Propuesta | Cada modal y hoja añade una entrada al historial al abrirse, y el «atrás» la cierra. Se hace una sola vez en `ModalFrame` |

### Respuesta, deshacer y errores

### UX-020 — Consumir no avisa ni deja deshacer

| Campo | |
|---|---|
| Dónde | Consumir desde Inventario y Producto |
| Evidencia | ![](frontend-ux-audit/device/03__inventory-consumed-toast.png) La cantidad baja de 55 a 54 sin aviso ni «Deshacer». Completar una rutina sí da aviso con «Deshacer» |
| Guía | H-01, H-03, CO-05, M-04 |
| Severidad | 3 |
| Esfuerzo | S |
| Propuesta | El mismo aviso con «Deshacer» que al completar. **Ya planificado** en T128 (deshacer un consumo en el backend) y T129 (flujo único de consumir con «Deshacer»): este hallazgo lo confirma y lo prioriza |

### UX-021 — El aviso con «Deshacer» dura 5 segundos

| Campo | |
|---|---|
| Dónde | Aviso tras completar una rutina (y el futuro de consumir) |
| Evidencia | ![](frontend-ux-audit/device/02__swipe-after.png) Medido en el móvil: visible de 6 400 ms a 11 404 ms |
| Guía | M-05, H-03 |
| Severidad | 2 |
| Esfuerzo | S |
| Propuesta | Que los avisos con acción duren ≥ 10 s y no se cierren mientras el dedo está encima, o dejar el «Deshacer» accesible después (por ejemplo, en Historial) |

### UX-022 — Los avisos se apilan y tapan la lista

| Campo | |
|---|---|
| Dónde | Avisos inferiores (`Toast`) |
| Evidencia | ![](frontend-ux-audit/device/08__offline-settings-tap.png) «Marcado como hecho» y «No disponible sin conexión» se ven a la vez, uno encima de otro, sobre la lista |
| Guía | CO-05, H-08 |
| Severidad | 2 |
| Esfuerzo | S |
| Propuesta | Un aviso a la vez (cola), el más reciente reemplaza al anterior salvo si tiene «Deshacer» pendiente. Misma posición y duración en toda la app |

### UX-023 — Tras un error, el foco no va al campo que falla

| Campo | |
|---|---|
| Dónde | Formulario de producto (nuevo/editar); contraste con el de lote, que sí lo hace |
| Evidencia | ![](frontend-ux-audit/device/10__stock-form-empty-submit.png) «El nombre es obligatorio.» aparece junto al campo, pero el foco se queda en «Crear» y el campo queda medio tapado arriba |
| Guía | A-21, A-10, F-05, CO-03 |
| Severidad | 3 |
| Esfuerzo | S |
| Propuesta | Al fallar el envío, foco y scroll al primer campo con error, en todos los formularios igual |

### UX-024 — El login no recuerda al usuario a qué cuenta entra

| Campo | |
|---|---|
| Dónde | Paso de contraseña del login |
| Evidencia | ![](frontend-ux-audit/device/10__login-wrong-password.png) No se muestra el email elegido. Tras un error, la contraseña incorrecta se queda en el campo. «Volver» es un enlace gris pequeño |
| Guía | H-06, H-09, M-04 |
| Severidad | 2 |
| Esfuerzo | S |
| Propuesta | Mostrar el email con «Cambiar». Vaciar la contraseña tras un error. «Volver» como botón secundario de tamaño normal |

### Formularios y teclado

### UX-025 — Campos sin etiqueta para lectores de pantalla

| Campo | |
|---|---|
| Dónde | Fecha de `LogDateModal`; notas (`textarea`) del formulario de rutina; `expiry-input` del lote; fechas del selector de rango de Historial; hora del resumen diario en Ajustes; `select` de categoría del formulario de producto |
| Evidencia | ![](frontend-ux-audit/screens/routine__log-date-modal__m412.png) axe `label` (impacto *critical*) en 16 análisis y 22 nodos; axe `select-name` (*critical*) en 4 análisis |
| Guía | A-22, A-25, F-01 |
| Severidad | 3 |
| Esfuerzo | S |
| Propuesta | Toda entrada con `<label>` asociado (visible cuando haya texto visible al lado). Una prueba de axe en la E2E para que no vuelva (P7) |

### UX-026 — Cambiar contraseña: sin etiquetas y con el teclado encima

| Campo | |
|---|---|
| Dónde | Modal de cambiar contraseña (Ajustes) |
| Evidencia | ![](frontend-ux-audit/device/04__change-password-keyboard.png) Los tres campos usan el placeholder como única etiqueta, que desaparece al escribir. El teclado tapa el tercer campo y los botones, y el modal no sube |
| Guía | F-01, A-22, T-09, A-12 |
| Severidad | 3 |
| Esfuerzo | S |
| Propuesta | Etiquetas visibles persistentes. El modal se ajusta al viewport visible (`visualViewport` / `interactive-widget`) o se convierte en pantalla propia |

### UX-027 — El teclado tapa los botones de enviar

| Campo | |
|---|---|
| Dónde | Formulario de producto nuevo (foco automático al entrar); formulario de lote («Guardar» bajo el teclado) |
| Evidencia | ![](frontend-ux-audit/device/01__thumb-stock-form.png) Al entrar, el teclado ocupa media pantalla y tapa «Crear» y «Cancelar» |
| Guía | T-09, A-12 |
| Severidad | 3 |
| Esfuerzo | S |
| Propuesta | Sin foco automático en móvil, o con el botón de enviar visible sobre el teclado (barra de acción fija que sube con el teclado) |

### UX-028 — Formulario de lote: un «0» que parece escrito y una fecha sin pista

| Campo | |
|---|---|
| Dónde | Formulario de lote (cantidad y caducidad); selectores nativos de fecha y hora |
| Evidencia | ![](frontend-ux-audit/device/04__add-lot-keyboard-qty.png) El «0» de cantidad es placeholder pero parece un valor. La caducidad está vacía y sin formato. El selector nativo sale en el idioma del sistema (gallego), no en el de la app ([captura](frontend-ux-audit/device/04__date-picker-native.png)); en Ajustes las horas salen como «10:00 PM» |
| Guía | H-06, F-04, H-04 |
| Severidad | 2 |
| Esfuerzo | S |
| Propuesta | Valor por defecto real (1) en vez de placeholder. Pista de formato bajo la fecha. Formato de 24 h en español y gallego en todo lo que pinta la app |

### UX-029 — El formulario de producto es largo y técnico

| Campo | |
|---|---|
| Dónde | Nuevo producto / editar producto |
| Evidencia | ![](frontend-ux-audit/screens/stock-form__new__m412.png) Nombre, categoría, GTIN, código nacional, cantidad por defecto, compartir y lotes antes de «Crear», que queda bajo el pliegue |
| Guía | F-07, F-08, H-02 |
| Severidad | 2 |
| Esfuerzo | M |
| Propuesta | Solo el nombre (y el escáner) arriba; GTIN, CN y cantidad por defecto plegados en «Más datos». Explicar «código nacional» con lenguaje llano |

### UX-030 — El desplegable de envases no dice lo que muestra

| Campo | |
|---|---|
| Dónde | Lote con varias cajas en Producto (`groupExpander`) |
| Evidencia | ![](frontend-ux-audit/screens/product__lots-expanded__m412.png) Muestra «4 ⌄» y su nombre accesible es «Ver los envases individuales»: axe `label-content-name-mismatch` (impacto *serious*), 10 análisis y 20 nodos |
| Guía | A-16, H-06 |
| Severidad | 3 |
| Esfuerzo | S |
| Propuesta | Que el texto visible y el nombre coincidan: «4 envases ⌄», con el nombre accesible empezando por ese texto |

### Coherencia de componentes

### UX-031 — El orden de los botones cambia de un formulario a otro

| Campo | |
|---|---|
| Dónde | Formulario de producto («Crear \| Cancelar»); formulario de lote y modales («Cancelar \| Guardar»); confirmación de borrar («Cancelar \| Eliminar stock») |
| Evidencia | ![](frontend-ux-audit/device/10__stock-form-empty-submit.png) En el mismo flujo, la acción principal cambia de lado |
| Guía | CO-03, H-04, M-06 |
| Severidad | 3 |
| Esfuerzo | S |
| Propuesta | Un orden único (en Android: secundaria a la izquierda, principal a la derecha) en todos los formularios y modales, dentro del componente de acciones común |

### UX-032 — Hay demasiadas variantes de botón

| Campo | |
|---|---|
| Dónde | `styles/buttons.module.css`: 27 clases, 7 sin uso (`btnSm`, `btnGhost`, `btnIconDone`, `btnIconShare`, `btnIconShared`, `btnIconMd`, `btnIconLg`) |
| Evidencia | ![](frontend-ux-audit/screens/product__detail__m412.png) En una sola cabecera conviven cuatro estilos de botón de icono (contorno, gris, rosa, relleno) |
| Guía | CO-01, CO-07 |
| Severidad | 2 |
| Esfuerzo | M |
| Propuesta | Una jerarquía de 5 variantes (principal, secundario, texto, icono, peligro) × 2 tamaños, todas de ≥ 44 px. Eliminar las clases sin uso. Es el vehículo de UX-003, UX-006 y UX-014 |

### UX-033 — Fechas, plurales y nombres incoherentes

| Campo | |
|---|---|
| Dónde | Modal de lote (consumir y elegir lote en Hoy) |
| Evidencia | ![](frontend-ux-audit/screens/product__consume-modal__m412.png) Las fechas salen en ISO (`2027-09-14`) mientras el resto de la app usa «14 sept 2027». Aparece «1 disponibles» (sin singular) y un lote sin número se llama «Sin ID» |
| Guía | H-02, H-04, CO-02 |
| Severidad | 2 |
| Esfuerzo | S |
| Propuesta | El mismo formateador de fechas en toda la app. Plurales con i18n («1 disponible»). «Sin número de lote» en vez de «Sin ID» |

### UX-034 — Las acciones de la cabecera son solo iconos

| Campo | |
|---|---|
| Dónde | Detalle de producto (historial, borrar, editar, fijar, consumir) y de rutina (historial, desactivar, borrar, editar); consumir en Inventario |
| Evidencia | ![](frontend-ux-audit/screens/routine__detail__m412.png) Cuatro iconos seguidos sin texto; el de «desactivar» (pausa) no se reconoce |
| Guía | M-03, H-06 |
| Severidad | 3 |
| Esfuerzo | M |
| Propuesta | La acción principal con texto («Consumir 1», «Editar»). Las raras (borrar, desactivar, historial) en un menú «Más» con texto. Los iconos solos, solo para lo universal |

### UX-035 — Los estados vacíos no ofrecen la acción

| Campo | |
|---|---|
| Dónde | Hoy y Inventario sin datos |
| Evidencia | ![](frontend-ux-audit/screens/today__empty__m412.png) «Crea tu primera rutina…» sin botón dentro de la tarjeta; la acción es el «+» pequeño de arriba |
| Guía | CO-04, H-10 |
| Severidad | 2 |
| Esfuerzo | S |
| Propuesta | Un botón con texto («Crear rutina», «Añadir producto») dentro del estado vacío |

### UX-036 — Papeleras rojas en cada fila

| Campo | |
|---|---|
| Dónde | Lotes desplegados (una papelera por envase), categorías y contactos |
| Evidencia | ![](frontend-ux-audit/screens/product__lots-expanded__m412.png) Seis papeleras en una tarjeta de lotes |
| Guía | H-08, H-05 |
| Severidad | 2 |
| Esfuerzo | S |
| Propuesta | Borrar desde un modo «Editar» o desde el menú de la fila, no como icono permanente al lado de cada elemento |

### UX-037 — El escáner usa emojis

| Campo | |
|---|---|
| Dónde | Botón de cambiar de cámara del escáner |
| Evidencia | ![](frontend-ux-audit/device/05__scanner-live.png) «📷 → 📷» en vez de los iconos de la app |
| Guía | CO-07 |
| Severidad | 1 |
| Esfuerzo | S |
| Propuesta | El icono de la app para cambiar de cámara, con texto |

### Navegación, idioma y escritorio

### UX-038 — El escáner no tiene botón de cerrar

| Campo | |
|---|---|
| Dónde | Modal del escáner («Automático» al añadir lote) |
| Evidencia | ![](frontend-ux-audit/device/05__scanner-live.png) Solo «Introducir a mano», «Luz» y «Cambiar cámara». Se cierra tocando fuera, pero esa salida no se ve |
| Guía | H-03, N-02, M-03 |
| Severidad | 3 |
| Esfuerzo | S |
| Propuesta | Un botón «Cerrar» visible (≥ 44 px), arriba a la izquierda o abajo junto a «Introducir a mano». También debe cerrarse con «atrás» (UX-019) |

### UX-039 — En Producto, los lotes quedan muy abajo

| Campo | |
|---|---|
| Dónde | Detalle de producto con datos del medicamento |
| Evidencia | ![](frontend-ux-audit/device/01__thumb-product.png) La información del medicamento y el prospecto ocupan la primera pantalla; «Lotes» y «Añadir lote» quedan varios scrolls abajo |
| Guía | N-03, H-08 |
| Severidad | 2 |
| Esfuerzo | M |
| Propuesta | Lotes y «Añadir lote» antes que el prospecto, o el prospecto plegado por defecto con un resumen de una línea |

### UX-040 — La página se declara siempre en inglés

| Campo | |
|---|---|
| Dónde | `frontend/index.html` (`<html lang="en">`) — toda la app |
| Evidencia | ![](frontend-ux-audit/device/00__start.png) `lang` nunca cambia con el idioma de la app: un lector de pantalla lee el español y el gallego con pronunciación inglesa |
| Guía | A-19 |
| Severidad | 3 |
| Esfuerzo | S |
| Propuesta | Actualizar `lang` del documento cada vez que cambia el idioma (es, gl, en) |

### UX-041 — En escritorio se ve la app de móvil estirada

| Campo | |
|---|---|
| Dónde | Todas las pantallas a 1280 px |
| Evidencia | ![](frontend-ux-audit/screens/today__main__d1280.png) Columna estrecha centrada y barra de pestañas inferior de móvil |
| Guía | D-01, N-01 |
| Severidad | 1 |
| Esfuerzo | M |
| Propuesta | Navegación lateral o superior a partir de ~1024 px y dos columnas donde tenga sentido (lista + detalle). Prioridad baja: el uso es sobre todo móvil |

### Sin conexión

Encontrados por el usuario en su móvil el 2026-11-18, después del informe
inicial: el teléfono había perdido el `adb reverse` y la app funcionaba sin
servidor desde la caché.

### UX-042 — Al desplazarse, el aviso de instalar tapa el de sin conexión

| Campo | |
|---|---|
| Dónde | `InstallBanner` y `OfflineBanner`: los dos son `position: sticky` con `top: 48px`. En toda página que se desplace con los dos visibles |
| Evidencia | ![](frontend-ux-audit/device/11__offline-product.png) Con la página desplazada, «Instala la app» (48–74 px) queda encima de «Sin conexión con el servidor…» (48–100 px): del aviso importante solo asoma «Última sincronización hace un momento», con el texto de en medio cortado |
| Guía | N-06, H-01, H-08, C-07 |
| Severidad | 3 — oculta precisamente el aviso que explica por qué la app no responde |
| Esfuerzo | S |
| Propuesta | Una sola zona de avisos fija bajo la cabecera, que apila los avisos en vez de superponerlos y muestra solo el de mayor prioridad: sin conexión > pendientes > notificaciones > instalar. Sin conexión, el de instalar no aparece (no se puede instalar sin servidor). Encaja con UX-009 |

### UX-043 — Sin conexión, el prospecto parece un error

| Campo | |
|---|---|
| Dónde | Ficha de producto, bloque «Prospecto» de `RegulatoryInfoSection` / `useLeaflet`, cuando el prospecto no está en la caché del dispositivo |
| Evidencia | ![](frontend-ux-audit/device/11__offline-product.png) Primero «Cargando el prospecto…», que no termina, y después «No se pudo cargar el prospecto.» en ámbar, con un «Reintentar» que no puede funcionar. El motivo real solo aparece al final y en gris, separado por la nota de la fuente: «Para actualizar hace falta conexión.» Esa nota («Fuente: AEMPS (CIMA)… Información orientativa…») queda pegada al bloque del prospecto y parece hablar de él, aunque no haya prospecto; en realidad describe toda la tarjeta (nombre oficial y chips) |
| Guía | H-09, N-06, H-01, CO-05 |
| Severidad | 3 — el usuario cree que algo está roto y prueba «Reintentar» en bucle |
| Esfuerzo | S |
| Propuesta | Sin conexión y sin el prospecto guardado: no intentar cargarlo y mostrar un mensaje neutro, sin color de aviso ni «Reintentar»: «El prospecto no está guardado en este dispositivo. Se descargará cuando vuelva la conexión». Reservar el error en ámbar y «Reintentar» para un fallo real del servidor. Un solo aviso de conexión por tarjeta (no «hace falta conexión» aparte). La nota de la fuente, debajo del nombre oficial y los chips, como pie de la tarjeta, sin que parezca parte del prospecto |

### UX-044 — Sin servidor, la app cree a ratos que hay conexión

| Campo | |
|---|---|
| Dónde | `src/sw.js` (NetworkFirst de `/api/` GET con caché de respaldo) y `src/api/client.js` (`setReachable(true)` ante cualquier respuesta no 5xx) |
| Evidencia | ![](frontend-ux-audit/device/11__offline-product.png) Con el servidor inalcanzable y la wifi del móvil activa, cada lectura que el service worker sirve desde su caché llega como **200**. El cliente lo toma por conexión y marca la app como conectada: el aviso de sin conexión desaparece y la oferta «¿Usar el nombre oficial?» se abre, porque la ficha en caché aún la tiene pendiente. La siguiente petición real falla y todo vuelve a «sin conexión». Responder la oferta falla y se aplaza a la próxima visita, así que reaparece una y otra vez. El service worker ya marca `X-From-Cache` en las respuestas de caché, pero solo cuando sustituyen un 502/503/504, no cuando falla la red |
| Guía | N-06, H-01, H-04 |
| Severidad | 3 — el estado de conexión parpadea y un modal se repite sin poder resolverse |
| Esfuerzo | S |
| Propuesta | Marcar con `X-From-Cache` **toda** respuesta servida desde la caché (también cuando falla la red) y que el cliente no la cuente como prueba de conexión: solo una respuesta de red o el sondeo de `/api/health/` devuelven el estado a «conectado». Así la oferta del nombre (que ya exige conexión) no aparece sin servidor |

### Lo que funciona bien

| Qué | Evidencia | Ítem |
|-----|-----------|------|
| Deslizar con el dedo real funciona, da «Deshacer» y no se dispara en scroll diagonal | `device/02__*.png` | T-06, H-03 |
| La tarjeta bloqueada por falta de stock explica «Sin stock disponible» | `device/08__offline-swipe-held.png` | H-01, H-05 |
| Sin conexión: el banner aparece al instante y las secciones bloqueadas lo explican | `device/08__offline-banner.png` | N-06 |
| El teclado numérico en las cantidades | `device/04__add-lot-keyboard-qty.png` | F-02 |
| Cancelar un toque arrastrando fuera | `device/09__*.png` | A-15 |
| La app instalada respeta las zonas seguras y el «atrás» entre pantallas | `device/07__standalone-*.png` | T-10 |
| Sin scroll horizontal a 320 px ni con zoom al 200 % | `measurements/scaling.json` | A-06 |
| El gestor de contraseñas funciona en el login | `device/04__login-keyboard-email.png` | A-24 |

### Corregido, pendiente de publicar

Detectados en el móvil antes de la auditoría y ya corregidos en el `/fix` sin
commitear de PR #105 (ya publicado en ese PR). Las capturas ya los muestran corregidos:

| Qué | Estado |
|-----|--------|
| Botones de entrada de lote «Automático»/«Manual» pequeños | Más grandes, azul marino con texto blanco |
| El pin y la etiqueta de grupo parecían deshabilitados | Pin fijado en azul marino con icono blanco; píldora con borde |
| Los chips regulatorios se abrían todos a la vez | Se abre uno cada vez |
| «Añadir lote» dentro de la tabla de lotes | Sección propia bajo la tabla |

**Corregidos el 2026-11-18, después del informe** (PR #107):

| Qué | Estado |
|-----|--------|
| UX-044: sin servidor, las copias de caché contaban como conexión (aviso que parpadea, oferta del nombre en bucle, Historial y Ajustes desbloqueados) | El service worker marca toda copia de caché (`X-From-Cache: offline`) y el cliente no la cuenta como conexión. Prueba E2E de regresión que falla con el código anterior |
| UX-042: el aviso de instalar tapaba el de sin conexión | Sin conexión no se muestra el de instalar |
| UX-043: el prospecto sin conexión parecía un error | Mensaje neutro sin «Reintentar», se descarga solo al volver la conexión; sin prospecto, sin nota de la fuente (decisión del usuario) |
| «Agotado» en la fila del inventario | El mismo botón de consumir en gris y deshabilitado, y «0 ud.» en rojo |
| Bloque «N productos requieren atención» | Eliminado (lo hace el filtro «Atención»); el motivo va en la línea de cada producto: stock, caducidad y datos de la agencia. **Cambia la decisión previa** de `inventory-at-scale.md` («un único banner, plegado por defecto»), a petición del usuario |
| La franja de color de las tarjetas de rutina no encajaba arriba y abajo (móvil) | En reposo, franja y tarjeta forman una sola pieza con las esquinas comunes |
| «(N caducadas)» junto a la cantidad cortaba el nombre del producto | Pasa a la línea de motivos, en la fila y en la cabecera de la ficha; plural corregido («1 caducada») |

Publicado en los PR #105 (el primer `/fix`) y #107 (el resto, apilado sobre #105); capturas de `docs/screenshots` regeneradas.

## Paleta y modo oscuro

### La paleta actual

Detalle en `frontend-ux-audit/palette/current.md`.

- **Contraste:** de 38 combinaciones de color por rol fallan 22, y de 77
  combinaciones reales del CSS fallan 23 (UX-001 a UX-004).
- **Daltonismo:** con deuteranopía, ámbar y rojo se confunden (UX-005).
- **Pulsado y deshabilitado:** entre los dos hay 1.27:1 (UX-006).
- **Colores con más de un significado** (UX-007):
  - el azul marino es acción y texto;
  - el blanco es superficie y texto sobre botones;
  - hay dos rojos para lo mismo;
  - el índigo de «compartido» está demasiado cerca del azul marino de
    «acción».
- **Faltan roles:** `on-primary`, borde de control, deshabilitado y
  contenedores de estado.

### Las opciones

Los estados (verde azulado, ámbar, carmesí) son iguales en las tres opciones:
el significado no debe cambiar con la marca.

| | A · Identidad actual corregida | B · Cobalto | C · Neutro cálido |
|---|---|---|---|
| Idea | Mismo azul marino `#454961` y amarillo; corrige lo que falla | Primario azul `#1e40af`, violeta para «compartido», grises neutros | Primario casi negro `#292524`, grises piedra, el amarillo como identidad |
| Claro | ![](frontend-ux-audit/palette/screens/a__light__today.png) | ![](frontend-ux-audit/palette/screens/b__light__today.png) | ![](frontend-ux-audit/palette/screens/c__light__today.png) |
| Oscuro | ![](frontend-ux-audit/palette/screens/a__dark__today.png) | ![](frontend-ux-audit/palette/screens/b__dark__today.png) | ![](frontend-ux-audit/palette/screens/c__dark__today.png) |

Rejilla completa (Hoy, Inventario y Producto × 4 paletas × 2 modos):
`frontend-ux-audit/palette/compare.html`.

| Medida | Actual | A claro / oscuro | B claro / oscuro | C claro / oscuro |
|--------|--------|------------------|------------------|------------------|
| Parejas por rol que fallan (de 38) | 22 | 0 / 0 | 0 / 0 | 0 / 0 |
| Parejas reales del CSS que fallan (de 77) | 23 | 0 / 0 | 0 / 0 | 0 / 0 |
| axe `color-contrast` en Hoy + Inventario + Producto (nodos) | 29 | 0 / 0 | 0 / 0 | 0 / 0 |
| Texto terciario sobre blanco | 2.56 | 5.60 / 6.18 | 5.78 / 6.65 | 5.74 / 6.15 |
| Texto sobre el botón principal | 8.83 | 8.83 / 8.85 | 8.72 / 8.11 | 15.17 / 12.08 |
| Daltonismo: distancia mínima entre estados, deuteranopía / protanopía (≥ 0.08) | 0.052 / 0.123 | 0.082 / 0.108 · 0.107 / 0.156 | igual que A | igual que A |
| Contraste del texto secundario frente al deshabilitado (≥ 1.8×) | — (no hay deshabilitado propio) | 2.38× / 2.75× | 2.72× / 3.23× | 2.51× / 3.44× |

Los criterios de daltonismo y de «deshabilitado distinto de secundario» son
propios, porque WCAG no da cifra. Todo se verifica con `tools/palette.mjs`,
que devuelve error si alguna opción falla.

### Recomendación

**A — identidad actual corregida.**

- **Es la más barata:** solo cambian valores de tokens y los roles que faltan
  (esfuerzo S).
- **Conserva el aspecto que el usuario ya conoce** y cierra todos los fallos
  de contraste.
- **El azul marino es fuerte para personas mayores:** 8.8:1 como fondo de
  botón.

**B** tiene una ventaja real: el azul es la convención de «esto se toca», y
separa a primera vista acción, texto y compartido (ayuda a C-02 y H-06). Pero
exige separar antes `--c-primary` de los textos destacados (9 reglas). Si no,
los títulos se ven como enlaces (`palette/screens/b__light__product.png`).
Tiene sentido si se quiere renovar la imagen.

**C** no se recomienda tal cual. En oscuro, su botón principal casi blanco
deslumbra, y el primario casi negro en claro le resta calidez a una app de
cuidados.

La decisión es tuya: elegir A, B o C.

**Decisión del usuario (2026-11-18), paleta U, en `options.css` y en `palette/screens/u__*.png`:**

- **Claro:** la paleta actual. El amarillo del logo (`#fcd34d`) se usa para «aviso» en franjas, puntos y bordes, y los textos de aviso en amarillo oscuro (`#a16207`, 4.92:1).
- **Oscuro:** la opción A, con el amarillo del logo también en los textos (se lee bien sobre oscuro).
- **Rutinas:** el texto del tiempo («En 1h», «Atrasado 7 días») va en gris normal en los dos modos, porque la franja y el punto ya dan el estado.
- **Pendiente para P1:** en claro siguen los fallos de contraste de la paleta actual (axe: 3 nodos en Hoy, 13 en Inventario y 13 en Producto; grises claros, rojo y verde). P1 tiene que decidir cómo cerrarlos sin cambiar el aspecto elegido.

![Paleta elegida: arriba claro, abajo oscuro; Hoy, Inventario y Producto](frontend-ux-audit/palette/chosen_u.png)

### Paleta propuesta: colores y usos

La referencia completa está en `frontend-ux-audit/palette/PALETTE.md`, y en
la página tiene su propia sección, «Colores», con muestras. Recoge los 34
roles agrupados en ocho familias: marca, acción, texto, superficies, bordes y
foco, estados, compartido, y borrar y deshabilitado. De cada rol da:

- para qué se usa y para qué **nunca** debe usarse;
- su valor en A claro y oscuro;
- su contraste verificado;
- su valor actual.

Al final, los valores que cambian en B y C.

Resumen de la opción A, la recomendada:

| Familia | Claro | Oscuro | Regla principal |
|---------|-------|--------|-----------------|
| Acción | `#454961` relleno, texto `#ffffff` | `#b9bde0` relleno, texto `#1d2029` | Solo para lo que se toca; el hover oscurece, nunca transparenta |
| Marca | `#fcd34d` con texto `#78350f` | igual | Solo fondo de sincronización y pendientes; nunca botón ni texto |
| Texto | `#454961` / `#575c75` / `#63677a` | `#e6e7ef` / `#b8bccc` / `#9a9fb2` | Los tres niveles ≥ 4.5:1; la jerarquía la marcan tamaño y peso |
| Superficies | fondo `#fafafa`, tarjeta `#ffffff`, relleno `#f4f4f5` | `#14161d` / `#1d2029` / `#262a35` | En oscuro, tres niveles en vez de sombras |
| Bordes | decorativo `#e4e4e7`; de control `#8a8ea1` (nuevo) | `#343849`; `#6f7590` | Un campo o botón con borde usa siempre el de control (≥ 3:1) |
| Estados | al día `#0f766e`, aviso `#a16207`, peligro `#9f1239` | `#2dd4bf`, `#fbbf24`, `#f87171` | Iguales en A, B y C; se distinguen también con daltonismo |
| Compartido | `#4a56a1` | `#a5b4fc` | Solo «compartido»; nunca acción |
| Deshabilitado (nuevo) | relleno `#f0f0f2`, texto `#8d91a0` | `#23262f` / `#6c7186` | Sustituye a `opacity: 0.6`; se distingue de «pulsado» |

### Modo oscuro

Detalle en `frontend-ux-audit/palette/dark-mode.md`.

- **Basta con los tokens en reposo:** con solo cambiar los tokens, las tres
  pantallas probadas quedan bien en oscuro (0 nodos de axe y 0 fondos claros
  fijos).
- **Lo que se rompe está en los estados que esas capturas no muestran:**
  - el hover de tarjeta en `#fdfdfd`;
  - los rellenos `rgba(0,0,0,.03)`, que desaparecen;
  - las sombras, invisibles;
  - los controles nativos sin `color-scheme`;
  - `theme-color` y el manifiesto.
- **Coste: M** (3–4 tareas), siempre después de aplicar la paleta elegida y
  separar los roles. Si se hiciera antes, sería L.

## Planes propuestos

Cada plan seguiría el camino `/dev-1-plan` → `/dev-2-tasks` → `/dev-3-run`.
Orden recomendado y dependencias:

```
P7 (axe en CI) ─────────────────────────────────────────────┐
P1 (tokens: paleta + tipografía) ──→ P2 (botones y táctil) ──┼──→ P6 (modo oscuro)
        └──────────────→ P3 (modales, atrás y teclado)        │
P4 (respuesta y deshacer) ← T128/T129; condiciona T130       │
P5 (formularios, etiquetas e idioma) ────────────────────────┘
P8 (escritorio) — opcional, al final
```

| Plan | Objetivo | Cierra | Depende de | Tamaño |
|------|----------|--------|------------|--------|
| **P1 — Tokens de color y tipografía** ✅ **Hecho** (fase 1 del roadmap, T144–T149, 2026-11-19) | Aplicar la paleta elegida (A/B/C) con sus roles y una escala tipográfica de ≤ 8 tamaños y mínimo 12 px; ajuste «Tamaño del texto» en Ajustes | UX-001, 002, 004, 005, 007, 010, 011, 013. **Fase 1 cierra** UX-004 (el resto: borde de control `--c-outline` ≥ 3:1), 005 (tonos de estado y contorno `--c-warning-ring` en el punto y la franja de «aviso», la parte 2 de T143), 007 (funciones de color con sus «on-»), 010 (escala `--fs-*` en rem, mínimo 12 px) y 011 (ajuste «Tamaño del texto»); en parte UX-006 (tokens `--c-pressed` y `buttons.disabled`; el sistema de botones es la fase 2). UX-013 (dos líneas en el nombre) pasa a la fase 2 | Elección de paleta | M |
| **P2 — Botones, objetivos táctiles y barra inferior** | 5 variantes × 2 tamaños a ≥ 44 px; estados pulsado y deshabilitado propios; acciones con texto; acción principal al alcance del pulgar; barra inferior al estilo Spotify (V2 de UX-012) | UX-003, 006, 012, 014, 015, 018, 032, 034, 035, 036, 037 | P1 | M |
| **P3 — Modales, atrás y teclado** | `ModalFrame` con «atrás», botón de cerrar siempre visible, orden único de acciones, modales que suben con el teclado, foco al primer error | UX-019, 023, 026, 027, 031, 038 | P1 (estilos) | M |
| **P4 — Respuesta y deshacer** | Un solo sistema de avisos (cola, ≥ 10 s con acción); deshacer al consumir; alternativa de un toque y pista del gesto de completar | UX-016, 020, 021, 022, 043 | T128, T129 | S |
| **P5 — Formularios, etiquetas e idioma** | Etiquetas en todas las entradas, `lang` dinámico, formatos de fecha/hora y plurales, formulario de producto simplificado, reordenar sin arrastre, login | UX-017, 024, 025, 028, 029, 030, 033, 040 | — | M |
| **P6 — Modo oscuro** ✅ **Hecho** (fase 1 del roadmap, T147–T148, 2026-11-19) | Tokens oscuros, `prefers-color-scheme` y, **aunque se siga el tema del móvil, un selector «Sistema / Claro / Oscuro» en Ajustes, junto al de idioma** (petición del usuario); `theme-color` y manifiesto; una sola zona de avisos con prioridad | UX-008, 009. **Fase 1 cierra** UX-008 (tema oscuro, selector «Sistema / Claro / Oscuro» en Ajustes, `theme-color` por tema; el manifiesto se queda en claro porque la plataforma no admite variante oscura). UX-009 (una sola zona de avisos, instalar descartable) pasa a la fase 2 | P1, P2 | M |
| **P7 — Accesibilidad en CI** ✅ **Hecho** (T138–T142, 2026-11-19) | axe en la E2E sobre los 42 estados de la auditoría, móvil y escritorio, bloqueante con *serious*/*critical*; y los arreglos para dejarlo en verde: paleta elegida en claro (T139), etiquetas y nombres (T140), objetivos táctiles (T141) | Cierra UX-001, 002, 025, 030; en parte UX-003 (contraste, no la forma), 004 (anillo de foco; el borde de los campos sigue a 1.27:1, axe no lo mide), 015 (el ✓; los «Cerrar» y «×» pequeños no los marca axe) y 017 (solo el ARIA del asa; reordenar sin arrastre es T143) | — | S |
| **P8 — Escritorio y estructura de Producto** | Navegación de escritorio y orden de las secciones de Producto | UX-039, 041 | P2 | M |
| **F — Arreglos inmediatos (`/fix`)** | Fallos de código encontrados en el móvil, independientes de los planes: el estado de conexión con respuestas de caché y los avisos superiores apilados | UX-044, 042 | — | S |

**P7 está justificado por los datos**: 80 de 84 análisis tienen al menos una
violación, y varias (como `label` o `aria-prohibited-attr`) volverían a entrar
sin que nadie lo notase. Conviene hacerlo **primero**, en modo informe, y
pasarlo a bloqueante cuando P1 y P5 estén hechos.

**Tareas pendientes afectadas (T124–T131):**

- **T128 y T129** (deshacer y flujo único de consumir) cierran UX-020. Deben
  usar el sistema de avisos de P4: o se hace P4 antes, o T129 lo define.
- **T130** (deslizar para consumir) está sujeta a WCAG 2.5.7: necesita la
  alternativa de un toque y una pista del gesto, igual que UX-016, y botones
  de consumir de ≥ 44 px (P2). Conviene revisar su plan antes de ejecutarla.
- **T131** (E2E y capturas) se beneficiaría de P7: añadir axe al nuevo flujo.
- **T124–T127** (reglas de consumo) no tienen impacto visual, salvo el modal
  de lote (UX-033: fechas ISO y «Sin ID»), que T125 ya toca.

## Estado tras la fase 2 (2026-11-23)

| Hallazgo | Cerrado en | Comprobación en el móvil real |
|---|---|---|
| UX-003, 006 (resto), 014 | T150 | Parcial: objetivos medidos; el tacto fino sigue en `PHONE_QA_PENDING.md` |
| UX-012 | T151 | Sí |
| UX-018, 034 | T152 | Sí. «Atrás» con el menú abierto sale de la pantalla: pasa a la fase 3 |
| UX-036 | T153 | Sí, lotes y contactos |
| UX-017 y T143 parte 1 | T154 | Sí, Subir/Bajar con toques reales |
| UX-009 | T155 + acciones pendientes (PR #113) | Sí. **Decisión cambiada:** el aviso de acciones pendientes no se puede cerrar |
| UX-013, 035, 037 | T156 | 035 y 037 sí; 013 sin nombres largos en la semilla, cubierto a 320 px |
| UX-015 (resto), 032 | T150, T152 | Cierre de modales en la fase 3 |

## Estado tras la fase 3 (2026-11-23)

| Hallazgo | Cerrado en | Comprobación en el móvil real |
|---|---|---|
| UX-015 (cierre de modales) | T208 | Pendiente: sin teléfono conectado |
| UX-019 y «atrás» en «Más» | T207, T209, T210 | Pendiente. Cubierto por `overlay-back.spec.js` |
| UX-023 | T213 | Pendiente |
| UX-026 | T211, T213 | Pendiente: teclado simulado con un viewport reducido |
| UX-027 | T211, T213 | Pendiente: teclado simulado con un viewport reducido |
| UX-031 | T212 | Pendiente |
| UX-038 | T208, T209 | Pendiente: cerrar con «atrás» probado con cámara falsa |

## Anexos

### A. Cifras de las mediciones (T134)

| Medición | Resultado |
|----------|-----------|
| axe, análisis con violaciones | 80 / 84 |
| Reglas axe *serious*/*critical* | `color-contrast` (80 análisis, 1 078 nodos) · `label` (16, 22) · `label-content-name-mismatch` (10, 20) · `target-size` (5, 44) · `select-name` (4, 4) · `aria-prohibited-attr` (2, 8) |
| Elementos interactivos medidos | 1 912 (43 estados × `s360` y `m412`) |
| Por debajo de 44 px | 1 609 (84 %) |
| Por debajo de 24 px sin excepción | 4 (más el ✓ de axe) |
| Tamaños de letra distintos | 22 (33 usos < 12 px; mínimo 9.6 px) |
| Clases de botón | 27 (7 sin uso) |
| Radios / espaciados distintos | 9 / 32 |
| Colores literales fuera de tokens | 21 (17 `rgba`, 4 hex) |
| Reflow a 320 px y zoom 200 % | 0 scroll horizontal |
| Espaciado de texto a 320 px | 12 recortes nuevos en Inventario, 1 en la barra inferior |

### B. Ficheros de la auditoría

| Qué | Dónde |
|-----|-------|
| Lista de comprobación | `frontend-ux-audit/checklist.md` |
| Capturas e índice | `frontend-ux-audit/screens/` (137) e `INDEX.md` |
| Mediciones | `frontend-ux-audit/measurements/` (`SUMMARY.md` y JSON) |
| Dispositivo real | `frontend-ux-audit/device/NOTES.md` (53 capturas) |
| Paleta | `frontend-ux-audit/palette/` (`current.md`, `options.css`, `options_contrast.json`, `compare.html`, `dark-mode.md`) |
| Scripts | `frontend-ux-audit/tools/` (`capture.mjs`, `measure.mjs`, `palette.mjs`) |

### C. Límites de la auditoría

- **No verificado en el dispositivo:**
  - el permiso de cámara denegado (lo cubren los tests unitarios);
  - la cola de pendientes con la red cortada de verdad (capturada en
    emulación, en T133).
- **Capturas emuladas de Hoy:** muestran la franja ancha del diseño de ratón.
  En el móvil real es de 4 px.
- **Lectores de pantalla:** no se recorrió la app con TalkBack. Los hallazgos
  de nombre y rol salen de axe, y una pasada con TalkBack queda como
  verificación de P5.
- **Código muerto:** `GroupPickerModal` no lo usa ninguna página.
