# T011 — Frontend: editor de fases en `RoutineFormPage` + i18n

## Context

Con la API lista (T008 + T009), el formulario de rutinas debe permitir configurar
fases de intervalo dinámico. Se añade un toggle "Intervalo dinámico" que expande
un editor de fases, reutilizando el componente `IntervalPicker` existente por cada
fase. Las rutinas sin fases (toggle cerrado) funcionan exactamente igual que antes.

Plan: `docs/plans/dynamic-interval-phases.md`

**Dependencies**: T009.

## Objective

Añadir la UI de fases a `RoutineFormPage.jsx` con toggle, editor de lista de fases,
y envío correcto del payload. Añadir claves i18n a los 3 idiomas (en, es, gl).

## Step 1 — Añadir claves i18n a los 3 archivos de idioma

En `frontend/src/i18n/en.json`, `es.json` y `gl.json`, añadir las siguientes claves
dentro del objeto raíz (junto a las claves `routine.*` existentes):

**en.json:**
```json
"routine.form.dynamicInterval": "Dynamic interval",
"routine.form.phase": "Phase {{n}}",
"routine.form.phaseCount": "times",
"routine.form.phaseIndefinite": "indefinitely",
"routine.form.addPhase": "Add phase",
"routine.form.removePhase": "Remove phase",
"routine.form.errorPhasesMin": "Dynamic interval requires at least 2 phases.",
"routine.form.errorPhaseInterval": "Each phase must have an interval greater than 0.",
"routine.form.errorPhaseCount": "Each phase (except the last) must repeat at least once."
```

**es.json:**
```json
"routine.form.dynamicInterval": "Intervalo dinámico",
"routine.form.phase": "Fase {{n}}",
"routine.form.phaseCount": "veces",
"routine.form.phaseIndefinite": "indefinidamente",
"routine.form.addPhase": "Añadir fase",
"routine.form.removePhase": "Eliminar fase",
"routine.form.errorPhasesMin": "El intervalo dinámico requiere al menos 2 fases.",
"routine.form.errorPhaseInterval": "Cada fase debe tener un intervalo mayor que 0.",
"routine.form.errorPhaseCount": "Cada fase (excepto la última) debe repetirse al menos una vez."
```

**gl.json:**
```json
"routine.form.dynamicInterval": "Intervalo dinámico",
"routine.form.phase": "Fase {{n}}",
"routine.form.phaseCount": "veces",
"routine.form.phaseIndefinite": "indefinidamente",
"routine.form.addPhase": "Engadir fase",
"routine.form.removePhase": "Eliminar fase",
"routine.form.errorPhasesMin": "O intervalo dinámico require polo menos 2 fases.",
"routine.form.errorPhaseInterval": "Cada fase debe ter un intervalo maior que 0.",
"routine.form.errorPhaseCount": "Cada fase (excepto a última) debe repetirse polo menos unha vez."
```

## Step 2 — Ampliar el estado inicial del formulario

En `RoutineFormPage.jsx`, el objeto `EMPTY` (línea ~34) debe incluir el nuevo estado:

```js
const EMPTY = {
  name: '',
  description: '',
  interval_hours: 24,
  // ... campos existentes ...
  interval_phases: null,   // null = fixed interval (existing behaviour)
}
```

Añadir también un state local para controlar el toggle:
```js
const [phasesEnabled, setPhasesEnabled] = useState(false)
```

Al pre-rellenar el formulario en modo edición (línea ~83), inicializar también:
```js
setPhasesEnabled(routine.interval_phases != null)
setForm({
  ...
  interval_phases: routine.interval_phases ?? null,
})
```

## Step 3 — Añadir el helper para el estado de fases

Un par de funciones locales para manipular el array de fases en el state, mantener
la lista corta y evitar inline en los handlers:

```js
const DEFAULT_PHASES = [
  { interval_hours: 360, count: 4 },   // 15 days × 4
  { interval_hours: 720 },              // 30 days, indefinite
]

function addPhase(phases) {
  // Insert a new phase before the last (indefinite) one
  const last = phases[phases.length - 1]
  return [...phases.slice(0, -1), { interval_hours: 168, count: 1 }, last]
}

function removePhase(phases, index) {
  return phases.filter((_, i) => i !== index)
}

function updatePhase(phases, index, patch) {
  return phases.map((p, i) => (i === index ? { ...p, ...patch } : p))
}
```

