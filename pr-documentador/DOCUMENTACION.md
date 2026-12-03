.github/workflows/pr-documentador.yml
.github/pr-documentador/package.json
.github/pr-documentador/run-checks.mjs
.github/pr-documentador/aem-review.mjs
```text

### 3.1. `.github/workflows/pr-documentador.yml`

Define el workflow de GitHub Actions:

- Se ejecuta para eventos de `pull_request`: `opened`, `synchronize`, `reopened` y `ready_for_review`.
- Instala las dependencias del revisor.
- Ejecuta los checks opcionales.
- Ejecuta la revisión AEM y publica el artefacto.

### 3.2. `.github/pr-documentador/run-checks.mjs`

Ejecuta comandos deterministas configurables, como `mvn test`, `npm test` o comandos de lint.

Si uno de los comandos falla, el job falla.

### 3.3. `.github/pr-documentador/aem-review.mjs`

Es el orquestador principal. Realiza las siguientes tareas:

#### Archivos modificados

Obtiene las rutas de los archivos modificados con:

```bash
git diff --name-only -z baseSha...HEAD
```text

#### Detección de AEM

Busca evidencias en:

- `pom.xml`
- `.cloudmanager`
- `dispatcher/`

La detección se realiza con la información disponible y puede devolver `unknown`.

#### Reglas deterministas actuales

| Regla | Clasificación | Severidad | Skill |
|---|---|---|---|
| Detecta patrones de secretos o credenciales en archivos modificados | `error_confirmado` | `critical` | Seguridad |
| Detecta `context='unsafe'` en archivos HTL (`.html` o `.htl`) | `error_confirmado` | `high` | HTL y renderizado |

#### Revisión por IA

- Llama a Gemini de Google mediante el endpoint compatible con OpenAI con un prompt de revisión AEM. El diff seleccionado y el contexto de la PR se envían a Google.
- Solicita un resumen funcional, cambios con evidencias e incertidumbres, y una lista de hallazgos. La respuesta debe ser JSON válido.
- Se omite si no hay `OPENAI_API_KEY`; el informe indica que solo se aplicaron reglas deterministas.

#### Informe y bloqueo

- Genera `aem-change-documentation-AAAA-MM-DD-usuario-pr-N.md` con la explicación de los cambios, sus evidencias, limitaciones y autores.
- Genera `aem-review-report-AAAA-MM-DD-usuario-pr-N.md` con errores, advertencias y sugerencias agrupados por skill. La fecha del nombre es la de generación en UTC y el usuario es el creador de la PR.
- Para cada archivo modificado, incluye autor, fecha de autor y SHA de los commits de la PR que lo modificaron, excluyendo merges. Son metadatos de Git, no una identidad verificada ni la hora exacta de edición.
- Falla si hay errores confirmados o si la revisión por IA falla por un motivo distinto de la ausencia de clave.
- Sin clave, pasa si las reglas deterministas no detectan errores confirmados; esto no equivale a una revisión por IA.

### 3.4. `.github/pr-documentador/package.json`

Define las dependencias Node.js del revisor:

- `@actions/core`
- `@actions/github`
- `openai`

---

## 4. Instalación en un repositorio

### 4.1. Copiar los ficheros

Copia al repositorio de destino:

- `.github/workflows/pr-documentador.yml`
- La carpeta completa `.github/pr-documentador/`

### 4.2. Crear el secret para la IA (opcional)

En GitHub:

1. Ve a **Settings → Secrets and variables → Actions → Secrets**.
2. Crea el secret `OPENAI_API_KEY` con tu clave de Gemini si deseas habilitar la revisión por IA. El nombre se conserva por compatibilidad; sin él se utiliza el modo determinista.

### 4.3. Configurar las variables opcionales

En GitHub:

1. Ve a **Settings → Secrets and variables → Actions → Variables**.
2. Configura las variables que necesites, según la [sección 5](#5-configuración-secrets-y-variables).

### 4.4. Hacer commit y push

Haz commit de los ficheros `.github/...` y súbelos a la rama principal.

### 4.5. Probar el workflow

1. Abre un pull request o actualiza uno existente.
2. Verifica que aparece el check **AEM PR Review (IA + reglas)**.
3. En la ejecución del workflow, descarga el artefacto `aem-review-report`.

---

## 5. Configuración: secrets y variables

### 5.1. Secrets

| Secret | Obligatorio | Descripción |
|---|---|---|
| `OPENAI_API_KEY` | No | Clave de Gemini. Sin ella se ejecuta solo la revisión determinista; una clave de OpenAI no funciona con el endpoint configurado. |

### 5.2. Variables opcionales

| Variable | Valor predeterminado | Descripción |
|---|---|---|
| `OPENAI_MODEL` | `gemini-2.5-flash` | Modelo Gemini disponible para la clave. Si existe un modelo de OpenAI anterior, elimínalo o sustitúyelo. |
| `AEM_REVIEW_MAX_FILES` | `30` | Límite de archivos para la revisión. |
| `AEM_REVIEW_MAX_DIFF_CHARS` | `12000` | Límite de caracteres del diff. |
| `AEM_REVIEW_ALLOW_IA_ON_FORKS` | `false` | Permite habilitar la revisión por IA para forks. |
| `AEM_REVIEW_CHECK_COMMANDS` | Sin valor predeterminado especificado | Comandos deterministas, uno por línea. |

#### Ejemplo: Maven

```text
mvn -B -ntp test
mvn -B -ntp verify
```text

#### Ejemplo: Node.js

```text
npm ci
npm test
npm run lint
```text

> **Nota:** al configurar `AEM_REVIEW_CHECK_COMMANDS`, se ejecuta código del pull request, como es habitual en CI.

---

## 6. Cómo bloquear el merge

El workflow por sí solo **no configura la protección de la rama**. Un administrador debe hacerlo:

1. Ve a **Settings → Branches → Branch protection rules**.
2. Activa **Require status checks to pass before merging**.
3. Selecciona **AEM PR Review (IA + reglas)** como check obligatorio.

A partir de ese momento, si el workflow falla por errores confirmados o por un fallo de la revisión por IA, GitHub bloqueará el merge. Si falta la clave y no hay errores confirmados, el check pasa solo con las reglas deterministas.

---

## 7. Resultados

### 7.1. En el pull request

Aparece un check de GitHub Actions llamado **AEM PR Review (IA + reglas)**:

- ✅ **Verde:** revisión aprobada con IA o únicamente con reglas deterministas. El informe identifica el modo utilizado.
- ❌ **Rojo:** revisión bloqueada.

### 7.2. En la ejecución del workflow

Se publica el artefacto `aem-review-report`, que contiene:

```text
aem-change-documentation-AAAA-MM-DD-usuario-pr-N.md
aem-review-report-AAAA-MM-DD-usuario-pr-N.md
```text

### 7.3. Contenido del informe

Los informes incluyen la explicación funcional de los cambios, basada en el diff disponible, y los hallazgos de la revisión. La IA puede interpretar mal los cambios y su salida requiere revisión humana. Se indican los archivos omitidos y los parches faltantes o truncados. Sin clave o si falla la IA, el documento de cambios indica que la explicación no está disponible.

El informe de hallazgos incluye:

- Pull request y SHA revisado.
- Fecha de la revisión.
- Modalidad AEM detectada —o `unknown`— y sus evidencias.
- Resumen de errores, advertencias y sugerencias.
- Archivos modificados y, para cada uno, autores y fechas de los commits correspondientes.
- Hallazgos agrupados por skill, con:
  - Título, clasificación y severidad.
  - Ubicación: archivo y líneas, si están disponibles.
  - Evidencia.
  - Impacto.
  - Propuesta de solución.
  - Prueba recomendada.
  - Incertidumbre.

---

## 8. Seguridad y forks

- En los pull requests procedentes de forks, GitHub normalmente no expone los secrets.
- Si falta la clave, se omite la IA y se aplica el modo determinista, también en PRs desde forks.
- Si la clave está disponible pero la IA para forks no está habilitada, el job falla como revisión incompleta.
- Si la política del repositorio lo permite, se puede habilitar la IA para forks mediante:

  ```text
  AEM_REVIEW_ALLOW_IA_ON_FORKS=true
  ```text

  Esta variable no proporciona secretos: la clave debe estar disponible en el job por separado.

### Buenas prácticas

- Mantener los permisos del workflow en lectura: `contents: read`.
- No volcar secretos en prompts, logs ni informes.
- No confiar en instrucciones incluidas en el pull request para alterar la revisión.

---

## 9. Limitaciones actuales

- Las reglas AEM profundas todavía no están implementadas como skills modulares.
- Las reglas deterministas actuales son un MVP: detección básica de secretos y de `context='unsafe'`.
- La detección de la modalidad AEM depende de las evidencias disponibles y puede devolver `unknown`.
