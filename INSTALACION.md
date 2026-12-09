# Guía de instalación de las automatizaciones

Esta guía explica cómo instalar cada plantilla en **otro repositorio**. Las plantillas están en [ZurdiGonzi/automatizaciones-ia](https://github.com/ZurdiGonzi/automatizaciones-ia).

| Automatización | Proyecto | Resultado |
|---|---|---|
| PR Documentador | AEM | Informes de cambios, seguridad y hallazgos de una PR |
| Documentador EDS | Edge Delivery Services | Informes de cambios y hallazgos de una PR |
| Word en repositorio | AEM o EDS | Historial acumulado en `docs/historial-pr.docx` |
| Word en OneDrive | AEM o EDS | Actualiza un Word existente en OneDrive empresarial |
| Analizador de imágenes | AEM | Sugerencias de imágenes versionadas en Git |

GitHub Actions solo reconoce los workflows en `.github/workflows/` de la raíz del **proyecto destino**. Instala únicamente las plantillas que necesites.

## Antes de empezar

- Necesitas acceso para modificar el repositorio destino y configurar GitHub Actions.
- Abre una terminal en la **raíz del proyecto destino**. Revisa y confirma los cambios siguiendo el proceso de tu equipo.
- Para usar el instalador de cualquiera de los paquetes mediante `npx` necesitas Git y Node.js 20 o superior en tu equipo. Los runners de Actions preparan sus propios entornos.
- Protege la rama predeterminada y no guardes claves en archivos o commits. Configura las credenciales en **GitHub → Settings → Secrets and variables → Actions**.
- Las revisiones de seguridad son orientativas y no sustituyen auditorías ni análisis de dependencias especializados.

## Instalación y versiones para todos los paquetes

Los cuatro paquetes existentes requieren la versión **1.1.0 o posterior**; `imagenes` requiere la versión **1.2.0 o posterior**. La referencia de GitHub elegida debe contener la versión correspondiente: los cambios locales no publicados no están disponibles mediante `npx` desde GitHub.

Desde la raíz del proyecto destino, elige el paquete que necesites:

```bash
npx --yes --package="github:ZurdiGonzi/automatizaciones-ia#main" pr-documentador-install aem
npx --yes --package="github:ZurdiGonzi/automatizaciones-ia#main" pr-documentador-install eds
npx --yes --package="github:ZurdiGonzi/automatizaciones-ia#main" pr-documentador-install word-repo
npx --yes --package="github:ZurdiGonzi/automatizaciones-ia#main" pr-documentador-install word-onedrive
npx --yes --package="github:ZurdiGonzi/automatizaciones-ia#main" pr-documentador-install imagenes
```

También puedes instalar los cinco a la vez sustituyendo el selector por `all`. Sin selector se instala `aem`, por compatibilidad. Los flujos Word y el analizador de imágenes requieren además su propia configuración; instalar archivos no configura secretos ni permisos.

El instalador guarda la versión de distribución y las huellas SHA-256 por paquete en `.github/pr-documentador-installed.json`. **Incluye este archivo en el commit del proyecto destino**: permite actualizar cada paquete de forma independiente y compartir el estado con el equipo. La versión es la del `package.json` de la distribución, no una consulta automática de la última versión de GitHub.

Para actualizar, ejecuta el mismo comando usando la referencia publicada que quieras instalar. Si los archivos coinciden, no cambia nada; si existe una versión nueva y los archivos siguen coincidiendo con las huellas registradas, se actualizan. Si hay cambios o eliminaciones locales, el instalador detecta el conflicto antes de escribir y se detiene. Revisa y respalda esos cambios; `--force` reemplaza las personalizaciones o restaura los archivos eliminados. No elimina automáticamente archivos retirados de una versión anterior.

Las instalaciones anteriores sin registro se adoptan sin sobrescribir cuando sus archivos coinciden con la distribución seleccionada. Si difieren, revisa los cambios y usa `--force` únicamente si aceptas reemplazarlos.

Para publicar una nueva versión, incrementa la versión de la distribución en `package.json` y `package-lock.json`, ejecuta las pruebas y publica los cambios. Después crea una etiqueta Git nueva e inmutable, por ejemplo `v1.1.0`; los proyectos pueden usar `#v1.1.0` o un SHA completo en lugar de `#main` para reproducibilidad. El instalador instala la referencia elegida: **no consulta ni selecciona automáticamente la última etiqueta**.

## 1. PR Documentador para AEM

### Instalación automática

Desde la raíz del proyecto AEM:

```bash
npx --yes --package="github:ZurdiGonzi/automatizaciones-ia#main" pr-documentador-install
```

El comando copia el workflow, el revisor, sus scripts, `package.json` y `package-lock.json` en `.github/`. No hace commits ni configura secretos. La referencia `main` puede cambiar; para una instalación reproducible puedes sustituirla por un SHA de commit revisado.

Revisa y sube los archivos:

```bash
git status
git add .github/workflows/pr-documentador.yml .github/pr-documentador .github/pr-documentador-installed.json
git commit -m "ci: instalar PR Documentador"
git push
```

### Configuración

1. Para activar Gemini, crea el secreto `OPENAI_API_KEY` con una **clave de Gemini** en **Settings → Secrets and variables → Actions → Secrets**. Sin clave se aplican las reglas deterministas, pero no hay revisión por IA.
2. Opcionalmente, configura las variables `OPENAI_MODEL`, `AEM_REVIEW_MAX_FILES`, `AEM_REVIEW_MAX_DIFF_CHARS`, `AEM_REVIEW_ALLOW_IA_ON_FORKS` y `AEM_REVIEW_CHECK_COMMANDS`. Consulta sus valores y límites en el [README de PR Documentador](pr-documentador/README.md).
3. Abre o actualiza una PR no borrador. Descarga los informes en **Actions → ejecución → Artifacts → `aem-review-report`**. Una incidencia anterior a la generación, una cancelación o un error de subida pueden impedir que exista el artefacto.
4. Para exigir que pase la revisión antes del merge, configura la protección de rama correspondiente.

### Actualización

Ejecuta el mismo comando usando la referencia deseada. Los archivos intactos registrados se actualizan automáticamente. Si hay personalizaciones o archivos eliminados, el instalador se detiene; compáralos y respáldalos antes de usar `--force`:

```bash
npx --yes --package="github:ZurdiGonzi/automatizaciones-ia#main" pr-documentador-install aem --force
```

`--force` sobrescribe personalizaciones de los archivos de la plantilla. Revisa el diff y haz commit y push.

## Instalación manual de EDS y Word

Como alternativa al instalador con selectores, puedes copiar manualmente los tres paquetes siguientes. Descarga primero las plantillas en una carpeta separada, por ejemplo con PowerShell:

```powershell
git clone https://github.com/ZurdiGonzi/automatizaciones-ia.git "$env:USERPROFILE\automatizaciones-ia-plantillas"
```

Si la carpeta ya existe, utiliza otra ruta o actualiza tu copia de forma segura. Elige una versión o commit confiable; revisa los archivos antes de copiarlos.

Para cada paquete, copia desde la carpeta indicada sus archivos `.github/...` a la **misma ruta** en el proyecto destino. Por ejemplo, `eds-documentador/.github/workflows/eds-documentador.yml` se copia a `.github/workflows/eds-documentador.yml` del proyecto destino. Puedes usar el explorador de archivos o tu editor. Crea los directorios necesarios y **no sobrescribas archivos existentes sin comparar y respaldar sus cambios**.

## 2. Documentador de PR para EDS

Desde `eds-documentador/`, copia al proyecto EDS:

```text
.github/workflows/eds-documentador.yml
.github/eds-documentador/generate-report.mjs
.github/eds-documentador/review.mjs
```

1. Revisa las copias, haz commit y push.
2. Para activar Gemini, crea el secreto `OPENAI_API_KEY` con una clave de Gemini. Las variables opcionales `OPENAI_MODEL`, `EDS_REVIEW_MAX_FILES`, `EDS_REVIEW_MAX_DIFF_CHARS` y `EDS_REVIEW_ALLOW_IA_ON_FORKS` están descritas en el [README de EDS](eds-documentador/README.md).
3. Abre o actualiza una PR y descarga los informes en **Actions → Documentación EDS de PR → ejecución → Artifacts → `eds-pr-report`**.

Sin clave se generan datos de Git, pero no se realiza la explicación ni revisión por IA. El workflow usa Node.js 20 en Actions y no necesita paquetes adicionales. Un fallo previo a la generación, una cancelación o un fallo de subida pueden impedir la publicación del artefacto.

## 3. Historial Word en el repositorio

Desde `documentador-word-repo/`, copia al proyecto AEM o EDS:

```text
.github/workflows/documentador-word-repo.yml
.github/word-repo/update.mjs
.github/word-repo/package.json
.github/word-repo/package-lock.json
```

1. En **Settings → Secrets and variables → Actions → Variables**, crea `WORD_PROJECT_TYPE` con `AEM` o `EDS`.
2. Haz commit y push a la rama predeterminada. El workflow usa `GITHUB_TOKEN` con `contents: write` y `pull-requests: read`; las políticas de Actions y la protección de rama deben permitir el push del bot. No se eluden las protecciones existentes.
3. Fusiona una PR en la rama predeterminada. Se crea o actualiza `docs/historial-pr.docx`. Para reintentar una PR fusionada, usa **Actions → Actualizar historial Word → Run workflow** en la rama predeterminada e indica el número de PR.

No necesita credenciales de OneDrive. Antes de usar un DOCX existente prueba con una copia; debe ser compatible, no cifrado ni firmado, y de hasta 15 MiB. El documento puede contener información interna: evita publicarlo accidentalmente, especialmente en sitios EDS. El Word no incorpora los hallazgos de Gemini; su revisión de seguridad es estática y orientativa.

Más información: [README de Word en el repositorio](documentador-word-repo/README.md).

## 4. Historial Word en OneDrive

Desde `documentador-word-onedrive/`, copia al proyecto AEM o EDS:

```text
.github/workflows/documentador-word-onedrive.yml
.github/word-onedrive/update.py
```

1. Crea previamente en OneDrive empresarial un documento `.docx` compatible, no cifrado ni firmado, de hasta 15 MiB, y conserva una copia de seguridad.
2. Un administrador debe registrar una aplicación en Microsoft Entra ID, configurar permisos de aplicación de Microsoft Graph y consentimiento, y verificar su acceso al archivo. Los permisos pueden ser amplios: evalúa su alcance antes de concederlos. Consulta los pasos y la documentación de Graph enlazada en el [README de OneDrive](documentador-word-onedrive/README.md).
3. En **Settings → Secrets and variables → Actions → Variables**, configura:

   | Variable | Contenido |
   |---|---|
   | `WORD_PROJECT_TYPE` | `AEM` o `EDS` |
   | `ONEDRIVE_DRIVE_ID` | Identificador Graph de la unidad |
   | `ONEDRIVE_ITEM_ID` | Identificador Graph del Word existente |
   | `MS_TENANT_ID` | Identificador del tenant |
   | `MS_CLIENT_ID` | Identificador de la aplicación |

4. En **Actions → Secrets**, crea `MS_CLIENT_SECRET` con el secreto de la aplicación. No lo incluyas en el código ni en el historial Git.
5. Haz commit y push de los archivos a la rama predeterminada. El workflow también debe existir en la rama base que recibe la PR. Fusiona una PR y comprueba el resultado en **Actions → Documentar PR fusionada en Word** y en el documento.

Para reintentar, utiliza **Run workflow** en la rama predeterminada e indica el número de una PR fusionada. No hay garantía completa de exclusión mutua: coordina ejecuciones y ediciones, y mantén historial de versiones y copias de seguridad. El flujo usa `pull_request_target`: protege la rama predeterminada y no lo modifiques para ejecutar código no confiable con secretos.

## 5. Sugerencias para imágenes

Desde la raíz del proyecto destino, una vez publicada la versión 1.2.0 o posterior en la referencia seleccionada:

```bash
npx --yes --package="github:ZurdiGonzi/automatizaciones-ia#main" pr-documentador-install imagenes
```

El instalador copia el workflow y el analizador, y añade sus huellas al registro compartido `.github/pr-documentador-installed.json`. Revisa los cambios antes de incorporarlos. Configura la rama protegida, las rutas reales, los límites y el secreto siguiendo el [README del analizador](analizador-imagenes/README.md).

**Gemini está autorizado únicamente para pruebas personales**, no para imágenes empresariales. En proyectos reales adapta la integración al proveedor autorizado por la empresa. Antes de activar el análisis con Gemini, coteja el cuerpo JSON de la petición con la documentación oficial: las pruebas locales simulan el proveedor y no han validado una llamada real.

## Actualizar las plantillas copiadas manualmente

Descarga o revisa la nueva versión del repositorio central. Compara cada archivo de la lista del paquete con el existente en el proyecto destino; conserva o integra las personalizaciones antes de copiar. Después revisa el diff, haz commit y push, y ejecuta una prueba controlada. Como alternativa, usa el instalador con el selector del paquete; las instalaciones manuales anteriores solo se adoptan automáticamente si sus archivos coinciden.
