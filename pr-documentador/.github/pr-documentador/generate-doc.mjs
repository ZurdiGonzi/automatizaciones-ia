import * as core from "@actions/core";
import * as github from "@actions/github";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname } from "node:path";
import OpenAI from "openai";

function clampInt(value, fallback) {
  const n = Number.parseInt(String(value ?? ""), 10);
  return Number.isFinite(n) ? n : fallback;
}

function trunc(s, max) {
  if (!s) return "";
  if (s.length <= max) return s;
  return s.slice(0, max) + "\n\n[...TRUNCADO...]\n";
}

function safeJsonParse(s, fallback) {
  try {
    return JSON.parse(s);
  } catch {
    return fallback;
  }
}

async function main() {
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error("Falta GITHUB_TOKEN");

  const pr = github.context.payload.pull_request;
  if (!pr) throw new Error("Este workflow debe ejecutarse en eventos pull_request.");

  const owner = github.context.repo.owner;
  const repo = github.context.repo.repo;
  const prNumber = pr.number;

  const maxFiles = clampInt(process.env.MAX_FILES, 30);
  const maxDiffChars = clampInt(process.env.MAX_DIFF_CHARS, 12000);
  const model = (process.env.OPENAI_MODEL || "gpt-4o-mini").trim();

  const octokit = github.getOctokit(token);

  // 1) Obtener lista de ficheros del PR (paginado)
  const files = await octokit.paginate(octokit.rest.pulls.listFiles, {
    owner,
    repo,
    pull_number: prNumber,
    per_page: 100,
  });

  // Limitar para evitar prompts gigantes
  const selected = files.slice(0, maxFiles);

  // 2) Intentar agrupar por autor basándonos en commits del PR
  const commits = await octokit.paginate(octokit.rest.pulls.listCommits, {
    owner,
    repo,
    pull_number: prNumber,
    per_page: 100,
  });

  const commitsByAuthor = new Map();
  for (const c of commits) {
    const login = c.author?.login || c.commit?.author?.name || "unknown";
    if (!commitsByAuthor.has(login)) commitsByAuthor.set(login, []);
    commitsByAuthor.get(login).push({
      sha: c.sha,
      message: c.commit?.message || "",
    });
  }

  // 3) Cargar ejecución anterior (si existe) para hacerlo idempotente
  const lastRunPath = ".github/pr-documentador/.last-run.json";
  const lastRun = existsSync(lastRunPath)
    ? safeJsonParse(readFileSync(lastRunPath, "utf8"), {})
    : {};

  const fingerprint = {
    prNumber,
    headSha: pr.head.sha,
    maxFiles,
    maxDiffChars,
    model,
  };

  // Si ya corrimos para este headSha con mismos límites/modelo, no regenerar.
  if (
    lastRun?.fingerprint?.prNumber === fingerprint.prNumber &&
    lastRun?.fingerprint?.headSha === fingerprint.headSha &&
    lastRun?.fingerprint?.maxFiles === fingerprint.maxFiles &&
    lastRun?.fingerprint?.maxDiffChars === fingerprint.maxDiffChars &&
    lastRun?.fingerprint?.model === fingerprint.model
  ) {
    core.info("Documentación ya generada para este head SHA. Saltando.");
    return;
  }

  // 4) Construir un “brief” del PR
  const fileSummaries = selected.map((f) => {
    const patch = trunc(f.patch || "", maxDiffChars);
    return [
      `### ${f.filename}`,
      `- status: ${f.status}`,
      `- additions: ${f.additions}, deletions: ${f.deletions}, changes: ${f.changes}`,
      "",
      "```diff",
      patch || "(sin patch: archivo binario o diff demasiado grande)",
      "```",
    ].join("\n");
  });

  const commitSummaries = [...commitsByAuthor.entries()]
    .map(([author, list]) => {
      const lines = list.slice(0, 50).map((c) => `- ${c.sha.slice(0, 7)} ${c.message.split("\n")[0]}`);
      return `### ${author}\n${lines.join("\n")}`;
    })
    .join("\n\n");

  // 5) Llamada a LLM (si hay OPENAI_API_KEY). Si no, fallback determinista.
  let generated;
  const apiKey = process.env.OPENAI_API_KEY;

  if (apiKey) {
    const client = new OpenAI({ apiKey });

    const system = `Eres un asistente de documentación técnica. 
Tu tarea es generar un documento Markdown para un Pull Request de GitHub.

Reglas:
- Escribe en español.
- Sé específico y accionable.
- Incluye secciones: Resumen, Cambios por área, Cambios por autor, Riesgos, Checklist de verificación.
- Si faltan datos, no inventes: indica "No determinado".
- No incluyas secretos ni tokens.
- Mantén el documento en un tamaño razonable.`;

    const user = `Repositorio: ${owner}/${repo}
PR #${prNumber}: ${pr.title}
Autor PR: ${pr.user?.login}
Base: ${pr.base.ref}  Head: ${pr.head.ref}
Head SHA: ${pr.head.sha}

## Commits por autor
${commitSummaries || "(sin datos de commits)"}

## Diffs (limitados)
${fileSummaries.join("\n\n")}

Genera el contenido completo del archivo docs/pr-${prNumber}.md.`;

    const resp = await client.chat.completions.create({
      model,
      temperature: 0.2,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    });

    generated = resp.choices?.[0]?.message?.content?.trim();
    if (!generated) throw new Error("La respuesta del modelo llegó vacía.");
  } else {
    generated = `# PR #${prNumber}: ${pr.title}

## Resumen
No se configuró OPENAI_API_KEY, así que este documento es un resumen determinista.

## Commits por autor
${commitSummaries || "No determinado"}

## Archivos modificados (primeros ${selected.length})
${selected.map((f) => `- \`${f.filename}\` (+${f.additions}/-${f.deletions})`).join("\n")}

## Checklist de verificación
- [ ] Revisar cambios principales
- [ ] Ejecutar tests y lint
- [ ] Validar impacto en producción
`;
  }

  // 6) Escribir docs/pr-<id>.md
  const outPath = `docs/pr-${prNumber}.md`;
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, generated + "\n", "utf8");
  core.info(`Escrito: ${outPath}`);

  // 7) Guardar last-run para evitar loops
  mkdirSync(dirname(lastRunPath), { recursive: true });
  writeFileSync(lastRunPath, JSON.stringify({ fingerprint, generatedAt: new Date().toISOString() }, null, 2) + "\n");

  core.setOutput("doc_path", outPath);
}

main().catch((err) => {
  core.setFailed(err?.stack || err?.message || String(err));
});
