import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, renameSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { detectImages, parsePaths, run, analyzeGemini } from "../.github/analizador-imagenes/analyze.mjs";

const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);
const noNetwork = () => { throw new Error("No debe haber conexión de red"); };

function repo(t) {
  const dir = mkdtempSync(path.join(tmpdir(), "image-review-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git("init");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.invalid");
  mkdirSync(path.join(dir, "assets"));
  writeFileSync(path.join(dir, "assets", "old.png"), png);
  writeFileSync(path.join(dir, "outside.jpg"), Buffer.from([255, 216, 255]));
  git("add", ".");
  git("commit", "-m", "initial");
  const first = git("rev-parse", "HEAD");
  return { dir, git, first };
}
function env(first, last) {
  return { PUSH_BEFORE: first, PUSH_AFTER: last, IMAGE_PATHS: "assets", IMAGE_GEMINI_PERSONAL_TESTS: "true", GEMINI_API_KEY: "sensitive-test-key" };
}
function fake(result = { titulo: "Un objeto", descripcion: "Un objeto visible", etiquetas: ["objeto"] }) {
  return async () => ({ ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(result) }] } }] }) });
}

test("detecta añadidos, modificaciones y renombres en el rango completo", t => {
  const { dir, git, first } = repo(t);
  renameSync(path.join(dir, "assets", "old.png"), path.join(dir, "assets", "renamed.PNG"));
  writeFileSync(path.join(dir, "assets", "added.webp"), Buffer.from("RIFF0000WEBP"));
  git("add", "-A");
  git("commit", "-m", "rename and add");
  writeFileSync(path.join(dir, "assets", "another.JPEG"), Buffer.from([255, 216, 255, 1]));
  git("add", "-A");
  git("commit", "-m", "second commit");
  const last = git("rev-parse", "HEAD");
  const found = detectImages({ before: first, after: last, dirs: ["assets"], cwd: dir });
  assert.deepEqual(found.images.sort(), ["assets/added.webp", "assets/another.JPEG", "assets/renamed.PNG"]);
  assert.equal(found.initial, false);
});

test("detecta una modificación y excluye los archivos eliminados", t => {
  const { dir, git, first } = repo(t);
  writeFileSync(path.join(dir, "assets", "old.png"), Buffer.concat([png, png]));
  git("add", "-A");
  git("commit", "-m", "modified");
  const middle = git("rev-parse", "HEAD");
  assert.deepEqual(detectImages({ before: first, after: middle, dirs: ["assets"], cwd: dir }).images, ["assets/old.png"]);
  git("rm", "assets/old.png");
  git("commit", "-m", "deleted");
  assert.deepEqual(detectImages({ before: middle, after: git("rev-parse", "HEAD"), dirs: ["assets"], cwd: dir }).images, []);
});

test("primer push inspecciona árbol y commit anterior ausente falla", t => {
  const { dir, first } = repo(t);
  assert.deepEqual(detectImages({ before: "0".repeat(40), after: first, dirs: ["assets"], cwd: dir }), { initial: true, images: ["assets/old.png"] });
  assert.throws(() => detectImages({ before: "1".repeat(40), after: first, dirs: ["assets"], cwd: dir }), /No se pudo consultar Git/);
  assert.throws(() => parsePaths("../outside"), /directorios relativos/);
  assert.throws(() => parsePaths(""), /Configura/);
});

test("sin imágenes no llama al proveedor ni requiere clave", async t => {
  const { dir, first } = repo(t);
  const result = await run({ cwd: dir, env: { PUSH_BEFORE: first, PUSH_AFTER: first, IMAGE_PATHS: "assets" }, fetchImpl: noNetwork });
  assert.equal(result.failed, false);
  assert.match(result.summary, /No hay imágenes coincidentes/);
});

test("requiere activación explícita y secreto si hay imágenes", async t => {
  const { dir, first } = repo(t);
  const base = env("0".repeat(40), first);
  const disabled = await run({ cwd: dir, env: { ...base, IMAGE_GEMINI_PERSONAL_TESTS: "" }, fetchImpl: noNetwork });
  assert.equal(disabled.failed, true);
  assert.match(disabled.summary, /Gemini está desactivado/);
  const missing = await run({ cwd: dir, env: { ...base, GEMINI_API_KEY: "" }, fetchImpl: noNetwork });
  assert.equal(missing.failed, true);
  assert.match(missing.summary, /Falta el secreto/);
});

test("informa de límites de tamaño y número sin omisiones silenciosas", async t => {
  const { dir, git, first } = repo(t);
  writeFileSync(path.join(dir, "assets", "second.png"), png);
  git("add", "-A");
  git("commit", "-m", "more images");
  const last = git("rev-parse", "HEAD");
  const result = await run({ cwd: dir, env: { ...env("0".repeat(40), last), IMAGE_MAX_COUNT: "1", IMAGE_MAX_BYTES: "5" }, fetchImpl: noNetwork });
  assert.equal(result.failed, true);
  assert.match(result.summary, /Supera el límite/);
  assert.match(result.summary, /No analizada por superar el límite de imágenes/);
  assert.doesNotMatch(result.summary, /sensitive-test-key/);
});

test("detecta punteros LFS sin enviarlos", async t => {
  const { dir, git, first } = repo(t);
  writeFileSync(path.join(dir, "assets", "old.png"), "version https://git-lfs.github.com/spec/v1\noid sha256:abcd\nsize 100\n");
  git("add", "-A");
  git("commit", "-m", "pointer");
  const result = await run({ cwd: dir, env: env(first, git("rev-parse", "HEAD")), fetchImpl: noNetwork });
  assert.equal(result.failed, true);
  assert.match(result.summary, /Puntero Git LFS/);
});

test("respuesta simulada produce resumen escapado sin secretos ni base64", async t => {
  const { dir, first } = repo(t);
  const result = await run({ cwd: dir, env: env("0".repeat(40), first), fetchImpl: fake({ titulo: "<script>hola</script>", descripcion: "Una forma visible", etiquetas: ["forma"] }) });
  assert.equal(result.failed, false);
  assert.match(result.summary, /Título/);
  assert.doesNotMatch(result.summary, /<script>/);
  assert.doesNotMatch(result.summary, /sensitive-test-key/);
  assert.doesNotMatch(result.summary, new RegExp(png.toString("base64")));
});

test("errores del proveedor se notifican sin exponer el cuerpo", async t => {
  const { dir, first } = repo(t);
  const result = await run({ cwd: dir, env: env("0".repeat(40), first), fetchImpl: async () => ({ ok: false, status: 429, text: () => { throw new Error("secret"); } }) });
  assert.equal(result.failed, true);
  assert.match(result.summary, /HTTP 429/);
  assert.doesNotMatch(result.summary, /sensitive-test-key/);
  await assert.rejects(analyzeGemini({ buffer: png, mime: "image/png", key: "key", model: "model", fetchImpl: fake({ titulo: "", descripcion: "", etiquetas: [] }) }), /formato/);
  await assert.rejects(analyzeGemini({ buffer: png, mime: "image/png", key: "key", model: "model", fetchImpl: async () => { throw new Error("key"); } }), /contactar/);
});
