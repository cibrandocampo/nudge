# T143 — Accesibilidad: fallos encontrados fuera del alcance de P7

## Context

Durante T138–T140 (serie P7, [docs/plans/a11y-ci.md](../plans/a11y-ci.md)) salieron
dos fallos que el spec de axe **no** detecta y que la serie no cubre:

1. **Reordenar categorías solo con arrastre** (`StockGroupsPage`, hallazgo
   UX-017 de la auditoría). El orden se cambia con arrastrar y soltar de HTML5
   (`draggable`), sin alternativa de teclado ni de un toque (WCAG 2.1.1 y
   2.5.7). En T140 el asa pasó a `role="img"` para que su nombre sea válido,
   pero sigue sin haber forma de reordenar sin arrastrar. Además, Chrome en
   Android no hace arrastre HTML5 con el dedo: **es probable que en el móvil no
   se pueda reordenar en absoluto**.
2. **Contraste no textual del amarillo de aviso** (WCAG 1.4.11). Con la paleta
   elegida (T139), el amarillo del logo (`--c-warning` #fcd34d) es el relleno
   del punto de estado y de la franja de las tarjetas de rutina: 1.44:1 sobre
   blanco, por debajo de 3:1. axe no mide contraste no textual. El plan lo
   aceptó porque el estado también se dice en texto; esta tarea le da una
   segunda pista de forma para que el color no sea el único medio (WCAG 1.4.1)
   sin cambiar el color elegido por el usuario.

**Dependencies**: None (independiente de T141/T142; si se hace antes de T142,
el spec a11y debe seguir en verde en lo que ya esté cerrado).

## Objective

Poder reordenar categorías con teclado y con un toque (también en el móvil), y
que el estado «aviso» no dependa solo de un amarillo de 1.44:1.

## Step 1 — Confirmar el comportamiento actual en el móvil

En el teléfono real (Android, Chrome), en `/inventory/groups`, intentar
reordenar arrastrando el asa con el dedo. Anotar si funciona o no (captura).
Es la evidencia de si el fallo es solo de accesibilidad o también funcional.

## Step 2 — Reordenar sin arrastrar

En cada fila de categoría, dos botones «Subir» y «Bajar» (iconos con
`aria-label`, ≥ 44 px de zona tocable, deshabilitados en el primer y último
puesto). Usan la misma llamada de reordenación que el arrastre (leer
`StockGroupsPage.jsx` y su hook/API), sin conexión se comportan como el resto
de acciones bloqueadas. El arrastre con ratón se mantiene.

Alternativa aceptable si el diseño lo pide: un modo «Reordenar» que muestra
los botones solo mientras está activo. Elegir una y justificarla en las
decisiones de diseño.

Textos nuevos en es/en/gl.

## Step 3 — Segunda pista para «aviso»

El punto de estado y la franja en reposo de la tarjeta de rutina distinguen
«aviso» también por forma, no solo por color. Por ejemplo:
- punto de aviso con borde oscuro (`--c-warning-text`) que llegue a 3:1 contra
  el fondo, o una forma distinta (anillo / medio punto) para aviso;
- franja de aviso con un borde interior de `--c-warning-text`.

Elegir la variante que mantenga el aspecto de la paleta elegida (el amarillo
del logo sigue siendo el relleno) y verificar el contraste del borde con el
script de la paleta o un cálculo guardado en la evidencia. Aplicar el mismo
criterio al punto de severidad de las filas del inventario y de las cabeceras
de grupo.

## DoD — Definition of Done

1. Evidencia del Step 1 (captura y nota del móvil real).
2. Reordenar con teclado: con el foco en «Bajar» y Enter, la categoría baja un puesto y el orden persiste tras recargar (test unitario + E2E en `inventory-groups.spec.js` o un spec nuevo).
3. Reordenar con un toque en contexto táctil (E2E con `hasTouch`/`isMobile`).
4. El borde/forma de aviso alcanza ≥ 3:1 contra la superficie (cálculo en la evidencia) y el punto/franja de aviso se distinguen de «al día» y «peligro» sin color (captura con `Emulation.setEmulatedVisionDeficiency: achromatopsia`).
5. Spec a11y sin violaciones nuevas en `groups__main`, `today__main` e `inventory__main`.
6. Suite unitaria en verde, ESLint y Prettier limpios, paridad i18n.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Móvil real | captura + nota | `evidence/T143/phone_drag.png`, `phone_drag.txt` | comportamiento anotado |
| 2 | Teclado | E2E de reordenar con teclado | `evidence/T143/e2e_keyboard.txt` | pasa, orden persiste |
| 3 | Toque | E2E táctil | `evidence/T143/e2e_touch.txt` | pasa |
| 4 | Contraste de la forma | cálculo | `evidence/T143/warning_shape_contrast.txt` | ≥ 3:1 |
| 5 | Sin color | captura en acromatopsia | `evidence/T143/achromatopsia.png` | aviso distinguible |
| 6 | a11y | spec a11y (tres estados) | `evidence/T143/a11y.txt` | 0 violaciones nuevas |
| 7 | Unitarios + i18n | `docker compose -f dev/docker-compose.yml exec frontend npx vitest run 2>&1` | `evidence/T143/vitest.txt` | 0 fallos, claves iguales |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/pages/StockGroupsPage.jsx` / `.module.css` | MODIFY |
| `frontend/src/styles/cards.module.css` (puntos de estado) | MODIFY |
| `frontend/src/components/RoutineCard.module.css` (franja en reposo) | MODIFY |
| `frontend/src/i18n/{es,en,gl}.json` | MODIFY |
| `frontend/src/pages/__tests__/StockGroupsPage.test.jsx` | MODIFY |
| `e2e/tests/inventory-groups.spec.js` (o spec nuevo) | MODIFY/CREATE |
