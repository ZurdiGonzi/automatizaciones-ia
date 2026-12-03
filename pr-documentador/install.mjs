#!/usr/bin/env node
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const sourceRoot = dirname(fileURLToPath(import.meta.url));
const files = [
  ".github/workflows/pr-documentador.yml",
  ".github/pr-documentador/aem-review.mjs",
  ".github/pr-documentador/run-checks.mjs",
  ".github/pr-documentador/generate-doc.mjs",
  ".github/pr-documentador/package.json",
  ".github/pr-documentador/package-lock.json",
];

function existing(path) {
  try {
    return lstatSync(path);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

export function install({ target = process.cwd(), force = false } = {}) {
  const root = resolve(target);
  const rootInfo = existing(root);
  if (!rootInfo || !rootInfo.isDirectory() || rootInfo.isSymbolicLink()) {
    throw new Error("El destino debe ser un directorio existente, no un enlace simbólico.");
  }

  // Comprueba todas las rutas y conflictos antes de escribir ningún archivo.
  const planned = files.map((relative) => {
    const parts = relative.split("/");
    let current = root;
    for (let i = 0; i < parts.length; i++) {
      current = join(current, parts[i]);
      const info = existing(current);
      if (info?.isSymbolicLink()) throw new Error(`Ruta con enlace simbólico no admitida: ${relative}`);
      if (info && i < parts.length - 1 && !info.isDirectory()) {
        throw new Error(`No es un directorio: ${current}`);
      }
      if (info && i === parts.length - 1 && !info.isFile()) {
        throw new Error(`No es un archivo normal: ${relative}`);
      }
    }
    const content = readFileSync(join(sourceRoot, relative));
    const info = existing(current);
    const same = info && readFileSync(current).equals(content);
    return { relative, path: current, content, exists: !!info, same: !!same };
  });

  const conflicts = planned.filter((item) => item.exists && !item.same);
  if (conflicts.length && !force) {
    throw new Error(`Hay archivos existentes diferentes; no se ha modificado ningún archivo:\n${conflicts.map((item) => `- ${item.relative}`).join("\n")}\nRevisa los cambios y usa --force para sobrescribirlos.`);
  }

  for (const item of planned) {
    if (item.same) continue;
    mkdirSync(dirname(item.path), { recursive: true });
    writeFileSync(item.path, item.content);
  }
  return { installed: planned.filter((item) => !item.same).map((item) => item.relative), unchanged: planned.filter((item) => item.same).map((item) => item.relative) };
}

export function main(args = process.argv.slice(2)) {
  if (args.includes("--help")) {
    console.log("Uso: pr-documentador-install [--force]\nInstala PR Documentador en el directorio actual. --force sobrescribe archivos diferentes.");
    return;
  }
  if (args.some((arg) => arg !== "--force")) throw new Error("Opción desconocida. Usa --help.");
  const result = install({ force: args.includes("--force") });
  console.log(`PR Documentador: ${result.installed.length} archivo(s) instalado(s), ${result.unchanged.length} sin cambios.`);
  console.log("Revisa los cambios, configura OPENAI_API_KEY en GitHub si deseas IA, y realiza commit y push.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main();
  } catch (error) {
    console.error(`No se pudo instalar PR Documentador: ${error.message}`);
    process.exitCode = 1;
  }
}
