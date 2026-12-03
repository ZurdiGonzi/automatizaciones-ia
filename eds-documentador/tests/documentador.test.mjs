import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../.github/eds-documentador/generate-report.mjs", import.meta.url));

test("genera documentación EDS desde una PR simulada con Git real", () => {
  const dir = mkdtempSync(join(tmpdir(), "eds-documentador-test-"));
  const repo = join(dir, "repo");
  const temp = join(dir, "runner-temp");
  mkdirSync(repo);
  mkdirSync(temp);
  const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  try {
    git("init");
    git("config", "user.name", "Base");
    git("config", "user.email", "base@example.com");
    mkdirSync(join(repo, "blocks", "hero"), { recursive: true });
    mkdirSync(join(repo, "scripts"));
    writeFileSync(join(repo, "blocks", "hero", "hero.js"), "export default function decorate() {}\n");
    writeFileSync(join(repo, "scripts", "old.js"), "console.log('existing');\n");
    writeFileSync(join(repo, "delete.txt"), "delete me\n");
    writeFileSync(join(repo, "unchanged.txt"), "unchanged\n");
    git("add", ".");
    git("commit", "-m", "Base");
    const base = git("rev-parse", "HEAD");

    writeFileSync(join(repo, "blocks", "hero", "hero.js"), "export default function decorate(block) { return block; }\n");
    renameSync(join(repo, "scripts", "old.js"), join(repo, "scripts", "new script.js"));
    rmSync(join(repo, "delete.txt"));
    git("add", "-A");
    git("-c", "user.name=Ana", "-c", "user.email=ana@example.com", "commit", "-m", "Actualizar hero");
    mkdirSync(join(repo, "styles"));
    writeFileSync(join(repo, "styles", "styles.css"), "body { color: black; }\n");
    git("add", ".");
    git("-c", "user.name=Luis", "-c", "user.email=luis@example.com", "commit", "-m", "Añadir estilos");
    const head = git("rev-parse", "HEAD");

    const eventPath = join(dir, "event.json");
    writeFileSync(eventPath, JSON.stringify({ pull_request: {
      number: 42, title: "Actualizar EDS", body: "Descripción del cambio",
      user: { login: "creador-pr" }, base: { sha: base, ref: "main" }, head: { sha: head, ref: "feature" },
    } }));
    const output = join(dir, "outputs.txt");
    const run = spawnSync(process.execPath, [script], {
      cwd: repo, encoding: "utf8",
      env: { ...process.env, OPENAI_API_KEY: "", GITHUB_EVENT_PATH: eventPath, RUNNER_TEMP: temp, GITHUB_OUTPUT: output },
    });
    assert.equal(run.status, 0, run.stderr);
    const outputs = Object.fromEntries(readFileSync(output, "utf8").trim().split("\n").map((line) => {
      const index = line.indexOf("=");
      return [line.slice(0, index), line.slice(index + 1)];
    }));
    assert.match(basename(outputs.change_report_path), /^eds-change-documentation-\d{4}-\d{2}-\d{2}-creador-pr-pr-42\.md$/);
    assert.match(basename(outputs.report_path), /^eds-review-report-\d{4}-\d{2}-\d{2}-creador-pr-pr-42\.md$/);
    const report = readFileSync(outputs.change_report_path, "utf8");
    assert.match(readFileSync(outputs.report_path, "utf8"), /IA no realizada/);
    assert.match(report, /Explicación no disponible/);
    assert.match(report, /Descripción del cambio/);
    assert.match(report, /Bloque: hero/);
    assert.match(report, /Estilos compartidos/);
    assert.match(report, /Renombrado.*new script\.js.*old\.js/);
    assert.match(report, /Eliminado.*delete\.txt/);
    assert.match(report, /Ana.*Actualizar hero/);
    assert.match(report, /Luis.*Añadir estilos/);
    assert.match(report, /Verificaciones sugeridas/);
    assert.doesNotMatch(report, /unchanged\.txt/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("rechaza eventos sin una PR válida", () => {
  const dir = mkdtempSync(join(tmpdir(), "eds-event-test-"));
  try {
    const eventPath = join(dir, "event.json");
    writeFileSync(eventPath, "{}");
    const run = spawnSync(process.execPath, [script], {
      cwd: dir, encoding: "utf8", env: { ...process.env, GITHUB_EVENT_PATH: eventPath, RUNNER_TEMP: dir },
    });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /PR válida/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
