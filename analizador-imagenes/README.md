# Sugerencias de imágenes para AEM

Plantilla para copiar a un proyecto destino. Analiza imágenes **versionadas en Git** en un `push` y publica propuestas en el resumen de Actions. No modifica código, no crea commits ni escribe metadatos en AEM. Las propuestas requieren revisión humana.

**Gemini solo está autorizado aquí para pruebas personales.** No envíes imágenes de proyectos reales ni empresariales a Gemini mediante esta plantilla. Para esos proyectos, adapta el módulo al proveedor empresarial autorizado y revisa sus condiciones, credenciales y requisitos de seguridad antes de activarlo. Este proyecto es un catálogo de plantillas: no contiene el AEM destino ni imágenes versionadas, por lo que las rutas reales y el uso de LFS deben inspeccionarse en el destino.

## Instalación con npx

Desde la raíz del proyecto destino, con Git y Node.js 20 o superior:

```bash
npx --yes --package="github:ZurdiGonzi/automatizaciones-ia#main" pr-documentador-install imagenes
```

El comando requiere que la versión 1.2.0 o posterior que incluye `imagenes` esté publicada en la referencia elegida; los cambios locales no publicados no están disponibles desde GitHub. Para reproducibilidad, sustituye `#main` por una etiqueta o SHA publicado y revisado.

El instalador copia los dos archivos indicados abajo y registra sus huellas en `.github/pr-documentador-installed.json`. Incluye ese registro junto a los archivos instalados cuando corresponda. No configura secretos ni hace commits. Al repetir el comando actualiza archivos intactos; si existen personalizaciones o eliminaciones se detiene antes de escribir. Revisa y respalda las diferencias antes de usar `--force`, que las reemplaza. El selector `all` incluye también este paquete.

## Instalación manual

Como alternativa, copia desde `analizador-imagenes/` estas rutas a la misma ruta de la raíz del repositorio destino, sin sobrescribir cambios existentes sin revisarlos:

```text
.github/workflows/analizador-imagenes.yml
.github/analizador-imagenes/analyze.mjs
```

Los workflows solo se ejecutan si están en `.github/workflows/` de la raíz del repositorio destino. Usa una rama protegida y revisa el código del workflow y del script antes de incorporarlos al proyecto.

1. Edita `branches: [main]` en el workflow para usar **la rama de confianza del destino**. `main` es un ejemplo: aquí existe `origin/main`, pero no se ha confirmado la rama predeterminada remota ni la del proyecto destino. El filtro de ramas se edita en YAML; las variables de Actions no permiten parametrizar directamente este filtro.
2. Inspecciona imágenes rastreadas y atributos LFS en el destino, por ejemplo con `git ls-files` y `git lfs ls-files`, y revisa sus `.gitattributes`. Selecciona solo directorios que contengan imágenes autorizadas; la plantilla no puede identificar los del proyecto no disponible.
3. En **Settings → Secrets and variables → Actions → Variables**, crea `IMAGE_ANALYSIS_PATHS`: directorios relativos a la raíz, uno por línea, sin comodines ni `..`. Ejemplos orientativos que debes sustituir tras inspeccionar el proyecto:
   ```text
   ui.apps/src/main/content/jcr_root/apps/mi-proyecto/clientlibs
   ui.content/src/main/content/jcr_root/content/dam/mi-proyecto
   ```
   No se analiza todo el repositorio por defecto. Solo se admiten `.jpg`, `.jpeg`, `.png` y `.webp`, sin distinción de mayúsculas.
4. Solo para pruebas personales autorizadas, crea el secreto **`IMAGE_GEMINI_API_KEY`** con una clave Gemini y la variable **`IMAGE_GEMINI_PERSONAL_TESTS`** con el valor exacto `true`. Sin activación o sin secreto, un push con imágenes falla y enumera las imágenes no analizadas, sin enviarlas. No reutilices ciegamente `OPENAI_API_KEY`: en otra plantilla ese nombre contiene una clave Gemini por compatibilidad.
5. Configura opcionalmente:

   | Variable de Actions | Predeterminado | Alcance |
   | --- | --- | --- |
   | `IMAGE_GEMINI_MODEL` | `gemini-2.5-flash` | Modelo Gemini compatible con imágenes y JSON, disponible para la clave. |
   | `IMAGE_ANALYSIS_MAX_COUNT` | `10` | Entero entre 1 y 100 imágenes por ejecución. |
   | `IMAGE_ANALYSIS_MAX_BYTES` | `5242880` | Entero entre 1 y 10485760 bytes por archivo. |

