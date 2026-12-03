import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { install } from "../install.mjs";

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
