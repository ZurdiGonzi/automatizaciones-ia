import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const source = await readFile(new URL("../.github/pr-documentador/aem-review.mjs", import.meta.url), "utf8");
const entrypoint = source.lastIndexOf("\nmain().catch(");
assert.notEqual(entrypoint, -1);

const categories = [
  "XSS", "Inyección en consultas", "CSRF", "SSRF", "XXE", "Carga insegura de archivos",
  "Redirecciones abiertas", "Errores que revelan información", "Filtros de Dispatcher",
  "Rutas y representaciones alternativas de Sling", "Contenido privado en caché compartida",
  "Invalidación de caché no autorizada", "Exposición directa de AEM", "TLS y cabeceras de seguridad",
  "Secretos expuestos", "Dependencias y productos vulnerables", "CORS", "Denegación de servicio",
  "Registro y alertas de seguridad",
];
const security = categories.map((category) => ({ category, status: "no_verificable", evidence: "Falta contexto", recommendation: "Revisar manualmente" }));

async function runReview({ apiKey, model, content = "safe content", isFork = false, history = ["abc123", "Ana", "2026-01-01T10:00:00+01:00", "def456", "Luis", "2026-01-02T11:00:00+01:00", ""].join("\0"), failHistory = false, iaResponse = { documentation: { summary: "Se actualiza el componente.", changes: [{ description: "El componente cambia a color rojo.", files: ["component.html"], evidence: "color: red", uncertainty: "No se conoce la página." }], limitations: "Falta contexto de página." }, findings: [] }, failIa = false, securityResponse = security } = {}) {
  iaResponse = { ...iaResponse, security: securityResponse };
  const files = new Map([["component.html", content]]);
  const failures = [];
  const warnings = [];
  const outputs = {};
  const clientCalls = {};
  const env = { GITHUB_TOKEN: "test-token", OPENAI_API_KEY: apiKey, OPENAI_MODEL: model, ...arguments[1] };
  const context = vm.createContext({ process: { env }, console });
  const mocks = {
    "@actions/core": {
      info() {},
      setOutput(name, value) { outputs[name] = value; },
      warning(message) { warnings.push(message); },
      setFailed(message) { failures.push(message); },
    },
    "@actions/github": {
      context: {
        repo: { owner: "owner", repo: "repo" },
        payload: {
          pull_request: {
            number: 1,
            title: "Test",
            user: { login: "creador-pr" },
            base: { sha: "base", ref: "main", repo: { full_name: "owner/repo" } },
            head: { sha: "head", ref: "feature", repo: { fork: isFork, full_name: isFork ? "fork/repo" : "owner/repo" } },
          },
        },
      },
      getOctokit() {
        return {
          rest: { pulls: { listFiles() {} } },
          async paginate() { return [{ filename: "component.html", status: "modified", additions: 1, deletions: 0, changes: 1, patch: "+safe content" }]; },
        };
      },
    },
    "node:fs": {
      existsSync(path) { return files.has(path); },
      readFileSync(path) { return files.get(path); },
      writeFileSync(path, data) { files.set(path, data); },
    },
    "node:child_process": {
      execFileSync(command, args) {
        assert.equal(command, "git");
        if (args[0] === "diff") return "component.html\0";
        if (args[0] === "merge-base") return "common-base\n";
        if (args[0] === "log") {
          if (failHistory) throw new Error("historial no disponible");
          assert.equal(args[args.length - 1], ":(literal)component.html");
          return history;
        }
        throw new Error(`Comando inesperado: ${args[0]}`);
      },
    },
    openai: { default: class OpenAI {
      constructor(options) {
        clientCalls.options = options;
        this.chat = { completions: { create: async (request) => {
          clientCalls.request = request;
          if (failIa) throw new Error("Error simulado de proveedor");
          return { choices: [{ message: { content: JSON.stringify(iaResponse) } }] };
        } } };
      }
    } },
  };

  const module = new vm.SourceTextModule(`${source.slice(0, entrypoint)}\nexport { main };`, { context });
  await module.link((specifier) => {
    const exports = mocks[specifier];
    assert.ok(exports, `Importación inesperada: ${specifier}`);
    return new vm.SyntheticModule(Object.keys(exports), function () {
      for (const [name, value] of Object.entries(exports)) this.setExport(name, value);
    }, { context });
  });
  await module.evaluate();
  await module.namespace.main();
  return { report: files.get(outputs.report_path), reportPath: outputs.report_path, changeReport: files.get(outputs.change_report_path), changePath: outputs.change_report_path, failures, warnings, clientCalls };
}

