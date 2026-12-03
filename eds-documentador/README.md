# Documentador de PR para Edge Delivery Services

Plantilla de GitHub Actions que genera dos informes Markdown de cada PR de Adobe Edge Delivery Services (EDS):

- `eds-change-documentation-AAAA-MM-DD-usuario-pr-N.md`: explicación funcional generada por Gemini, evidencias e incertidumbres; incluye archivos modificados, historial de autores y verificaciones sugeridas.
- `eds-review-report-AAAA-MM-DD-usuario-pr-N.md`: errores confirmados, advertencias y sugerencias de la revisión de IA, y análisis de vulnerabilidades por categoría.

Ambos archivos se descargan desde **Actions → Documentación EDS de PR → ejecución → Artifacts → eds-pr-report**. No se añaden al repositorio.

## Instalación o actualización

Copia estos archivos a las mismas rutas del repositorio EDS y haz commit y push:

```text
.github/workflows/eds-documentador.yml
.github/eds-documentador/generate-report.mjs
.github/eds-documentador/review.mjs
```

La plantilla requiere Node.js 20 y Git, sin instalar paquetes adicionales. El workflow se activa al abrir, actualizar, reabrir o marcar lista una PR; también se ejecuta al abrir o actualizar borradores.

## Configuración de Gemini

En **Settings → Secrets and variables → Actions → Secrets**, crea el secreto `OPENAI_API_KEY` con tu clave de Gemini. El nombre se conserva por compatibilidad con la plantilla AEM; no introduzcas una clave de OpenAI. No subas la clave al repositorio ni la compartas en conversaciones.

Variables opcionales en **Actions → Variables**:

| Variable | Predeterminado | Función |
|---|---|---|
| `OPENAI_MODEL` | `gemini-2.5-flash` | Modelo Gemini disponible para tu clave. |
| `EDS_REVIEW_MAX_FILES` | `30` | Archivos enviados a la IA; máximo 100. |
| `EDS_REVIEW_MAX_DIFF_CHARS` | `12000` | Caracteres de diff por archivo; máximo 50000. |
| `EDS_REVIEW_ALLOW_IA_ON_FORKS` | `false` | Permite IA para forks si el secreto está disponible; no proporciona el secreto por sí misma. |

Si ya existe `OPENAI_MODEL` con un modelo de OpenAI, elimínala o cambia su valor a uno de Gemini.

## Resultados y límites

Sin clave, se generan ambos documentos con los datos de Git, pero **no se realiza la explicación ni la revisión por IA**. Si Gemini falla, devuelve una respuesta inválida o la revisión de un fork se deshabilita teniendo clave, se generan los informes como revisión incompleta y el job falla. También falla si la IA devuelve un error confirmado; las advertencias por sí solas no lo hacen. No hay reglas deterministas de detección de errores en EDS.

Los informes se suben después de su generación aunque el job falle por la revisión. Un fallo anterior, una cancelación o un error de subida puede impedir su publicación. Un job independiente de tests puede fallar sin impedir por sí solo esta ejecución. La protección de rama determina si un fallo bloquea el merge.

La IA revisa 19 categorías, entre ellas XSS, inyecciones, CSRF, SSRF, XXE, archivos, redirecciones, Dispatcher y caché cuando apliquen, TLS, secretos, dependencias, CORS, DoS y observabilidad. Para cada una indica evidencia, acción y estado (`hallazgo`, `sin_evidencia`, `no_verificable` o `no_aplica`); una matriz incompleta hace fallar la revisión.

La explicación y la revisión de seguridad son interpretaciones de IA basadas en el diff disponible y requieren validación humana. Los informes indican la cobertura y no verifican contenido o configuración externos, despliegues o vistas previas, ni contrastan dependencias automáticamente con bases de CVE. No sustituyen una auditoría ni herramientas especializadas. Los nombres y fechas de autor son metadatos de Git, no una identidad verificada. Se excluyen commits de merge del historial por archivo.

## Seguridad

Al activar IA, los fragmentos seleccionados del diff se envían a Google Gemini. Comprueba las políticas y costes de tu proyecto antes de habilitarla. GitHub normalmente no proporciona secretos a PR desde forks; aunque se permita la revisión de forks, el secreto debe estar disponible por separado.

El evento `pull_request` ejecuta el generador de la rama de la PR y, si GitHub entrega el secreto, ese código puede acceder a la clave. No expongas secretos a colaboradores no confiables; protege ramas y credenciales según las políticas de GitHub de tu organización. Limitar el endpoint en el generador no protege frente a cambios maliciosos del propio generador.

## Pruebas locales

Desde la carpeta que contiene esta plantilla:

```text
node --test eds-documentador/tests/documentador.test.mjs eds-documentador/tests/review.test.mjs
```

Las pruebas de Gemini usan respuestas simuladas; es necesario verificar la integración real en GitHub Actions.

## Referencia

[Adobe: The Anatomy of a Project](https://www.aem.live/developer/anatomy-of-a-project).
