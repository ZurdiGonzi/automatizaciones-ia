import { test } from "node:test";
import assert from "node:assert/strict";
import { reviewChanges, SECURITY_CATEGORIES } from "../.github/eds-documentador/review.mjs";
import { buildReport, buildFindingsReport } from "../.github/eds-documentador/generate-report.mjs";

const pr = { number: 1, title: "PR", user: { login: "ana" }, base: { ref: "main", repo: { full_name: "org/repo" } }, head: { ref: "rama", sha: "abc", repo: { full_name: "org/repo" } } };
const payload = {
  documentation: { summary: "El bloque cambia a rojo.", changes: [{ description: "El bloque muestra texto rojo.", files: ["blocks/hero/hero.css"], evidence: "color: red", uncertainty: "No se conoce la página." }], limitations: "No hay contenido externo." },
  security: SECURITY_CATEGORIES.map((category) => ({ category, status: "no_verificable", evidence: "Falta contexto", recommendation: "Revisar configuración" })),
  findings: [{ title: "Revisar contraste", classification: "advertencia", severity: "medium", evidence: "color rojo" }],
};

test("Gemini produce explicación y hallazgos separados", async () => {
  let request;
  const review = await reviewChanges({
    pr, files: [], mergeBase: "base", head: "head", env: { OPENAI_API_KEY: "clave-ficticia" },
    fetchImpl: async (url, options) => {
      request = { url, options };
      return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(payload) } }] }) };
    },
  });
  assert.equal(review.ok, true);
  assert.equal(request.url, "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions");
  assert.equal(JSON.parse(request.options.body).model, "gemini-2.5-flash");
  assert.match(JSON.parse(request.options.body).messages[0].content, /CSRF.*SSRF/);
  const changes = buildReport(pr, [], new Map(), "", "2026-01-01", review);
  const findings = buildFindingsReport(pr, review, "2026-01-01");
  assert.match(changes, /El bloque cambia a rojo/);
  assert.match(changes, /color: red/);
  assert.doesNotMatch(changes, /Revisar contraste/);
  assert.match(findings, /Revisar contraste/);
  assert.match(findings, /Análisis de vulnerabilidades/);
  assert.match(findings, /Rutas y representaciones alternativas de Sling/);
  assert.match(findings, /Falta contexto/);
  assert.match(findings, /0 de 0 archivos/);
  assert.doesNotMatch(findings, /El bloque cambia a rojo/);
});

test("sin clave no afirma que se haya revisado la PR", async () => {
  const review = await reviewChanges({ pr, files: [], env: {} });
  assert.equal(review.skipped, true);
  assert.match(buildFindingsReport(pr, review, "2026-01-01"), /IA no realizada/);
});

test("un fork no envía el secreto por defecto", async () => {
  const fork = { ...pr, head: { ...pr.head, repo: { full_name: "otro/repo" } } };
  const review = await reviewChanges({ pr: fork, files: [], env: { OPENAI_API_KEY: "ficticia" }, fetchImpl: () => { throw new Error("No debe llamar"); } });
  assert.equal(review.ok, false);
  assert.match(review.reason, /fork/);
});

test("una respuesta inválida deja la revisión incompleta", async () => {
  const review = await reviewChanges({ pr, files: [], env: { OPENAI_API_KEY: "ficticia" }, fetchImpl: async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: "{}" } }] }) }) });
  assert.equal(review.ok, false);
  assert.match(buildFindingsReport(pr, review, "2026-01-01"), /REVISIÓN INCOMPLETA/);
});

test("una matriz de seguridad incompleta conserva los hallazgos y no aprueba", async () => {
  const response = { ...payload, security: payload.security.slice(1) };
  const review = await reviewChanges({ pr, files: [], env: { OPENAI_API_KEY: "ficticia" },
    fetchImpl: async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(response) } }] }) }) });
  assert.equal(review.ok, false);
  assert.equal(review.findings.length, 1);
  assert.match(buildFindingsReport(pr, review, "2026-01-01"), /Revisión de vulnerabilidades por IA no realizada o incompleta/);
});

test("un fallo de proveedor deja la revisión incompleta", async () => {
  const review = await reviewChanges({ pr, files: [], env: { OPENAI_API_KEY: "ficticia" }, fetchImpl: async () => ({ ok: false, status: 429 }) });
  assert.equal(review.ok, false);
  assert.match(review.reason, /429/);
});