test("una clave configura Gemini y el modelo predeterminado", async () => {
  const result = await runReview({ apiKey: "gemini-test-key" });
  assert.equal(result.failures.length, 0);
  assert.equal(result.clientCalls.options.apiKey, "gemini-test-key");
  assert.equal(result.clientCalls.options.baseURL, "https://generativelanguage.googleapis.com/v1beta/openai/");
  assert.equal(result.clientCalls.request.model, "gemini-2.5-flash");
  assert.equal(result.clientCalls.request.response_format.type, "json_object");
  assert.match(result.report, /APROBADO \(sin errores confirmados\)/);
  assert.match(result.report, /Análisis de vulnerabilidades/);
  assert.match(result.report, /Rutas y representaciones alternativas de Sling/);
  assert.match(result.report, /Falta contexto/);
  assert.match(result.clientCalls.request.messages[0].content, /CSRF.*SSRF/);
  assert.match(result.changePath, /^aem-change-documentation-\d{4}-\d{2}-\d{2}-creador-pr-pr-1\.md$/);
  assert.match(result.changeReport, /El componente cambia a color rojo/);
  assert.match(result.changeReport, /color: red/);
  assert.match(result.changeReport, /No se conoce la página/);
  assert.match(result.changeReport, /Archivos enviados a la IA: 1 de 1/);
  assert.doesNotMatch(result.report, /El componente cambia a color rojo/);
});

test("permite configurar otro modelo Gemini", async () => {
  const result = await runReview({ apiKey: "gemini-test-key", model: "modelo-personalizado" });
  assert.equal(result.clientCalls.request.model, "modelo-personalizado");
});

test("una advertencia aparece en el informe de hallazgos, no en el de cambios", async () => {
  const result = await runReview({ apiKey: "test", iaResponse: {
    documentation: { summary: "Resumen funcional", changes: [], limitations: "Sin contexto adicional" },
    findings: [{ title: "Revisar contraste", classification: "advertencia", severity: "medium", skill: "Accesibilidad" }],
  } });
  assert.equal(result.failures.length, 0);
  assert.match(result.report, /Revisar contraste/);
  assert.doesNotMatch(result.changeReport, /Revisar contraste/);
  assert.match(result.changeReport, /Resumen funcional/);
});

test("una revisión de seguridad incompleta conserva hallazgos y falla", async () => {
  const result = await runReview({ apiKey: "test", securityResponse: security.slice(1), iaResponse: {
    documentation: { summary: "Resumen", changes: [], limitations: "Sin contexto" },
    findings: [{ title: "Aviso", classification: "advertencia", severity: "low" }],
  } });
  assert.match(result.failures[0], /revisión de seguridad completa/);
  assert.match(result.report, /Revisión de vulnerabilidades por IA no realizada o incompleta/);
  assert.match(result.report, /Aviso/);
});

test("un fallo de IA genera ambos informes y falla la revisión", async () => {
  const result = await runReview({ apiKey: "test", failIa: true });
  assert.match(result.failures[0], /Revisión incompleta/);
  assert.match(result.report, /REVISIÓN INCOMPLETA/);
  assert.match(result.changeReport, /Explicación no disponible/);
  assert.match(result.changeReport, /component\.html/);
});

test("una explicación inválida conserva los hallazgos e indica revisión incompleta", async () => {
  const result = await runReview({ apiKey: "test", iaResponse: {
    findings: [{ title: "Aviso", classification: "advertencia", severity: "low" }],
  } });
  assert.match(result.failures[0], /explicación de cambios válida/);
  assert.match(result.report, /Aviso/);
  assert.match(result.changeReport, /Explicación no disponible/);
});

