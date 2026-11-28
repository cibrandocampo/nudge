# T001 — Frontend: mostrar versión en Settings

## Context

Los usuarios y desarrolladores necesitan saber exactamente qué build de Nudge
está desplegado. Este task añade el string de versión al pie de la página
Settings, centrado y con estilo muy discreto.

El valor proviene de `import.meta.env.VITE_APP_VERSION`. En dev/local, la
variable no está definida y se muestra `"dev"` como fallback. La inyección
del valor real en producción es responsabilidad de T002.

Plan: [docs/plans/app-version-display.md](../plans/app-version-display.md)

**Dependencies**: None.

## Objective

Añadir un párrafo con la versión al pie de `SettingsPage`, fuera de cualquier
`<Section>`, con estilo centrado, fuente pequeña y color `--c-text-3`.
En el servidor de desarrollo local, debe mostrarse `dev`.

## Step 1 — Añadir clase CSS `.appVersion`

En `frontend/src/pages/SettingsPage.module.css`, añadir al final del archivo:

```css
.appVersion {
  text-align: center;
  font-size: 0.7rem;
  color: var(--c-text-3);
  padding: 1.5rem 0 0.5rem;
}
```

`--c-text-3` está definido en `frontend/src/index.css` como `#a1a1aa` — el
tono de texto más tenue del tema.

## Step 2 — Renderizar la versión en SettingsPage

En `frontend/src/pages/SettingsPage.jsx`, localizar el cierre del contenedor
principal (línea ~322, justo antes del `</div>` que cierra
`<div className={s.container}>`):

```jsx
      {showPwModal && <ChangePasswordModal onClose={() => setShowPwModal(false)} />}
    </div>   // ← aquí está el cierre
```

Insertar el párrafo justo antes de ese `</div>`:

```jsx
      {showPwModal && <ChangePasswordModal onClose={() => setShowPwModal(false)} />}
      <p className={s.appVersion}>{import.meta.env.VITE_APP_VERSION ?? 'dev'}</p>
    </div>
```

No importar nada nuevo — `import.meta.env` es global en Vite.

## Step 3 — Verificar en el servidor de desarrollo

Arrancar el entorno de desarrollo y abrir la página Settings:

```bash
docker compose -f dev/docker-compose.yml up -d
```

Navegar a Settings y confirmar que al pie de la página aparece `dev` en texto
pequeño y centrado, sin interferir con las secciones.

## Step 4 — Lint y tests

```bash
docker compose -f dev/docker-compose.yml exec frontend npm run lint -- --max-warnings 0
docker compose -f dev/docker-compose.yml exec frontend npm run test:coverage
```

Ambos deben pasar sin errores.

## DoD — Definition of Done

1. `npm run lint -- --max-warnings 0` pasa sin warnings.
2. `npm run test:coverage` pasa sin errores.
3. La clase `.appVersion` existe en `SettingsPage.module.css` con `font-size: 0.7rem` y `color: var(--c-text-3)`.
4. El párrafo está renderizado en el JSX usando `import.meta.env.VITE_APP_VERSION ?? 'dev'`.
5. Visualmente (dev server): el texto `dev` aparece centrado al pie de Settings, pequeño y discreto.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Lint frontend | `docker compose -f dev/docker-compose.yml exec frontend npm run lint -- --max-warnings 0 2>&1` | `lint.txt` | Exit 0, 0 warnings |
| 2 | Tests frontend | `docker compose -f dev/docker-compose.yml exec frontend npm run test:coverage 2>&1` | `tests.txt` | "passed", 0 failures |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/pages/SettingsPage.module.css` | MODIFY — add `.appVersion` class |
| `frontend/src/pages/SettingsPage.jsx` | MODIFY — add version paragraph before closing `</div>` |

## Execution evidence

**Date**: 2026-05-02
**Modified files**:
- `frontend/src/pages/SettingsPage.module.css` — added `.appVersion` class (centered, 0.7rem, `--c-text-3`)
- `frontend/src/pages/SettingsPage.jsx` — added `<p className={s.appVersion}>{import.meta.env.VITE_APP_VERSION ?? 'dev'}</p>` before closing container div

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Frontend lint (0 warnings) | `docs/tasks/evidence/T001/lint.txt` | PASS — no errors or warnings |
| 2 | Frontend tests (981 tests) | `docs/tasks/evidence/T001/tests.txt` | PASS — 70 files, 981 tests passed |

### Design decisions

- Used `--c-text-3` (`#a1a1aa`) instead of `shared.muted` because `--c-muted` (`#d4d4d8`) is too light for text and `.muted` uses `0.875rem` (too large for this use case).
- The `fake-indexeddb` package was missing from the node_modules Docker volume (stale image). Fixed by running `npm install` inside the container before running tests. This was a pre-existing infra issue unrelated to our changes.
