import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { appendDocx, emptyDocx, collectPr, makeLines } from "../.github/word-repo/update.mjs";

const require = createRequire(new URL("../.github/word-repo/package.json", import.meta.url));
const AdmZip = require("adm-zip");
const { DOMParser } = require("@xmldom/xmldom");
const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

function texts(data) {
  const xml = new AdmZip(data).readAsText("word/document.xml");
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  const nodes = doc.getElementsByTagNameNS(W, "t");
  return Array.from({ length: nodes.length }, (_, index) => nodes[index].textContent);
}

test("crea Word acumulativo y no duplica entradas", () => {
  const first = appendDocx(emptyDocx(), "[PR 1]", ["[PR 1]", "Primer cambio"]);
  assert.equal(first.changed, true);
  const second = appendDocx(first.data, "[PR 2]", ["[PR 2]", "Segundo cambio"]);
  assert.deepEqual(texts(second.data), ["[PR 1]", "Primer cambio", "[PR 2]", "Segundo cambio"]);
  const repeat = appendDocx(second.data, "[PR 1]", ["[PR 1]"]);
  assert.equal(repeat.changed, false);
  assert.deepEqual(repeat.data, second.data);
});

test("conserva otras partes y texto especial Unicode", () => {
  const zip = new AdmZip(emptyDocx());
  zip.addFile("word/styles.xml", Buffer.from("estilos previos"));
  const result = appendDocx(zip.toBuffer(), "[PR 1]", ["[PR 1]", "Color <rojo> & azul 😀"]);
  assert.ok(texts(result.data).includes("Color <rojo> & azul 😀"));
  assert.equal(new AdmZip(result.data).readAsText("word/styles.xml"), "estilos previos");
});

test("rechaza documentos inválidos y firmados", () => {
  assert.throws(() => appendDocx(Buffer.from("invalido"), "[PR]", ["[PR]"]));
  const zip = new AdmZip(emptyDocx());
  zip.addFile("_xmlsignatures/sig1.xml", Buffer.from("firma"));
  assert.throws(() => appendDocx(zip.toBuffer(), "[PR]", ["[PR]"]), /firmado/);
});

test("valida PR fusionada y clasifica cambios EDS", async () => {
  const pr = { merged_at: "2026-01-01", base: { ref: "main" }, title: "Cambio" };
  const responses = [pr, [{ filename: "blocks/hero/hero.js", status: "added" }]];
  const result = await collectPr("org/repo", "2", "main", "ficticio", async () => ({ ok: true, json: async () => responses.shift() }));
  const { marker, lines } = makeLines("org/repo", "2", result.pr, result.files, result.truncated, "EDS");
  assert.equal(marker, "[DOCUMENTADOR-PR org/repo#2]");
  assert.ok(lines.some((line) => line.includes("Bloque: hero")));
});

test("analiza parches disponibles sin exponer secretos ni atribuir líneas eliminadas", () => {
  const secret = "AKIA" + "A".repeat(16);
  const files = [
    { filename: "hero.js", patch: `+element.innerHTML = input;\n+const key = "${secret}";\n-doGet(request)` },
    { filename: "sin-parche.java" },
  ];
  const { lines } = makeLines("org/repo", "1", {}, files, false, "EDS");
  const report = texts(appendDocx(emptyDocx(), "[DOCUMENTADOR-PR org/repo#1]", lines).data).join("\n");
  assert.match(report, /Cobertura: 1 de 2/);
  assert.match(report, /XSS: indicio.*hero\.js/);
  assert.match(report, /Secretos expuestos: indicio.*hero\.js/);
  assert.match(report, /CSRF: no verificable/);
  assert.doesNotMatch(report, new RegExp(secret));
});

test("rechaza PR abierta o fusionada en otra rama", async () => {
  for (const pr of [{ merged_at: null, base: { ref: "main" } }, { merged_at: "2026-01-01", base: { ref: "otra" } }]) {
    await assert.rejects(collectPr("org/repo", "1", "main", "ficticio", async () => ({ ok: true, json: async () => pr })), /no está fusionada/);
  }
});