test("sin clave genera informe determinista y no falla si no hay hallazgos", async () => {
  const result = await runReview();
  assert.equal(result.failures.length, 0);
  assert.match(result.report, /APROBADO SOLO CON REGLAS DETERMINISTAS/);
  assert.match(result.report, /component\.html/);
  assert.match(result.reportPath, /^aem-review-report-\d{4}-\d{2}-\d{2}-creador-pr-pr-1\.md$/);
  assert.match(result.report, /\*\*Creador de la PR:\*\* creador-pr/);
  assert.match(result.report, /Ana — 2026-01-01T10:00:00\+01:00 — commit `abc123`/);
  assert.match(result.report, /Luis — 2026-01-02T11:00:00\+01:00 — commit `def456`/);
  assert.match(result.report, /Falta OPENAI_API_KEY/);
  assert.match(result.changeReport, /Explicación no disponible: Falta OPENAI/);
  assert.match(result.changeReport, /component\.html/);
  assert.match(result.warnings[0], /omitido la revisión por IA/);
});

test("indica cuando no está disponible el historial de un archivo", async () => {
  const result = await runReview({ failHistory: true });
  assert.equal(result.failures.length, 0);
  assert.match(result.report, /No se pudo determinar el historial para este archivo/);
  assert.ok(result.warnings.some((warning) => warning.includes("No se pudo obtener el historial")));
});

test("una clave con solo espacios también activa el modo determinista", async () => {
  const result = await runReview({ apiKey: "   " });
  assert.equal(result.failures.length, 0);
  assert.match(result.report, /APROBADO SOLO CON REGLAS DETERMINISTAS/);
});

test("sin clave, un error determinista sigue haciendo fallar la revisión", async () => {
  const result = await runReview({ content: '<div data-sly-test="${x @ context=\'unsafe\'}"></div>' });
  assert.match(result.report, /BLOQUEADO POR ERRORES CONFIRMADOS/);
  assert.match(result.report, /Uso de HTL context='unsafe' detectado/);
  assert.match(result.failures[0], /Bloqueado/);
});

test("checks externos fallidos se reflejan en informes incluso sin clave", async () => {
  const result = await runReview({}, { CHECKS_OUTCOME: "failure", CHECK_COMMANDS: "npm test" });
  assert.match(result.report, /BLOQUEADO POR FALLO DE CHECKS DETERMINISTAS/);
  assert.match(result.report, /Checks deterministas externos: FALLARON/);
  assert.ok(result.changeReport);
  assert.ok(result.warnings.some((warning) => warning.includes("Fallaron los checks")));
});

test("una vulnerabilidad confirmada produce ambos informes antes del fallo", async () => {
  const result = await runReview({ content: `<div data-sly-test="\${x @ context='unsafe'}"></div>` });
  assert.match(result.report, /Uso de HTL context='unsafe' detectado/);
  assert.ok(result.reportPath);
  assert.ok(result.changePath);
  assert.ok(result.changeReport);
  assert.match(result.failures[0], /Bloqueado/);
});

test("workflow conserva el fallo de checks y sube informes después de un fallo", async () => {
  const workflow = await readFile(new URL("../.github/workflows/pr-documentador.yml", import.meta.url), "utf8");
  assert.match(workflow, /steps\.checks\.outcome == 'failure'/);
  assert.match(workflow, /CHECKS_OUTCOME: \$\{\{ steps\.checks\.outcome \}\}/);
  assert.match(workflow, /if: \$\{\{ !cancelled\(\) && steps\.aem_review\.outputs\.report_path != '' && steps\.aem_review\.outputs\.change_report_path != '' \}\}/);
  assert.doesNotMatch(workflow, /continue-on-error:\s*true/);
});

test("un fork sin clave utiliza el modo determinista", async () => {
  const result = await runReview({ isFork: true });
  assert.equal(result.failures.length, 0);
  assert.match(result.report, /sin revisión por IA/);
});

test("un fork con clave mantiene el bloqueo si la IA para forks está deshabilitada", async () => {
  const result = await runReview({ apiKey: "test-key", isFork: true });
  assert.match(result.report, /REVISIÓN INCOMPLETA/);
  assert.match(result.failures[0], /IA deshabilitada por seguridad/);
});
