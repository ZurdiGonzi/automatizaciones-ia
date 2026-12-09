#!/usr/bin/env node
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const distributionRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const statePath = ".github/pr-documentador-installed.json";

export const packages = {
  aem: { source: "pr-documentador", files: [
    ".github/workflows/pr-documentador.yml",
    ".github/pr-documentador/aem-review.mjs",
    ".github/pr-documentador/run-checks.mjs",
    ".github/pr-documentador/generate-doc.mjs",
    ".github/pr-documentador/package.json",
    ".github/pr-documentador/package-lock.json",
  ] },
  eds: { source: "eds-documentador", files: [
    ".github/workflows/eds-documentador.yml",
    ".github/eds-documentador/generate-report.mjs",
    ".github/eds-documentador/review.mjs",
  ] },
  "word-repo": { source: "documentador-word-repo", files: [
    ".github/workflows/documentador-word-repo.yml",
    ".github/word-repo/update.mjs",
    ".github/word-repo/package.json",
    ".github/word-repo/package-lock.json",
  ] },
  "word-onedrive": { source: "documentador-word-onedrive", files: [
    ".github/workflows/documentador-word-onedrive.yml",
    ".github/word-onedrive/update.py",
  ] },
  imagenes: { source: "analizador-imagenes", files: [
    ".github/workflows/analizador-imagenes.yml",
    ".github/analizador-imagenes/analyze.mjs",
  ] },
};

function existing(path) {
  try { return lstatSync(path); }
  catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

function checkedPath(root, relative) {
  let current = root;
  const parts = relative.split("/");
  for (let i = 0; i < parts.length; i++) {
    current = join(current, parts[i]);
    const info = existing(current);
    if (info?.isSymbolicLink()) throw new Error(`Ruta con enlace simbólico no admitida: ${relative}`);
    if (info && i < parts.length - 1 && !info.isDirectory()) throw new Error(`No es un directorio: ${current}`);
    if (info && i === parts.length - 1 && !info.isFile()) throw new Error(`No es un archivo normal: ${relative}`);
  }
  return current;
}

function hash(content) {
  return createHash("sha256").update(content).digest("hex");
}

function loadState(path) {
  if (!existing(path)) return { schema: 1, packages: {} };
  let state;
  try { state = JSON.parse(readFileSync(path, "utf8")); }
  catch { throw new Error(`Registro de instalación inválido: ${statePath}. No se ha modificado ningún archivo.`); }
  if (!state || state.schema !== 1 || !state.packages || typeof state.packages !== "object" || Array.isArray(state.packages)) {
    throw new Error(`Registro de instalación inválido: ${statePath}. No se ha modificado ningún archivo.`);
  }
  for (const entry of Object.values(state.packages)) {
    if (!entry || typeof entry.version !== "string" || !entry.files || typeof entry.files !== "object" || Array.isArray(entry.files)
      || Object.values(entry.files).some((value) => typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value))) {
      throw new Error(`Registro de instalación inválido: ${statePath}. No se ha modificado ningún archivo.`);
    }
  }
  return state;
}

export function install({ target = process.cwd(), force = false, packageName = "aem", source = distributionRoot } = {}) {
  const root = resolve(target);
  const rootInfo = existing(root);
  if (!rootInfo || !rootInfo.isDirectory() || rootInfo.isSymbolicLink()) throw new Error("El destino debe ser un directorio existente, no un enlace simbólico.");
  const selected = packageName === "all" ? Object.keys(packages) : [packageName];
  if (selected.some((name) => !Object.hasOwn(packages, name))) throw new Error(`Paquete desconocido: ${packageName}. Usa --help.`);
  const version = JSON.parse(readFileSync(join(source, "package.json"), "utf8")).version;
  if (typeof version !== "string" || !version.trim()) throw new Error("La distribución no tiene una versión válida.");
  const manifestPath = checkedPath(root, statePath);
  const state = loadState(manifestPath);
  const planned = [];
  const conflicts = [];

  for (const name of selected) {
    const definition = packages[name];
    const previous = state.packages[name]?.files || {};
    for (const relative of definition.files) {
      const path = checkedPath(root, relative);
      const content = readFileSync(join(source, definition.source, relative));
      const info = existing(path);
      const currentHash = info ? hash(readFileSync(path)) : null;
      const newHash = hash(content);
      const oldHash = previous[relative];
      const same = currentHash === newHash;
      // Una eliminación local también es un cambio que debe preservarse.
      if (!same && ((currentHash && currentHash !== oldHash) || (!currentHash && oldHash)) && !force) {
        conflicts.push(relative);
      }
      planned.push({ name, relative, path, content, newHash, same });
    }
  }
  if (conflicts.length) {
    throw new Error(`Hay archivos existentes diferentes o eliminados localmente; no se ha modificado ningún archivo:\n${conflicts.map((path) => `- ${path}`).join("\n")}\nRevisa los cambios y usa --force para reemplazarlos.`);
  }

  for (const item of planned) {
    if (item.same) continue;
    mkdirSync(dirname(item.path), { recursive: true });
    writeFileSync(item.path, item.content);
  }
  for (const name of selected) {
    // No se eliminan automáticamente archivos retirados de una distribución posterior.
    const files = { ...(state.packages[name]?.files || {}) };
    for (const item of planned.filter((entry) => entry.name === name)) files[item.relative] = item.newHash;
    state.packages[name] = { version, files };
  }
  const serialized = `${JSON.stringify(state, null, 2)}\n`;
  if (!existing(manifestPath) || readFileSync(manifestPath, "utf8") !== serialized) {
    mkdirSync(dirname(manifestPath), { recursive: true });
    writeFileSync(manifestPath, serialized);
  }
  return { installed: planned.filter((item) => !item.same).map((item) => item.relative), unchanged: planned.filter((item) => item.same).map((item) => item.relative), version };
}

export function main(args = process.argv.slice(2)) {
  if (args.includes("--help")) {
    console.log("Uso: pr-documentador-install [aem|eds|word-repo|word-onedrive|imagenes|all] [--force]\nSin paquete se instala aem. --force reemplaza cambios locales.");
    return;
  }
  const names = args.filter((arg) => !arg.startsWith("-"));
  if (names.length > 1 || args.some((arg) => arg.startsWith("-") && arg !== "--force")) throw new Error("Opciones inválidas. Usa --help.");
  const name = names[0] || "aem";
  const result = install({ packageName: name, force: args.includes("--force") });
  console.log(`${name} v${result.version}: ${result.installed.length} archivo(s) instalado(s), ${result.unchanged.length} sin cambios.`);
  console.log("Revisa los cambios, configura los secretos y variables necesarios en GitHub y realiza commit y push.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { main(); }
  catch (error) {
    console.error(`No se pudo instalar: ${error.message}`);
    process.exitCode = 1;
  }
}
