# PR Documentador (GitHub Actions)
Plantilla reutilizable para generar un informe de revisión por Pull Request:

- genera dos informes Markdown: `aem-change-documentation-AAAA-MM-DD-usuario-pr-N.md` explica los cambios y `aem-review-report-AAAA-MM-DD-usuario-pr-N.md` contiene errores, advertencias y sugerencias
- los publica en el artefacto `aem-review-report` del job de CI; no se incorporan al repositorio. La fecha es de generación en UTC y el usuario es el creador de la PR
- enfoque **mixto**:
  1) ejecuta checks deterministas (lint/tests) configurables
  2) usa Gemini de Google cuando hay clave para revisar cambios AEM con contexto y clasificar hallazgos
  3) falla el job si hay al menos 1 `error_confirmado` o si la revisión IA falla por un motivo distinto de la ausencia de clave

## Estructura
Copia esta carpeta en la raíz del repo destino:

```
.github/workflows/pr-documentador.yml
.github/pr-documentador/package.json
.github/pr-documentador/package-lock.json
.github/pr-documentador/run-checks.mjs
.github/pr-documentador/aem-review.mjs
```

## Instalación automática desde GitHub

Una vez publicados **en la raíz del repositorio central** `package.json` y la carpeta `pr-documentador/`, desde la raíz del proyecto destino, con Node.js 20 o posterior y Git instalados, ejecuta:

```bash
npx --yes --package="github:ORGANIZACION/automatizaciones-ia#v1.0.0" pr-documentador-install
```

Sustituye `ORGANIZACION/automatizaciones-ia` y `v1.0.0` por el repositorio y una etiqueta o commit publicados. La URL es un ejemplo: hasta publicarlo no estará disponible. Para un repositorio privado necesitas acceso Git configurado. Revisa el código y usa una versión confiable antes de ejecutar paquetes remotos.

El comando instala el workflow, scripts, manifiesto y lockfile en `.github/`, sin instalar dependencias en el proyecto. Actions ejecuta `npm ci` con el lockfile. Revisa los cambios y haz commit y push. Para activar Gemini, configura aparte el secreto `OPENAI_API_KEY` en GitHub Actions; sin él solo se aplican las reglas deterministas. El instalador no crea secretos ni modifica la protección de ramas.

Desde la versión 1.1.0, el instalador también permite seleccionar `eds`, `word-repo`, `word-onedrive` o `all`; sin selector instala `aem`. La selección requiere que esta versión esté publicada en GitHub. Consulta [la guía de instalación](../INSTALACION.md) para configurar cada paquete.

El instalador registra la versión y las huellas en `.github/pr-documentador-installed.json`; incluye este archivo en el commit. Para actualizar, ejecuta el mismo comando con la nueva referencia. Los archivos intactos se actualizan automáticamente; si hay cambios o eliminaciones locales, se detiene. Compara y respalda tus cambios antes de reemplazarlos explícitamente:

```bash
npx --yes --package="github:ORGANIZACION/automatizaciones-ia#v1.0.0" pr-documentador-install --force
```

`--force` sobrescribe los archivos de la automatización, incluidas personalizaciones. Para probarlo desde esta copia local, ejecuta `node RUTA_ABSOLUTA/pr-documentador/install.mjs` estando en el directorio raíz del proyecto destino. El instalador modifica los archivos indicados en el proyecto actual, pero no hace commits ni configura secretos.

## Cómo instalar en otro repo
1. Copia `.github/workflows/pr-documentador.yml`
2. Copia la carpeta `.github/pr-documentador/`
3. (Opcional, para activar la IA) En el repo, crea el secret:
   - `OPENAI_API_KEY`: guarda aquí la clave de Gemini (Settings → Secrets and variables → Actions → Secrets). El nombre se conserva por compatibilidad; no uses una clave de OpenAI.

4. (Opcional) Crea variables (Settings → Secrets and variables → Actions → Variables):
   - `OPENAI_MODEL` (opcional; default: `gemini-2.5-flash`). Si ya existe con un modelo de OpenAI, elimínala o cámbiala por un modelo Gemini disponible para tu clave.
   - `AEM_REVIEW_MAX_FILES` (default: 30)
   - `AEM_REVIEW_MAX_DIFF_CHARS` (default: 12000)
   - `AEM_REVIEW_ALLOW_IA_ON_FORKS` (default: false)
   - `AEM_REVIEW_CHECK_COMMANDS` (multilínea) por ejemplo:
     ```
     mvn -B -ntp test
     mvn -B -ntp verify
     ```
     o en repos Node:
     ```
     npm ci
     npm test
     npm run lint
     ```

