# Historial Word en el repositorio

Plantilla independiente para proyectos AEM o EDS. Al fusionarse una PR en la rama predeterminada, añade sus datos a `docs/historial-pr.docx` y sube un commit al repositorio. La plantilla de OneDrive no se modifica.

## Instalación

Copia estos archivos a las mismas rutas del repositorio:

```text
.github/workflows/documentador-word-repo.yml
.github/word-repo/update.mjs
.github/word-repo/package.json
.github/word-repo/package-lock.json
```

Haz commit y push a la rama predeterminada. En **Settings → Secrets and variables → Actions → Variables**, crea `WORD_PROJECT_TYPE` con valor `AEM` o `EDS`.

No se necesitan credenciales de OneDrive ni Node.js instalado en tu ordenador. El workflow configura Node.js 20 e instala las dependencias fijadas por `package-lock.json` con `npm ci --ignore-scripts`. Usa el `GITHUB_TOKEN` de Actions con permisos `contents: write` y `pull-requests: read`; la configuración de Actions y las reglas de protección de rama deben permitir ese push. Si la rama exige PR o rechaza al bot, el job fallará: no se eluden sus protecciones. Solicita a un administrador una solución acorde con la política del proyecto.

## Funcionamiento

Cada PR fusionada en la rama predeterminada añade su título, descripción, creador, fecha, URL y archivos modificados. Si el Word no existe, se crea; si ya existe, se añade el contenido al final. La marca `[DOCUMENTADOR-PR propietario/repositorio#número]` identifica la entrada: no la edites ni la elimines si quieres evitar duplicados al reintentar.

Para reintentar una PR fusionada, entra en **Actions → Actualizar historial Word → Run workflow**, selecciona la rama predeterminada e introduce el número de PR. El proceso verifica que esté fusionada en esa rama. Ante un push rechazado, vuelve a leer la rama y reintenta hasta cinco veces; otros fallos también pueden exigir reintento manual. Los commits hechos con `GITHUB_TOKEN` normalmente no desencadenan nuevos workflows `push`.

La plantilla usa `pull_request_target` con permisos de escritura, pero ejecuta el actualizador de la rama predeterminada y trata los datos de la PR como texto. Protege esa rama y no modifiques el workflow para ejecutar código de PR no confiable con credenciales.

## Límites

El documento **no incorpora las explicaciones ni los hallazgos de Gemini** de los otros workflows. Incluye una revisión estática orientativa de las líneas añadidas en los parches disponibles de GitHub: señala patrones que requieren revisión manual, sin copiar el contenido coincidente, y marca los demás controles como no verificables. Informa de la cobertura; no verifica el despliegue ni las CVE y no sustituye una auditoría o herramientas especializadas. Las PR ya registradas no se actualizan retroactivamente.

La API de GitHub puede limitar la lista a 3000 archivos; se advierte en el documento si se alcanza el límite.

El actualizador admite documentos DOCX sin cifrar ni firma digital de hasta 15 MiB con la estructura Word compatible. Conserva las demás partes del archivo, pero no garantiza todos los formatos o elementos avanzados. Prueba con una copia antes de usar un documento existente y revisa que abre correctamente. El historial Git permite recuperar versiones anteriores.

Si el repositorio publica archivos directamente, como ocurre en algunas configuraciones EDS, comprueba que `docs/historial-pr.docx` no sea accesible públicamente y configura las exclusiones de publicación apropiadas. El Word puede contener información interna.

## Pruebas

```text
npm ci --prefix documentador-word-repo/.github/word-repo --ignore-scripts
node --test documentador-word-repo/tests/update.test.mjs
```

Las pruebas simulan GitHub y no verifican el push ni las reglas de protección. Realiza una prueba controlada en GitHub Actions antes de usarlo en producción.
