import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, renameSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import vm from "node:vm";

test("historial real de Git incluye autores de un archivo renombrado", async () => {
  const dir = mkdtempSync(join(tmpdir(), "aem-history-test-"));
  const git = (args, options = {}) => execFileSync("git", args, {
    cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...options,
  });
  try {
    git(["init"]);
    git(["config", "user.name", "Test"]);
    git(["config", "user.email", "test@example.com"]);
    writeFileSync(join(dir, "base.txt"), "base\n");
    git(["add", "."]);
    git(["commit", "-m", "base"]);
    const base = git(["rev-parse", "HEAD"]).trim();

    writeFileSync(join(dir, "archivo anterior.txt"), "contenido\n");
    git(["add", "."]);
    git(["-c", "user.name=Ana", "-c", "user.email=ana@example.com", "commit", "-m", "crear"]);
    renameSync(join(dir, "archivo anterior.txt"), join(dir, "archivo nuevo.txt"));
    git(["add", "-A"]);
    git(["-c", "user.name=Luis", "-c", "user.email=luis@example.com", "commit", "-m", "renombrar"]);

    const source = readFileSync(new URL("../.github/pr-documentador/aem-review.mjs", import.meta.url), "utf8");
    const entrypoint = source.lastIndexOf("\nmain().catch(");
    assert.notEqual(entrypoint, -1);
    const context = vm.createContext({ process: { env: {} }, console });
    const mocks = {
      "@actions/core": { warning(message) { throw new Error(message); } },
      "@actions/github": {},
      "node:fs": { readFileSync, existsSync() {}, writeFileSync },
      "node:child_process": { execFileSync(command, args, options) {
        assert.equal(command, "git");
        return git(args, options);
      } },
      openai: { default: class OpenAI {} },
    };
    const module = new vm.SourceTextModule(`${source.slice(0, entrypoint)}\nexport { getFileHistory };`, { context });
    await module.link((specifier) => {
      const exports = mocks[specifier];
      assert.ok(exports, `Importación inesperada: ${specifier}`);
      return new vm.SyntheticModule(Object.keys(exports), function () {
        for (const [name, value] of Object.entries(exports)) this.setExport(name, value);
      }, { context });
    });
    await module.evaluate();
    const entries = module.namespace.getFileHistory(["archivo nuevo.txt"], base).get("archivo nuevo.txt");
    assert.equal(entries.length, 2);
    assert.deepEqual(Array.from(entries, (entry) => entry.author), ["Luis", "Ana"]);
    for (const entry of entries) {
      assert.match(entry.sha, /^[0-9a-f]{40}$/);
      assert.match(entry.date, /^\d{4}-\d{2}-\d{2}T/);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
