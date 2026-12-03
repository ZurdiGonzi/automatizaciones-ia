import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { reviewChanges } from "./review.mjs";

function git(args) {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 32 * 1024 * 1024 });
}

function text(value) {
  return String(value ?? "").replace(/[\r\n\t]+/g, " ").replace(/([\\`*_{}\[\]<>#])/g, "\\$1") || "No disponible";
}

function description(value) {
  if (!value || !String(value).trim()) return "Sin descripción proporcionada.";
  return String(value).split(/\r?\n/).map((line) => `> ${line}`).join("\n");
}

function area(file) {
  const parts = file.split("/");
  if (parts[0] === "blocks" && parts.length > 2) return `Bloque: ${parts[1]}`;
  if (parts[0] === "scripts") return "Scripts compartidos";
  if (parts[0] === "styles") return "Estilos compartidos";
  if (parts[0] === "icons" || parts[0] === "fonts") return "Iconos y fuentes";
  if (parts[0] === "test" || parts[0] === "tests") return "Pruebas";
  if (parts[0] === ".github") return "Automatización GitHub";
  if (["head.html", "404.html", ".hlxignore", "fstab.yaml", "helix-query.yaml", "helix-sitemap.yaml", "robots.txt"].includes(file)) return "Configuración y puntos de entrada";
  return "Otros archivos";
}

function changedFiles(base, head = "HEAD") {
  const fields = git(["diff", "--name-status", "-z", "-M", `${base}...${head}`, "--"]).split("\0");
  const files = [];
  for (let i = 0; i < fields.length && fields[i];) {
    const status = fields[i++];
    if (/^[RC]/.test(status)) {
      const previous = fields[i++];
      const path = fields[i++];
      files.push({ status, path, previous });
    } else {
      files.push({ status, path: fields[i++] });
    }
  }
  return files;
}

function history(file, mergeBase, head = "HEAD") {
  const output = git(["log", "--follow", "--no-merges", "-z", "--format=%H%x00%an%x00%aI%x00%s", `${mergeBase}..${head}`, "--", `:(literal)${file}`]);
  const fields = output.split("\0");
  const commits = [];
  for (let i = 0; i + 3 < fields.length; i += 4) {
    if (fields[i]) commits.push({ sha: fields[i], author: fields[i + 1], date: fields[i + 2], subject: fields[i + 3] });
  }
  return commits;
}

function statusLabel(status) {
  const labels = { A: "Añadido", M: "Modificado", D: "Eliminado", R: "Renombrado", C: "Copiado", T: "Tipo cambiado" };
  return labels[status[0]] || `Estado ${status}`;
}

function recommendations(files) {
  const paths = files.map((f) => f.path);
  const checks = [];
  if (paths.some((p) => p.startsWith("blocks/"))) checks.push("Revisar los bloques afectados en una página de prueba con contenido representativo, variantes y diferentes tamaños de pantalla.");
  if (paths.some((p) => p.startsWith("styles/") || p.startsWith("blocks/"))) checks.push("Comprobar estilos, adaptación a móvil y accesibilidad con teclado y lector de pantalla.");
  if (paths.some((p) => p.startsWith("scripts/") || p === "head.html")) checks.push("Revisar carga de scripts, errores de consola y posible impacto en rendimiento.");
  if (paths.some((p) => ["head.html", "404.html", ".hlxignore", "fstab.yaml", "helix-query.yaml", "helix-sitemap.yaml", "robots.txt"].includes(p))) checks.push("Comprobar manualmente la configuración y el comportamiento de publicación afectados.");
  checks.push("Validar los cambios en la vista previa correspondiente y realizar las pruebas específicas del proyecto.");
  checks.push("Confirmar con el equipo de contenido si hay que actualizar documentos, metadatos o configuración externa al repositorio.");
  return checks;
}

export function buildReport(pr, files, histories, summary, generatedAt, review) {
  const groups = new Map();
  for (const file of files) {
    const key = area(file.path);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(file);
  }
  const grouped = [...groups.entries()].map(([name, list]) => {
    const lines = list.map((file) => {
      const rename = file.previous ? ` (antes: ${text(file.previous)})` : "";
      return `- **${statusLabel(file.status)}:** ${text(file.path)}${rename}`;
    });
    return `### ${text(name)}\n${lines.join("\n")}`;
  }).join("\n\n") || "No se detectaron archivos modificados.";

  const perFile = files.map((file) => {
    const entries = histories.get(file.path);
    const details = entries?.length
      ? entries.map((entry) => `- **${text(entry.author)}** — ${text(entry.date)} — \`${entry.sha}\` — ${text(entry.subject)}`).join("\n")
      : "- No se pudo determinar el historial de commits no merge para este archivo.";
    return `### ${text(file.path)}\n- **Cambio:** ${statusLabel(file.status)}${file.previous ? `; ruta anterior: ${text(file.previous)}` : ""}\n- **Área:** ${text(area(file.path))}\n${details}`;
  }).join("\n\n") || "No se detectaron archivos modificados.";

  return `# Documentación de PR para Edge Delivery Services

- **PR:** #${pr.number}
- **Título:** ${text(pr.title)}
- **Creador:** ${text(pr.user?.login)}
- **Rama base:** ${text(pr.base?.ref)}
- **Rama de origen:** ${text(pr.head?.ref)}
- **Commit revisado:** ${text(pr.head?.sha)}
- **Informe generado (UTC):** ${generatedAt}

## Explicación funcional de los cambios

${review.documentation ? text(review.documentation.summary) : `Explicación no disponible: ${text(review.reason)}`}

${review.documentation?.changes?.length ? review.documentation.changes.map((change, i) => `### Cambio ${i + 1}\n\n${text(change.description)}\n\n- **Archivos:** ${change.files.map(text).join(", ") || "No determinados"}\n- **Evidencia:** ${text(change.evidence)}\n- **Incertidumbre:** ${text(change.uncertainty)}`).join("\n\n") : "No hay cambios explicados por IA."}

## Descripción aportada en la PR

${description(pr.body)}

## Resumen de cambios

- **Archivos afectados:** ${files.length}
- **Resumen Git:** ${text(summary.trim() || "Sin cambios de líneas disponibles")}
- **Áreas detectadas:** ${groups.size ? [...groups.keys()].map(text).join(", ") : "Ninguna"}

## Cambios agrupados por área EDS

${grouped}

## Autores y fechas por archivo

Las fechas y nombres son metadatos de autor de Git. No verifican la identidad ni la hora exacta de edición. Se enumeran los commits no merge entre el ancestro común y el commit revisado.

${perFile}

## Verificaciones sugeridas

${recommendations(files).map((check) => `- [ ] ${check}`).join("\n")}

## Alcance y limitaciones

- ${review.coverage ? `La IA recibió ${review.coverage.selected} de ${review.coverage.total} archivos; parches no disponibles: ${review.coverage.missingPatches}; truncados: ${review.coverage.truncatedPatches}.` : "No se ha realizado análisis por IA."}
- ${review.documentation ? text(review.documentation.limitations) : text(review.reason)}
- La explicación de IA es orientativa y requiere revisión humana.
- La clasificación por rutas es orientativa; la estructura y configuración pueden variar entre proyectos EDS.
- No inspecciona contenido, metadatos ni configuración alojados fuera del repositorio, y no confirma despliegues o publicaciones.
- Los cambios presentes solo en commits de merge pueden no tener historial de autor individual en esta lista.

## Referencia

- [Adobe: The Anatomy of a Project](https://www.aem.live/developer/anatomy-of-a-project)
`;
}

export function buildFindingsReport(pr, review, generatedAt) {
  const findings = review.findings;
  const counts = (type) => findings.filter((f) => f.classification === type).length;
  const status = review.skipped ? "IA no realizada" : !review.ok ? "REVISIÓN INCOMPLETA" : counts("error_confirmado") ? "BLOQUEADO POR ERRORES CONFIRMADOS" : "Sin errores confirmados";
  const sections = findings.map((f) => `### ${text(f.title)}\n- **Clasificación:** ${text(f.classification)}\n- **Severidad:** ${text(f.severity)}\n- **Área:** ${text(f.skill)}\n- **Archivo:** ${text(f.file)}\n- **Líneas:** ${text(f.lines)}\n- **Evidencia:** ${text(f.evidence)}\n- **Impacto:** ${text(f.impact)}\n- **Solución:** ${text(f.fix)}\n- **Prueba recomendada:** ${text(f.test)}\n- **Incertidumbre:** ${text(f.uncertainty)}`).join("\n\n");
  const security = review.security
    ? review.security.map((item) => `### ${text(item.category)}\n- **Estado:** ${text(item.status)}\n- **Evidencia o limitación:** ${text(item.evidence)}\n- **Acción:** ${text(item.recommendation)}`).join("\n\n")
    : `Revisión de vulnerabilidades por IA no realizada o incompleta: ${text(review.reason)}.`;
  const coverage = review.coverage
    ? `La IA recibió ${review.coverage.selected} de ${review.coverage.total} archivos; parches no disponibles: ${review.coverage.missingPatches}; truncados: ${review.coverage.truncatedPatches}.`
    : "No se dispone de cobertura de IA.";
  return `# Informe de errores y advertencias EDS\n\n- **PR:** #${pr.number}\n- **Fecha (UTC):** ${generatedAt}\n- **Resultado:** ${status}\n- **Errores confirmados:** ${counts("error_confirmado")}\n- **Advertencias:** ${counts("advertencia")}\n- **Sugerencias:** ${counts("sugerencia")}\n\n## Alcance\n\n${review.ok ? "Revisión de IA limitada al diff disponible; requiere validación humana." : text(review.reason)}\n${coverage}\nNo se verifican automáticamente el despliegue, las configuraciones externas ni las vulnerabilidades conocidas de las dependencias. Esto no sustituye una auditoría.\n\n## Análisis de vulnerabilidades\n\n${security}\n\n## Hallazgos\n\n${sections || (review.ok ? "No se detectaron hallazgos en el contexto analizado." : "No se dispone de hallazgos de IA.")}\n`;
}

export async function generateReport({ eventPath, outputDir, generatedAt = new Date().toISOString(), env = process.env, fetchImpl = fetch }) {
  const event = JSON.parse(readFileSync(eventPath, "utf8"));
  const pr = event.pull_request;
  if (!pr?.base?.sha || !pr?.head?.sha || !Number.isSafeInteger(pr.number) || pr.number < 1) {
    throw new Error("El evento no contiene una PR válida con sus commits base y head.");
  }
  const base = pr.base.sha;
  const head = pr.head.sha;
  const mergeBase = git(["merge-base", base, head]).trim();
  const files = changedFiles(base, head);
  const histories = new Map();
  for (const file of files) {
    try {
      histories.set(file.path, history(file.path, mergeBase, head));
    } catch (err) {
      console.warn(`No se pudo leer el historial de ${JSON.stringify(file.path)}: ${err.message}`);
      histories.set(file.path, []);
    }
  }
  const summary = git(["diff", "--shortstat", mergeBase, head, "--"]);
  const login = String(pr.user?.login || "desconocido").replace(/[^a-zA-Z0-9-]/g, "-").slice(0, 80) || "desconocido";
  const suffix = `${generatedAt.slice(0, 10)}-${login}-pr-${pr.number}.md`;
  const review = await reviewChanges({ pr, files, mergeBase, head, env, fetchImpl });
  mkdirSync(outputDir, { recursive: true });
  const changePath = join(outputDir, `eds-change-documentation-${suffix}`);
  const reportPath = join(outputDir, `eds-review-report-${suffix}`);
  writeFileSync(changePath, buildReport(pr, files, histories, summary, generatedAt, review), "utf8");
  writeFileSync(reportPath, buildFindingsReport(pr, review, generatedAt), "utf8");
  return { changePath, reportPath, review };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (!process.env.GITHUB_EVENT_PATH || !process.env.RUNNER_TEMP) throw new Error("Faltan GITHUB_EVENT_PATH o RUNNER_TEMP.");
    const { changePath, reportPath, review } = await generateReport({ eventPath: process.env.GITHUB_EVENT_PATH, outputDir: join(process.env.RUNNER_TEMP, "eds-pr-report") });
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `change_report_path=${changePath}\nreport_path=${reportPath}\n`, "utf8");
    console.log(`Informes generados: ${changePath}, ${reportPath}`);
    if ((!review.ok && !review.skipped) || review.findings.some((finding) => finding.classification === "error_confirmado")) process.exitCode = 1;
  } catch (err) {
    console.error(`No se pudo generar el informe EDS: ${err.message}`);
    process.exitCode = 1;
  }
}