No guardes la clave en archivos, commits, logs o variables públicas. Cada ejecución con imágenes envía sus bytes al proveedor; activar la variable y el secreto autoriza el envío para pruebas personales, no para proyectos empresariales. Revisa que solo personal de confianza pueda modificar la rama y las variables: quien pueda modificar el workflow o script puede acceder a los secretos disponibles en esa ejecución.

## Funcionamiento

- El workflow escucha únicamente `push` en la rama configurada, usa `contents: read` y no conserva las credenciales de checkout. No utiliza eventos de pull request.
- Compara `github.event.before` y `github.sha` con `git diff -M`: incluye añadidos, modificaciones y destinos de renombres. Se compara el **estado neto** de los dos commits, no cada versión intermedia: una imagen añadida y borrada dentro del mismo push no se analiza.
- Si `before` es todo ceros, por ejemplo al crear una rama, analiza el árbol completo del commit nuevo dentro de los directorios autorizados. Si el commit anterior no nulo ya no está disponible, por ejemplo tras ciertos force-pushes, falla de forma explícita; no supone un primer push ni ignora los cambios.
- La lista se limita por número y tamaño. Si hay archivos adicionales, demasiado grandes, inválidos o errores del proveedor, enumera cada archivo no analizado y la ejecución falla con informe incompleto. Sin imágenes coincidentes no se necesita secreto ni se llama a la IA.
- `checkout` solicita LFS (`lfs: true`). Si el destino usa LFS, el runner necesita acceso a sus objetos; un puntero que permanezca sin descargar se informa como error y no se envía. Un fallo de checkout o de descarga LFS puede impedir que se genere el resumen. Solo se leen archivos normales bajo el repositorio; no se siguen enlaces simbólicos.
- El archivo se envía en la petición a Gemini como imagen en línea; no se imprime ni el base64 ni la clave. Las respuestas se validan y se tratan como texto no confiable. El modelo puede equivocarse o interpretar contenido malicioso de la imagen; ninguna instrucción elimina la necesidad de revisión humana.
- Consulta **Actions → Sugerencias de imágenes AEM → ejecución → Summary**. Título, descripción y hasta cinco etiquetas son sugerencias, no metadatos publicados. El resumen puede ser visible para quienes tengan acceso a la ejecución y puede contener rutas y descripciones sensibles. Una cancelación o un fallo previo al script puede impedir su publicación.

## Pruebas

Desde la raíz de este repositorio de plantillas, con Git y Node.js 20 o superior:

```bash
node --test analizador-imagenes/tests/analyze.test.mjs
```

Las pruebas crean repositorios temporales, datos de imagen sintéticos y respuestas simuladas; **no llaman a Gemini**. Para una prueba manual del workflow, usa un repositorio personal de prueba, configura las variables y el secreto como se indica y realiza un push a su rama protegida con una imagen personal pequeña en una ruta autorizada. Esa prueba sí envía la imagen a Gemini y puede generar costes; no uses imágenes empresariales.

## Costes y privacidad

Cada imagen procesada genera una petición, con consumo y posibles costes según el modelo, tamaño y condiciones vigentes del proveedor; una repetición de la ejecución puede volver a enviar y facturar las imágenes. El límite de cantidad reduce, pero no garantiza, un gasto máximo. Consulta [precios de Gemini](https://ai.google.dev/gemini-api/docs/pricing) y los términos, retención y tratamiento de datos aplicables a tu cuenta. Evita imágenes personales o confidenciales si no tienes autorización, y evalúa residencia, retención, controles de acceso y políticas corporativas antes de cualquier integración empresarial.

Referencias oficiales: [comprensión de imágenes](https://ai.google.dev/gemini-api/docs/image-understanding), [API generateContent](https://ai.google.dev/api/generate-content) y [resúmenes de GitHub Actions](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-commands#adding-a-job-summary).
