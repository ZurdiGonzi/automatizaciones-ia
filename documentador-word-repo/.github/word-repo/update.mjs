import AdmZip from "adm-zip";
import { DOMParser } from "@xmldom/xmldom";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const MAX_DOCX = 15 * 1024 * 1024;
const MAX_UNCOMPRESSED = 100 * 1024 * 1024;

function required(env, key) {
  const value = (env[key] || "").trim();
  if (!value) throw new Error(`Falta ${key}`);
  return value;
}

export async function collectPr(repo, number, branch, token, fetchImpl = fetch) {
  const root = `https://api.github.com/repos/${repo.split("/").map(encodeURIComponent).join("/")}/pulls/${number}`;
  async function get(url) {
    const response = await fetchImpl(url, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "documentador-word-repo" },
      signal: AbortSignal.timeout(60000),
    });
    if (!response.ok) throw new Error(`GitHub rechazó la solicitud: HTTP ${response.status}`);
    return response.json();
  }
  const pr = await get(root);
  if (!pr.merged_at || pr.base?.ref !== branch) throw new Error("La PR no está fusionada en la rama predeterminada.");
  const files = [];
  for (let page = 1; page <= 30; page++) {
    const batch = await get(`${root}/files?per_page=100&page=${page}`);
    if (!Array.isArray(batch)) throw new Error("Respuesta de archivos de GitHub inválida.");
    files.push(...batch);
    if (batch.length < 100) break;
  }
  return { pr, files, truncated: files.length >= 3000 };
}

function area(path, kind) {
  if (kind === "EDS") {
    if (path.startsWith("blocks/") && path.split("/").length > 2) return `Bloque: ${path.split("/")[1]}`;
    if (path.startsWith("scripts/")) return "Scripts";
    if (path.startsWith("styles/")) return "Estilos";
  } else {
    for (const [prefix, label] of [["ui.apps/", "Componentes"], ["ui.content/", "Contenido"], ["core/", "Código Java"], ["dispatcher/", "Dispatcher"], ["ui.config/", "Configuración"], ["ui.frontend/", "Frontend"]]) {
      if (path.startsWith(prefix)) return label;
    }
  }
  return "Otros archivos";
}

