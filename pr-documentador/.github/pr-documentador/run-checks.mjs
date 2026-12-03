import * as core from "@actions/core";
import { execSync } from "node:child_process";

/**
 * Ejecuta una lista de comandos (lint/test/etc) definida por la variable
 * CHECK_COMMANDS, separada por saltos de línea.
 *
 * Ejemplo (GitHub repo vars):
 * PR_DOC_CHECK_COMMANDS:
 *   npm ci
 *   npm test
 *   npm run lint
 *
 * Si CHECK_COMMANDS no está definida, no hace nada.
 * Si un comando falla, el job fallará (throw).
 */
function main() {
  const raw = (process.env.CHECK_COMMANDS || "").trim();

  if (!raw) {
    core.info("CHECK_COMMANDS vacío. Saltando checks.");
    return;
  }

  const commands = raw
    .split(/\r?\n/g)
    .map((s) => s.trim())
    .filter(Boolean);

  core.startGroup("Checks configurados");
  for (const cmd of commands) core.info(`- ${cmd}`);
  core.endGroup();

  for (const cmd of commands) {
    core.startGroup(`Ejecutando: ${cmd}`);
    try {
      execSync(cmd, {
        stdio: "inherit",
        env: process.env,
      });
    } finally {
      core.endGroup();
    }
  }
}

main();