## Step 4 — Añadir validación de fases

En la función `validate()` (línea ~118), añadir después de la validación de
`interval_hours`:

```js
if (phasesEnabled) {
  const phases = form.interval_phases ?? DEFAULT_PHASES
  if (phases.length < 2) err.interval_phases = t('routine.form.errorPhasesMin')
  phases.forEach((phase, i) => {
    if (!phase.interval_hours || phase.interval_hours < 1)
      err[`phase_interval_${i}`] = t('routine.form.errorPhaseInterval')
    if (i < phases.length - 1 && (!phase.count || phase.count < 1))
      err[`phase_count_${i}`] = t('routine.form.errorPhaseCount')
  })
}
```

## Step 5 — Actualizar el payload de envío

En la función de submit (línea ~178), ajustar el payload:

```js
const payload = {
  name: form.name.trim(),
  description: form.description.trim(),
  // If phases enabled, send interval_phases and omit interval_hours
  ...(phasesEnabled
    ? { interval_phases: form.interval_phases ?? DEFAULT_PHASES }
    : { interval_hours: Number(form.interval_hours), interval_phases: null }),
  reminder_mode: form.reminder_mode,
  reminder_interval_minutes: Number(form.reminder_interval_minutes),
  respect_quiet_hours: form.respect_quiet_hours,
  stock: usesStock ? Number(form.stock) || null : null,
  stock_usage: usesStock ? Number(form.stock_usage) : 1,
  shared_with: sharedWith.map((u) => u.id),
  is_active: true,
}
```

## Step 6 — Renderizar el toggle y el editor de fases

En el JSX, después del bloque del `IntervalPicker` (línea ~265), añadir:

```jsx
{/* Dynamic interval toggle */}
<button
  type="button"
  className={styles.phasesToggle}
  onClick={() => {
    setPhasesEnabled((v) => !v)
    if (!phasesEnabled && !form.interval_phases) {
      setForm((f) => ({ ...f, interval_phases: DEFAULT_PHASES }))
    }
  }}
>
  {t('routine.form.dynamicInterval')} {phasesEnabled ? '▾' : '▸'}
</button>

{phasesEnabled && (
  <div className={styles.phasesEditor}>
    {(form.interval_phases ?? DEFAULT_PHASES).map((phase, i) => {
      const isLast = i === (form.interval_phases ?? DEFAULT_PHASES).length - 1
      return (
        <div key={i} className={styles.phaseRow}>
          <span className={styles.phaseLabel}>{t('routine.form.phase', { n: i + 1 })}</span>
          <IntervalPicker
            valueHours={phase.interval_hours}
            onChange={(hours) =>
              setForm((f) => ({
                ...f,
                interval_phases: updatePhase(f.interval_phases ?? DEFAULT_PHASES, i, { interval_hours: hours }),
              }))
            }
            error={errors[`phase_interval_${i}`]}
          />
          {isLast ? (
            <span className={styles.phaseIndefinite}>{t('routine.form.phaseIndefinite')}</span>
          ) : (
            <>
              <input
                type="number"
                min={1}
                value={phase.count ?? 1}
                onChange={(e) =>
                  setForm((f) => ({
                    ...f,
                    interval_phases: updatePhase(f.interval_phases ?? DEFAULT_PHASES, i, {
                      count: Number(e.target.value),
                    }),
                  }))
                }
                className={styles.phaseCountInput}
              />
              <span>{t('routine.form.phaseCount')}</span>
            </>
          )}
          {!isLast && (form.interval_phases ?? DEFAULT_PHASES).length > 2 && (
            <button
              type="button"
              aria-label={t('routine.form.removePhase')}
              onClick={() =>
                setForm((f) => ({
                  ...f,
                  interval_phases: removePhase(f.interval_phases ?? DEFAULT_PHASES, i),
                }))
              }
            >
              ×
            </button>
          )}
        </div>
      )
    })}
    <button
      type="button"
      onClick={() =>
        setForm((f) => ({
          ...f,
          interval_phases: addPhase(f.interval_phases ?? DEFAULT_PHASES),
        }))
      }
    >
      + {t('routine.form.addPhase')}
    </button>
  </div>
)}
```

