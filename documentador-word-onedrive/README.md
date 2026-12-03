# Documentador de PR fusionadas en Word y OneDrive

Plantilla independiente para proyectos AEM o Edge Delivery Services (EDS). Cuando se fusiona una PR, descarga un documento `.docx` existente de OneDrive empresarial, añade información al final y lo sube. No modifica los otros workflows.

## Instalación en cada proyecto

Copia estas rutas a la raíz del repositorio destino:

```text
.github/workflows/documentador-word-onedrive.yml
.github/word-onedrive/update.py
```

Haz commit de ambos archivos en la rama predeterminada. El workflow también debe existir en la rama base que recibe la PR para que GitHub lo active. Si se cambia el actualizador en una PR, el job utilizará el código de la rama predeterminada, que se debe proteger y revisar.

Cada proyecto configura su propio archivo Word. La plantilla no guarda el documento en Git ni requiere instalar paquetes Python.

## Preparar Microsoft 365

1. Crea previamente el `.docx` en OneDrive empresarial y conserva una copia de seguridad. El archivo debe ser un documento Word normal, no cifrado ni firmado digitalmente, de hasta 15 MiB.
2. Un administrador registra una aplicación en Microsoft Entra ID, crea un secreto de cliente y configura permisos de aplicación de Microsoft Graph. La [documentación de creación de sesiones de carga](https://learn.microsoft.com/en-us/graph/api/driveitem-createuploadsession?view=graph-rest-1.0) indica `Sites.ReadWrite.All` como permiso de aplicación. Es un permiso **amplio**, que requiere consentimiento de administrador y puede dar acceso a muchos sitios: el administrador debe evaluar el alcance y las políticas de la organización antes de concederlo.
3. Obtén el identificador del tenant, el identificador de la aplicación y los identificadores Graph de la unidad (`driveId`) y del archivo (`itemId`). Un administrador puede obtenerlos mediante Microsoft Graph o Graph Explorer con permisos adecuados: consulta la unidad del usuario con `GET /users/{user-id}/drive` y el archivo con `GET /users/{user-id}/drive/root:/ruta/al/archivo.docx`. El campo `id` del primer resultado es el `driveId`; el del segundo es el `itemId`. Utiliza una cuenta autorizada y verifica que el archivo pertenece al proyecto correcto. No pegues tokens ni secretos en incidencias o chats.
4. Comprueba que la aplicación tiene acceso al archivo y que la configuración de protección de datos permite que una aplicación lo reemplace. Los archivos protegidos mediante determinadas etiquetas de confidencialidad pueden no permitir esta operación con permisos de aplicación.

## Configurar GitHub Actions

En **Settings → Secrets and variables → Actions**, configura estas variables:

| Variable | Valor |
|---|---|
| `WORD_PROJECT_TYPE` | `AEM` o `EDS` |
| `ONEDRIVE_DRIVE_ID` | Identificador Graph de la unidad |
| `ONEDRIVE_ITEM_ID` | Identificador Graph del archivo Word existente |
| `MS_TENANT_ID` | Identificador del tenant de Microsoft Entra |
| `MS_CLIENT_ID` | Identificador de la aplicación |

Añade el secreto `MS_CLIENT_SECRET` con el secreto de la aplicación. Configura cada repositorio por separado. El `GITHUB_TOKEN` lo proporciona GitHub; el workflow solo solicita permisos de lectura sobre contenido y PR.

Protege el secreto y la rama predeterminada. `pull_request_target` tiene acceso a secretos: este workflow descarga únicamente el actualizador de la rama predeterminada y no ejecuta código de la PR. No lo modifiques para ejecutar código o dependencias no confiables. El contenido de la PR se trata como texto y se incorpora al Word; controla quién puede consultarlo.

## Funcionamiento y recuperación

- Se ejecuta al cerrar una PR **fusionada**. Una PR cerrada sin fusionar no se documenta.
- La entrada contiene repositorio, número de PR, creador, fecha de fusión, título, descripción y lista de archivos clasificados orientativamente para AEM o EDS. No verifica que el código funcione; no incluye un análisis de IA ni autores por archivo.
- Incluye una revisión estática orientativa de líneas añadidas en los parches disponibles de GitHub. Señala patrones para revisión manual sin copiar el contenido coincidente, marca los demás controles como no verificables y muestra la cobertura. No verifica el despliegue ni las CVE y no sustituye una auditoría o herramientas especializadas.
- GitHub limita la lista de archivos de la API a 3000. Si alcanza ese límite, el informe avisa de que podría estar incompleta.
- Cada entrada contiene una marca de repositorio y número de PR. No la borres ni la edites: se usa para evitar duplicados al repetir una ejecución. Una PR ya registrada no se actualiza si posteriormente cambia su descripción.
- Para reintentar un fallo, abre **Actions → Documentar PR fusionada en Word → Run workflow**, selecciona la rama predeterminada e introduce el número de la PR. El proceso vuelve a comprobar que esté fusionada.
- Si el archivo no existe, faltan permisos o se rechaza la carga, el job falla. Si se interrumpe la comunicación al finalizar una carga, comprueba el documento o reintenta: la marca permite reconocer una entrada ya guardada.

## Concurrencia y límites importantes

**No hay una garantía de exclusión mutua completa.** Graph comprueba el `eTag` mediante `If-Match` al crear la sesión de carga, pero un usuario u otra ejecución pueden modificar el Word después de esa comprobación y antes de terminar la subida. Eso puede sobrescribir cambios o perder una entrada. No edites el documento ni ejecutes varias actualizaciones al mismo tiempo; coordina las fusiones y reintentos. Las ejecuciones de distintos repositorios no están coordinadas. Antes de usarlo en producción, valida este riesgo y configura el historial de versiones y copias de seguridad de OneDrive para poder recuperar el contenido.

El proceso modifica el XML principal del DOCX y conserva los demás componentes del archivo. Admite la estructura Word habitual con prefijo `w`, pero no garantiza compatibilidad con todos los documentos, formatos avanzados, protecciones o firmas. Prueba primero con una copia y comprueba que abre correctamente en Word. Los documentos cifrados, firmados, incompatibles o demasiado grandes se rechazan.

El flujo es independiente de los tests y de los workflows de AEM y EDS. Un fallo de este workflow no revierte la fusión, pero puede impedir la actualización del Word; revisa el resultado de Actions y reintenta cuando corresponda.

## Pruebas locales

Desde la carpeta que contiene esta plantilla:

```text
python -B -m unittest discover -s documentador-word-onedrive/tests -v
```

Las pruebas simulan GitHub y Microsoft Graph; no acreditan la configuración ni el comportamiento real de OneDrive. Antes de producción, realiza una prueba controlada en un repositorio y documento de prueba de tu tenant.