## Permisos
El workflow usa:
- `contents: read` (no escribe en el repo)
- `pull-requests: read` para leer ficheros/diffs/commits del PR
- `actions/upload-artifact` no requiere permisos extra

> Para bloquear el merge, configura una **regla de protección de rama** para exigir que el check `AEM PR Review (IA + reglas)` pase antes de permitir merge.

## Notas importantes / seguridad
- El diff seleccionado y el contexto de la PR se envían a Google Gemini cuando se activa la IA. Comprueba que las políticas de tu proyecto permiten compartirlos.
- La integración usa el endpoint compatible con OpenAI de Gemini; los nombres `OPENAI_API_KEY` y `OPENAI_MODEL` se mantienen por compatibilidad, pero deben contener una clave y un modelo de Gemini.
- Este enfoque usa `pull_request` (no `pull_request_target`) y hace checkout del **head SHA** del PR.
- Si defines `AEM_REVIEW_CHECK_COMMANDS` estarás ejecutando comandos sobre el código del PR (comportamiento típico de CI). No expongas secretos a PRs de forks si no lo deseas.
- **Sin clave:** se genera el informe con la lista de archivos cambiados y los hallazgos de las reglas deterministas; el job pasa si no hay errores confirmados. El informe indica que no se ha revisado con IA. No se genera un resumen narrativo de los cambios.
- **IA y forks:** GitHub normalmente no expone secretos a PRs desde forks, por lo que se utilizará el modo sin IA. Si la clave está disponible pero la IA para forks no está habilitada, el job falla como revisión incompleta. `AEM_REVIEW_ALLOW_IA_ON_FORKS=true` no proporciona secretos por sí mismo.
- Si se intenta usar la IA y falla (error del proveedor o respuesta inválida), el job falla.
- Un check verde sin IA solo certifica el resultado de las reglas disponibles, no una revisión completa de los cambios.

## Qué contienen los informes
- **Documentación de cambios:** resumen funcional generado por Gemini, cambios explicados con archivos, evidencia e incertidumbre, cobertura del diff y autores y fechas por archivo. Si no hay clave o falla la IA, se indica que la explicación no está disponible.
- **Informe de hallazgos:** errores, advertencias y sugerencias, evidencias de modalidad AEM y comprobaciones no realizadas. Las reglas deterministas detectan patrones básicos de credenciales y uso de `context='unsafe'` en HTL.
- **Seguridad:** la IA revisa 19 categorías, incluyendo XSS, inyecciones, CSRF, SSRF, XXE, cargas, redirecciones, Dispatcher, caché, red, TLS, secretos, dependencias, CORS, DoS y observabilidad. Cada categoría indica evidencia, acción y estado (`hallazgo`, `sin_evidencia`, `no_verificable` o `no_aplica`). Una matriz incompleta hace fallar la revisión. Sin IA se indican las limitaciones de las reglas deterministas.
- La revisión es orientativa y limitada a los parches disponibles; no verifica el despliegue ni contrasta automáticamente dependencias con bases de CVE. Requiere revisión humana y herramientas especializadas.

La explicación es una interpretación de IA, no una garantía: revisa sus conclusiones y ten en cuenta los archivos omitidos o parches truncados. Los autores y fechas proceden de Git y no verifican la identidad real ni la hora exacta de edición.

Si fallan los checks de lint o tests, el job sigue fallando, pero se intenta ejecutar la revisión y subir los informes. El informe indica el fallo y remite al log del paso de checks para conocer el detalle. Si la revisión detecta un error confirmado o falla la IA, también se intentan subir los informes ya generados. Descárgalos en **Actions → ejecución → Artifacts → aem-review-report**.

La publicación no está garantizada: un fallo de checkout, preparación, instalación, generación o subida, o una cancelación, puede impedir que existan los informes o el artefacto. En esos casos revisa los logs de Actions. La subida real debe validarse en GitHub Actions.
