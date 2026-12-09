import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { install, packages } from "../install.mjs";

test("instala los cinco paquetes y conserva el registro sin cambios al repetir", () => {
  const target = mkdtempSync(join(tmpdir(), "pr-install-all-"));
  try {
    const first = install({ target, packageName: "all" });
    assert.equal(first.installed.length, 17);
    const statePath = join(target, ".github/pr-documentador-installed.json");
    const stateBefore = readFileSync(statePath, "utf8");
    assert.deepEqual(Object.keys(JSON.parse(stateBefore).packages), Object.keys(packages));
    const second = install({ target, packageName: "all" });
    assert.equal(second.installed.length, 0);
    assert.equal(second.unchanged.length, 17);
    assert.equal(readFileSync(statePath, "utf8"), stateBefore);
  } finally {
    rmSync(target, { recursive: true, force: true });
  }
});

test("actualiza archivos intactos y rechaza cambios o eliminaciones locales", () => {
  const temp = mkdtempSync(join(tmpdir(), "pr-install-upgrade-"));
  try {
    const target = join(temp, "target");
    const source = join(temp, "distribution");
    mkdirSync(target);
    mkdirSync(source);
    const repo = fileURLToPath(new URL("../../", import.meta.url));
    for (const name of ["pr-documentador", "eds-documentador", "documentador-word-repo", "documentador-word-onedrive", "analizador-imagenes"]) {
      for (const relative of packages[Object.keys(packages).find((key) => packages[key].source === name)].files) {
        const dest = join(source, name, relative);
        mkdirSync(join(dest, ".."), { recursive: true });
        cpSync(join(repo, name, relative), dest);
      }
    }
    writeFileSync(join(source, "package.json"), JSON.stringify({ version: "1.1.0" }));
    install({ target, packageName: "all", source });
    const statePath = join(target, ".github/pr-documentador-installed.json");
    const edsFile = ".github/eds-documentador/review.mjs";
    const newContent = "versión nueva EDS";
    writeFileSync(join(source, "eds-documentador", edsFile), newContent);
    writeFileSync(join(source, "package.json"), JSON.stringify({ version: "1.2.0" }));
    const upgraded = install({ target, packageName: "eds", source });
    assert.deepEqual(upgraded.installed, [edsFile]);
    assert.equal(readFileSync(join(target, edsFile), "utf8"), newContent);
    const state = JSON.parse(readFileSync(statePath, "utf8"));
    assert.equal(state.packages.eds.version, "1.2.0");
    assert.equal(state.packages.aem.version, "1.1.0");
    const stateBefore = readFileSync(statePath, "utf8");
    writeFileSync(join(target, edsFile), "personalización local");
    writeFileSync(join(source, "eds-documentador", edsFile), "siguiente versión");
    assert.throws(() => install({ target, packageName: "all", source }), /no se ha modificado ningún archivo/);
    assert.equal(readFileSync(join(target, edsFile), "utf8"), "personalización local");
    assert.equal(readFileSync(statePath, "utf8"), stateBefore);
    rmSync(join(target, edsFile));
    assert.throws(() => install({ target, packageName: "eds", source }), /eliminados localmente/);
    install({ target, packageName: "eds", source, force: true });
    assert.equal(readFileSync(join(target, edsFile), "utf8"), "siguiente versión");
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

test("cada selector instala solo su paquete", () => {
  for (const [name, definition] of Object.entries(packages)) {
    const target = mkdtempSync(join(tmpdir(), "pr-install-selector-"));
    try {
      const result = install({ target, packageName: name });
      assert.equal(result.installed.length, definition.files.length);
      const state = JSON.parse(readFileSync(join(target, ".github/pr-documentador-installed.json"), "utf8"));
      assert.deepEqual(Object.keys(state.packages), [name]);
      assert.equal(state.packages[name].version, "1.2.0");
    } finally {
      rmSync(target, { recursive: true, force: true });
    }
  }
});

test("adopta una instalación anterior idéntica sin sobrescribirla", () => {
  const target = mkdtempSync(join(tmpdir(), "pr-install-legacy-"));
  try {
    install({ target });
    const statePath = join(target, ".github/pr-documentador-installed.json");
    rmSync(statePath);
    assert.equal(install({ target }).installed.length, 0);
    assert.ok(JSON.parse(readFileSync(statePath, "utf8")).packages.aem);
    rmSync(statePath);
    const workflow = join(target, ".github/workflows/pr-documentador.yml");
    writeFileSync(workflow, "personalización anterior");
    assert.throws(() => install({ target }), /no se ha modificado ningún archivo/);
    assert.equal(readFileSync(workflow, "utf8"), "personalización anterior");
    assert.throws(() => readFileSync(statePath), { code: "ENOENT" });
  } finally {
    rmSync(target, { recursive: true, force: true });
  }
});

test("el comando instala en el directorio de ejecución", () => {
  const target = mkdtempSync(join(tmpdir(), "pr-install-cli-"));
  try {
    const script = fileURLToPath(new URL("../install.mjs", import.meta.url));
    const output = execFileSync(process.execPath, [script], { cwd: target, encoding: "utf8" });
    assert.match(output, /6 archivo\(s\) instalado/);
    assert.match(readFileSync(join(target, ".github/workflows/pr-documentador.yml"), "utf8"), /AEM PR Review/);
    assert.ok(JSON.parse(readFileSync(join(target, ".github/pr-documentador/package-lock.json"), "utf8")).packages);
  } finally {
    rmSync(target, { recursive: true, force: true });
  }
});

test("el selector imagenes instala desde el CLI y protege personalizaciones", () => {
  const target = mkdtempSync(join(tmpdir(), "image-install-cli-"));
  try {
    const script = fileURLToPath(new URL("../install.mjs", import.meta.url));
    const output = execFileSync(process.execPath, [script, "imagenes"], { cwd: target, encoding: "utf8" });
    assert.match(output, /imagenes v1\.2\.0: 2 archivo\(s\) instalado/);
    const workflow = join(target, ".github/workflows/analizador-imagenes.yml");
    const analyzer = join(target, ".github/analizador-imagenes/analyze.mjs");
    assert.match(readFileSync(workflow, "utf8"), /Sugerencias de imágenes AEM/);
    assert.match(readFileSync(analyzer, "utf8"), /analyzeGemini/);
    const state = JSON.parse(readFileSync(join(target, ".github/pr-documentador-installed.json"), "utf8"));
    assert.deepEqual(Object.keys(state.packages), ["imagenes"]);
    writeFileSync(workflow, "cambio local");
    assert.throws(() => install({ target, packageName: "imagenes" }), /no se ha modificado ningún archivo/);
    assert.equal(readFileSync(workflow, "utf8"), "cambio local");
    assert.deepEqual(install({ target, packageName: "imagenes", force: true }).installed, [".github/workflows/analizador-imagenes.yml"]);
  } finally {
    rmSync(target, { recursive: true, force: true });
  }
});

test("instala, conserva archivos idénticos y protege cambios locales", () => {
  const target = mkdtempSync(join(tmpdir(), "pr-install-"));
  try {
    assert.equal(install({ target }).installed.length, 6);
    assert.equal(install({ target }).unchanged.length, 6);
    const workflow = join(target, ".github/workflows/pr-documentador.yml");
    const lockfile = join(target, ".github/pr-documentador/package-lock.json");
    assert.ok(JSON.parse(readFileSync(lockfile, "utf8")).packages);
    writeFileSync(workflow, "cambio local");
    assert.throws(() => install({ target }), /no se ha modificado ningún archivo/);
    assert.equal(readFileSync(workflow, "utf8"), "cambio local");
    assert.deepEqual(install({ target, force: true }).installed, [".github/workflows/pr-documentador.yml"]);
    assert.match(readFileSync(workflow, "utf8"), /AEM PR Review/);
  } finally {
    rmSync(target, { recursive: true, force: true });
  }
});