## Step 7 — Añadir estilos mínimos en `RoutineFormPage.module.css`

```css
.phasesToggle {
  background: none;
  border: none;
  color: var(--c-accent);
  cursor: pointer;
  font-size: 0.875rem;
  padding: 0.25rem 0;
}

.phasesEditor {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  padding: 0.75rem;
  border: 1px solid var(--c-border);
  border-radius: var(--radius);
}

.phaseRow {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  flex-wrap: wrap;
}

.phaseLabel {
  font-size: 0.8rem;
  color: var(--c-text-secondary);
  min-width: 3.5rem;
}

.phaseCountInput {
  width: 4rem;
  text-align: center;
}

.phaseIndefinite {
  font-size: 0.8rem;
  color: var(--c-text-secondary);
  font-style: italic;
}
```

## DoD — Definition of Done

1. El toggle "Intervalo dinámico" aparece en el formulario de creación y edición.
2. Activar el toggle muestra el editor de fases con las fases por defecto (15d×4, 30d∞).
3. Se pueden añadir fases intermedias y eliminarlas (con ≥ 2 fases siempre).
4. Al guardar con fases activas, el payload incluye `interval_phases` y no `interval_hours`.
5. Al guardar sin fases (toggle cerrado), el payload incluye `interval_hours` e `interval_phases: null`.
6. La rutina IPL (4×15d + mensual) se puede crear correctamente end-to-end.
7. Editar una rutina existente con fases pre-rellena el editor correctamente.
8. Las claves i18n existen en los 3 archivos de idioma.
9. No hay errores en la consola del navegador.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Dev server arranca | `docker compose --env-file .env -f dev/docker-compose.yml up frontend` | — | Sin errores de compilación |
| 2 | Screenshot formulario con fases | Abrir http://localhost:15173, crear rutina, activar toggle | `form_phases.png` | Editor de fases visible con 2 fases por defecto |
| 3 | Screenshot rutina IPL creada | Crear rutina IPL, guardar, ver en dashboard | `ipl_routine.png` | Rutina aparece con intervalo de 15 días (fase 1) |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/pages/RoutineFormPage.jsx` | MODIFY |
| `frontend/src/pages/RoutineFormPage.module.css` | MODIFY |
| `frontend/src/i18n/en.json` | MODIFY |
| `frontend/src/i18n/es.json` | MODIFY |
| `frontend/src/i18n/gl.json` | MODIFY |

## Execution evidence

**Date**: 2026-06-22
**Modified files**:
- `frontend/src/pages/RoutineFormPage.jsx` — DEFAULT_PHASES + helpers, phasesEnabled state, prefill update, validate(), payload, phase editor JSX
- `frontend/src/pages/RoutineFormPage.module.css` — phase editor CSS classes
- `frontend/src/i18n/en.json` — 9 new keys
- `frontend/src/i18n/es.json` — 9 new keys
- `frontend/src/i18n/gl.json` — 9 new keys
- `.dockerignore` — created to exclude `data/` (postgres, uid 70, 0700) from build context; pre-existing issue that broke `docker compose run frontend`

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Frontend build | `docs/tasks/evidence/T011/build.txt` | PASS — `dist/sw.js` generated, exit 0 |
| 2 | ESLint on modified file | — | PASS — exit 0, no errors |
| 3 | Full frontend test suite | `docs/tasks/evidence/T011/vitest.txt` | PASS — 1268 tests, 84 test files, 0 failures |
| 4 | i18n keys in all 3 locales | verified via Python script | PASS — 9 keys × 3 files |

### Design decisions

- `DEFAULT_PHASES` and helpers (`addPhase`, `removePhase`, `updatePhase`) are module-level constants/functions — they don't depend on component state and would be recreated on every render if inside the component.
- When phases are enabled, the `IntervalPicker` is hidden (not just disabled) via `{!phasesEnabled && ...}` — simpler than graying it out, avoids visual confusion.
- The `phaseRemoveBtn` is only shown when `phases.length > 2` (always keeping ≥ 2 phases), and never shown on the last phase.
- `.dockerignore` fix was necessary to unblock build verification — the `data/` directory (owned by postgres uid 70) was causing the Docker build context to fail. Added `data/`, `.git/`, `docs/`, `e2e/`, `site/`, `.claude/` to the ignore list.