function securityLines(files, truncated) {
  const rules = [
    ["XSS", /context\s*=\s*['"]unsafe['"]|\.innerHTML\s*=|insertAdjacentHTML\s*\(/i],
    ["Inyección en consultas", /(?:JCR-SQL2|XPath|SELECT\s+.+\s+FROM).*(?:\+|\$\{)/i],
    ["CSRF", /@(?:GET|HttpGet)\b|doGet\s*\(/i],
    ["SSRF", /(?:new\s+URL\s*\(|fetch\s*\(|HttpClient)/i],
    ["XXE", /(?:DocumentBuilderFactory|SAXParserFactory|XMLInputFactory)/],
    ["Carga insegura de archivos", /(?:multipart\/form-data|MultipartFile|Part\s+\w+)/i],
    ["Redirecciones abiertas", /(?:sendRedirect|location\.href\s*=|res\.redirect\s*\()/i],
    ["Errores que revelan información", /(?:printStackTrace\s*\(|stacktrace|\.stack\b)/i],
    ["Filtros de Dispatcher y rutas alternativas de Sling", /\/(?:filter|allow|deny|selectors|extension|suffix)\b/i],
    ["Contenido privado en caché compartida e invalidación", /(?:Cache-Control|\/cache|\/invalidate|\/allowedClients)/i],
    ["Exposición directa de AEM y TLS/cabeceras", /(?:X-Frame-Options|Content-Security-Policy|Strict-Transport-Security|http:\/\/)/i],
    ["Secretos expuestos", /(?:AKIA[0-9A-Z]{16}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|xox[baprs]-[0-9A-Za-z-]{10,})/i],
    ["Dependencias y productos vulnerables", /(?:<dependency>|\"dependencies\"|\"devDependencies\"|<version>)/i],
    ["CORS", /(?:Access-Control-Allow-Origin|allowedOrigins|allowCredentials)/i],
    ["Denegación de servicio", /(?:setLimit\s*\(|readAllBytes\s*\(|limit\s*=\s*-1)/i],
    ["Registro y alertas de seguridad", /(?:logger\.|log\.|audit|alert)/i],
  ];
  const patches = files.filter((file) => typeof file.patch === "string" && file.patch.length);
  const added = patches.map((file) => ({
    path: file.filename || "(ruta no disponible)",
    text: file.patch.split(/\r?\n/).filter((line) => line.startsWith("+") && !line.startsWith("+++")).join("\n"),
  }));
  const lines = [
    "Análisis de vulnerabilidades: revisión estática orientativa de líneas añadidas, no una auditoría.",
    `Cobertura: ${patches.length} de ${files.length} archivos con parche disponible${truncated ? "; lista de archivos posiblemente truncada" : ""}.`,
  ];
  for (const [category, regex] of rules) {
    const paths = added.filter((file) => regex.test(file.text)).map((file) => file.path);
    lines.push(paths.length
      ? `${category}: indicio que requiere revisión manual en ${paths.join(", ")}; no confirma una vulnerabilidad.`
      : `${category}: no verificable con estas reglas y parches; revisar manualmente.`);
  }
  lines.push("Revisar sanitización contextual, consultas parametrizadas, tokens CSRF, destinos SSRF, entidades XML y validación de cargas y redirecciones.");
  lines.push("Verificar filtros y caché de Dispatcher, red, TLS, cabeceras, gestión de secretos, inventario de dependencias/CVE, CORS, límites, registros y alertas en el despliegue.");
  return lines;
}

export function makeLines(repo, number, pr, files, truncated, kind) {
  const marker = `[DOCUMENTADOR-PR ${repo}#${number}]`;
  const lines = [marker, `Proyecto: ${kind}`, `PR #${number}: ${pr.title || "(sin título)"}`, `Repositorio: ${repo}`,
    `Creador: ${pr.user?.login || "No disponible"}`, `Fusionada: ${pr.merged_at}`, `URL: ${pr.html_url || "No disponible"}`,
    "Descripción de la PR:", ...(pr.body || "Sin descripción proporcionada.").split(/\r?\n/), "Archivos modificados:"];
  for (const file of files) {
    const path = file.filename || "";
    lines.push(`${area(path, kind)} — ${file.status || "desconocido"}: ${path}${file.previous_filename ? `; anterior: ${file.previous_filename}` : ""}`);
  }
  if (!files.length) lines.push("No se han obtenido archivos modificados.");
  if (truncated) lines.push("La lista puede estar incompleta: GitHub limita la API a 3000 archivos.");
  lines.push(...securityLines(files, truncated));
  lines.push("Datos de GitHub; no se ha comprobado el funcionamiento ni se ha generado un análisis de IA.");
  return { marker, lines };
}

export function emptyDocx() {
  const zip = new AdmZip();
  const parts = {
    "[Content_Types].xml": '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    "_rels/.rels": '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    "word/document.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="${W}"><w:body><w:sectPr/></w:body></w:document>`,
  };
  for (const [name, content] of Object.entries(parts)) zip.addFile(name, Buffer.from(content));
  return zip.toBuffer();
}

function parseXml(xml) {
  if (/<!DOCTYPE/i.test(xml)) throw new Error("DOCX incompatible: declaración DOCTYPE.");
  const errors = [];
  const doc = new DOMParser({ onError: (level, message) => errors.push(`${level}: ${message}`) }).parseFromString(xml, "application/xml");
  if (errors.length || !doc.documentElement) throw new Error("XML del Word inválido.");
  return doc;
}

function xmlText(value) {
  const amp = String.fromCharCode(38);
  return String(value)
    .replace(/[^\x09\x0a\x0d\x20-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, "")
    .replace(/&/g, amp + "amp;").replace(/</g, amp + "lt;").replace(/>/g, amp + "gt;");
}

export function appendDocx(data, marker, lines) {
  if (data.length > MAX_DOCX) throw new Error("El Word supera 15 MiB.");
  let zip;
  try { zip = new AdmZip(data); } catch { throw new Error("El archivo no es un DOCX compatible."); }
  const entries = zip.getEntries();
  const names = new Set();
  let total = 0;
  for (const entry of entries) {
    if (names.has(entry.entryName) || (entry.header.flags & 1)) throw new Error("DOCX con entradas duplicadas o cifradas.");
    names.add(entry.entryName);
    total += entry.header.size;
    if (entry.entryName.startsWith("_xmlsignatures/")) throw new Error("No se admite un Word firmado digitalmente.");
  }
  if (!names.has("word/document.xml") || total > MAX_UNCOMPRESSED) throw new Error("DOCX incompatible o demasiado grande.");
  const xml = zip.readAsText("word/document.xml", "utf8");
  const doc = parseXml(xml);
  const bodies = doc.getElementsByTagNameNS(W, "body");
  if (bodies.length !== 1 || !/xmlns:w=["']http:\/\/schemas\.openxmlformats\.org\/wordprocessingml\/2006\/main["']/.test(xml)) throw new Error("DOCX incompatible: cuerpo o prefijo Word no reconocido.");
  const body = bodies[0];
  const paragraphs = body.getElementsByTagNameNS(W, "p");
  for (let i = 0; i < paragraphs.length; i++) {
    const nodes = paragraphs[i].getElementsByTagNameNS(W, "t");
    let value = "";
    for (let j = 0; j < nodes.length; j++) value += nodes[j].textContent;
    if (value === marker) return { data, changed: false };
  }
  const closing = [...xml.matchAll(/<\/w:body\s*>/g)];
  if (closing.length !== 1) throw new Error("DOCX incompatible: cierre del cuerpo no reconocido.");
  let position = closing[0].index;
  let last = body.lastChild;
  while (last && last.nodeType !== 1) last = last.previousSibling;
  if (last?.namespaceURI === W && last.localName === "sectPr") {
    const matches = [...xml.slice(0, position).matchAll(/<w:sectPr(?:\s|\/|>)/g)];
    if (!matches.length) throw new Error("DOCX incompatible: sección final no reconocida.");
    position = matches.at(-1).index;
  }
  const addition = lines.map((line) => `<w:p><w:r><w:t xml:space="preserve">${xmlText(line)}</w:t></w:r></w:p>`).join("");
  const updatedXml = xml.slice(0, position) + addition + xml.slice(position);
  parseXml(updatedXml);
  zip.updateFile("word/document.xml", Buffer.from(updatedXml));
  const result = zip.toBuffer();
  if (result.length > MAX_DOCX) throw new Error("El Word actualizado supera 15 MiB.");
  return { data: result, changed: true };
}

export async function main(env = process.env) {
  const repo = required(env, "GITHUB_REPOSITORY");
  const number = required(env, "PR_NUMBER");
  const branch = required(env, "DEFAULT_BRANCH");
  const kind = (env.PROJECT_TYPE || "").trim().toUpperCase();
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) throw new Error("Repositorio inválido.");
  if (!/^[1-9][0-9]*$/.test(number)) throw new Error("Número de PR inválido.");
  if (!["AEM", "EDS"].includes(kind)) throw new Error("WORD_PROJECT_TYPE debe ser AEM o EDS.");
  const { pr, files, truncated } = await collectPr(repo, number, branch, required(env, "GITHUB_TOKEN"));
  const { marker, lines } = makeLines(repo, number, pr, files, truncated, kind);
  const path = "docs/historial-pr.docx";
  const original = existsSync(path) ? readFileSync(path) : emptyDocx();
  const { data, changed } = appendDocx(original, marker, lines);
  if (changed) {
    mkdirSync("docs", { recursive: true });
    writeFileSync(path, data);
    console.log("Word actualizado.");
  } else {
    console.log("La PR ya estaba documentada.");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    console.error("No se pudo actualizar el Word. Comprueba la configuración, los permisos y el formato del documento.");
    process.exitCode = 1;
  });
}
