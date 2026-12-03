#!/usr/bin/env python3
"""Añade documentación de una PR fusionada a un DOCX existente en OneDrive."""
import io
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from xml.sax.saxutils import escape

MAX_DOCX = 15 * 1024 * 1024
CHUNK = 10 * 320 * 1024
W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"


def required(name):
    value = os.environ.get(name, "").strip()
    if not value:
        raise ValueError(f"Falta la configuración {name}")
    return value


def request(url, method="GET", headers=None, data=None):
    req = urllib.request.Request(url, data=data, method=method, headers=headers or {})
    try:
        with urllib.request.urlopen(req, timeout=90) as response:
            return response.status, response.read()
    except urllib.error.HTTPError as exc:
        raise RuntimeError(f"Servicio remoto rechazó la solicitud: HTTP {exc.code}") from None
    except urllib.error.URLError:
        raise RuntimeError("No se pudo contactar con el servicio remoto") from None


def github(path):
    token = required("GITHUB_TOKEN")
    _, data = request("https://api.github.com" + path, headers={
        "Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "word-onedrive",
    })
    return json.loads(data)


def collect_pr(repo, number):
    owner, name = repo.split("/", 1)
    root = f"/repos/{urllib.parse.quote(owner, safe='')}/{urllib.parse.quote(name, safe='')}/pulls/{number}"
    pr = github(root)
    if not pr.get("merged_at"):
        raise ValueError("La PR no está fusionada; no se actualizará el Word.")
    files = []
    for page in range(1, 31):
        batch = github(f"{root}/files?per_page=100&page={page}")
        files.extend(batch)
        if len(batch) < 100:
            break
    truncated = len(files) >= 3000
    return pr, files, truncated


def area(path, kind):
    if kind == "EDS":
        if path.startswith("blocks/") and len(path.split("/")) > 2:
            return "Bloque EDS: " + path.split("/")[1]
        if path.startswith("scripts/"):
            return "Scripts compartidos"
        if path.startswith("styles/"):
            return "Estilos compartidos"
        if path in ("head.html", "404.html", ".hlxignore", "fstab.yaml", "helix-query.yaml"):
            return "Configuración y puntos de entrada"
    else:
        for prefix, label in (("ui.apps/", "Componentes y contenido"), ("ui.content/", "Contenido"),
                              ("core/", "Código Java"), ("dispatcher/", "Dispatcher"),
                              ("ui.config/", "Configuración OSGi"), ("ui.frontend/", "Frontend")):
            if path.startswith(prefix):
                return label
    if path.startswith(".github/"):
        return "Automatización"
    return "Otros archivos"


def security_lines(files, truncated):
    rules = [
        ("XSS", r"""context\s*=\s*['"]unsafe['"]|\.innerHTML\s*=|insertAdjacentHTML\s*\("""),
        ("Inyección en consultas", r"(?:JCR-SQL2|XPath|SELECT\s+.+\s+FROM).*(?:\+|\$\{)"),
        ("CSRF", r"@(?:GET|HttpGet)\b|doGet\s*\("),
        ("SSRF", r"(?:new\s+URL\s*\(|fetch\s*\(|HttpClient)"),
        ("XXE", r"(?:DocumentBuilderFactory|SAXParserFactory|XMLInputFactory)"),
        ("Carga insegura de archivos", r"(?:multipart/form-data|MultipartFile|Part\s+\w+)"),
        ("Redirecciones abiertas", r"(?:sendRedirect|location\.href\s*=|res\.redirect\s*\()"),
        ("Errores que revelan información", r"(?:printStackTrace\s*\(|stacktrace|\.stack\b)"),
        ("Filtros de Dispatcher y rutas alternativas de Sling", r"/(?:filter|allow|deny|selectors|extension|suffix)\b"),
        ("Contenido privado en caché compartida e invalidación", r"(?:Cache-Control|/cache|/invalidate|/allowedClients)"),
        ("Exposición directa de AEM y TLS/cabeceras", r"(?:X-Frame-Options|Content-Security-Policy|Strict-Transport-Security|http://)"),
        ("Secretos expuestos", r"(?:AKIA[0-9A-Z]{16}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|xox[baprs]-[0-9A-Za-z-]{10,})"),
        ("Dependencias y productos vulnerables", r"""(?:<dependency>|"dependencies"|"devDependencies"|<version>)"""),
        ("CORS", r"(?:Access-Control-Allow-Origin|allowedOrigins|allowCredentials)"),
        ("Denegación de servicio", r"(?:setLimit\s*\(|readAllBytes\s*\(|limit\s*=\s*-1)"),
        ("Registro y alertas de seguridad", r"(?:logger\.|log\.|audit|alert)"),
    ]
    patches = [item for item in files if isinstance(item.get("patch"), str) and item["patch"]]
    added = [(item.get("filename") or "(ruta no disponible)",
              "\n".join(line for line in item["patch"].splitlines() if line.startswith("+") and not line.startswith("+++")))
             for item in patches]
    lines = [
        "Análisis de vulnerabilidades: revisión estática orientativa de líneas añadidas, no una auditoría.",
        f"Cobertura: {len(patches)} de {len(files)} archivos con parche disponible"
        + ("; lista de archivos posiblemente truncada" if truncated else "") + ".",
    ]
    for category, pattern in rules:
        paths = [path for path, patch in added if re.search(pattern, patch, re.IGNORECASE)]
        if paths:
            lines.append(f"{category}: indicio que requiere revisión manual en {', '.join(paths)}; no confirma una vulnerabilidad.")
        else:
            lines.append(f"{category}: no verificable con estas reglas y parches; revisar manualmente.")
    lines.extend([
        "Revisar sanitización contextual, consultas parametrizadas, tokens CSRF, destinos SSRF, entidades XML y validación de cargas y redirecciones.",
        "Verificar filtros y caché de Dispatcher, red, TLS, cabeceras, gestión de secretos, inventario de dependencias/CVE, CORS, límites, registros y alertas en el despliegue.",
    ])
    return lines


def make_lines(repo, number, pr, files, truncated, kind):
    marker = f"[DOCUMENTADOR-PR {repo}#{number}]"
    lines = [marker, f"Proyecto: {kind}", f"PR #{number}: {pr.get('title') or '(sin título)'}",
             f"Repositorio: {repo}", f"Creador: {(pr.get('user') or {}).get('login') or 'No disponible'}",
             f"Fusionada: {pr.get('merged_at')}", f"Commit de fusión: {pr.get('merge_commit_sha') or 'No disponible'}",
             f"URL: {pr.get('html_url') or 'No disponible'}", "Descripción de la PR:"]
    lines.extend((pr.get("body") or "Sin descripción proporcionada.").splitlines())
    lines.append("Archivos modificados (clasificación orientativa):")
    for item in files:
        path = item.get("filename", "")
        previous = f"; anterior: {item['previous_filename']}" if item.get("previous_filename") else ""
        lines.append(f"{area(path, kind)} — {item.get('status', 'desconocido')}: {path}{previous}")
    if truncated:
        lines.append("GitHub limita esta lista a 3000 archivos; la lista podría estar incompleta.")
    if not files:
        lines.append("No se han obtenido archivos modificados.")
    lines.extend(security_lines(files, truncated))
    lines += ["Verificaciones sugeridas: revisar funcionalidad, accesibilidad, rendimiento y vista previa según el proyecto.",
              "El informe recopila datos de GitHub; no verifica la funcionalidad ni el despliegue."]
    return marker, lines


def clean_xml(value):
    return "".join(c for c in str(value) if c in "\t\n\r" or 0x20 <= ord(c) <= 0xD7FF or 0xE000 <= ord(c) <= 0xFFFD or 0x10000 <= ord(c) <= 0x10FFFF)


def append_docx(data, marker, lines):
    if len(data) > MAX_DOCX:
        raise ValueError("El documento supera el límite admitido de 15 MiB.")
    try:
        archive = zipfile.ZipFile(io.BytesIO(data))
        infos = archive.infolist()
        names = [i.filename for i in infos]
        if len(names) != len(set(names)) or any(i.flag_bits & 1 for i in infos):
            raise ValueError("El DOCX contiene entradas duplicadas o cifradas.")
        if any(n.startswith("_xmlsignatures/") for n in names):
            raise ValueError("No se admite modificar documentos con firma digital.")
        if "word/document.xml" not in names or sum(i.file_size for i in infos) > 100 * 1024 * 1024:
            raise ValueError("DOCX incompatible o demasiado grande.")
        raw = archive.read("word/document.xml")
        root = ET.fromstring(raw)
        body = root.find(f"{{{W}}}body")
        if body is None:
            raise ValueError("El documento no tiene cuerpo Word válido.")
        document_text = "".join(n.text or "" for n in root.iter(f"{{{W}}}t"))
        if marker in document_text:
            return data, False
        # Preserve the original XML and insert before the final section properties.
        decoded = raw.decode("utf-8")
        if not re.search(r"""xmlns:w=["']""" + re.escape(W) + r"""["']""", decoded):
            raise ValueError("DOCX incompatible: espacio de nombres Word no reconocido.")
        closing = list(re.finditer(r"</w:body\s*>", decoded))
        if len(closing) != 1:
            raise ValueError("DOCX incompatible: no se encontró un único cierre del cuerpo.")
        position = closing[0].start()
        if len(body) and body[-1].tag == f"{{{W}}}sectPr":
            sections = list(re.finditer(r"<w:sectPr(?:\s|/|>)", decoded[:position]))
            if not sections:
                raise ValueError("DOCX incompatible: propiedades de sección no reconocidas.")
            position = sections[-1].start()
        paragraphs = []
        for line in lines:
            safe = escape(clean_xml(line))
            paragraphs.append(f'<w:p><w:r><w:t xml:space="preserve">{safe}</w:t></w:r></w:p>')
        updated = (decoded[:position] + "".join(paragraphs) + decoded[position:]).encode("utf-8")
        ET.fromstring(updated)
        out = io.BytesIO()
        with zipfile.ZipFile(out, "w") as target:
            for info in infos:
                target.writestr(info, updated if info.filename == "word/document.xml" else archive.read(info))
        result = out.getvalue()
        if len(result) > MAX_DOCX:
            raise ValueError("El documento actualizado supera 15 MiB.")
        return result, True
    except (zipfile.BadZipFile, KeyError, ET.ParseError, UnicodeError) as exc:
        raise ValueError(f"El archivo no es un DOCX compatible: {exc}") from None


def graph_token():
    tenant = urllib.parse.quote(required("MS_TENANT_ID"), safe="")
    data = urllib.parse.urlencode({"client_id": required("MS_CLIENT_ID"), "client_secret": required("MS_CLIENT_SECRET"),
                                  "scope": "https://graph.microsoft.com/.default", "grant_type": "client_credentials"}).encode()
    _, result = request(f"https://login.microsoftonline.com/{tenant}/oauth2/v2.0/token", "POST",
                        {"Content-Type": "application/x-www-form-urlencoded"}, data)
    return json.loads(result)["access_token"]


def update_onedrive(token, marker, lines):
    drive = urllib.parse.quote(required("ONEDRIVE_DRIVE_ID"), safe="")
    item = urllib.parse.quote(required("ONEDRIVE_ITEM_ID"), safe="")
    url = f"https://graph.microsoft.com/v1.0/drives/{drive}/items/{item}"
    auth = {"Authorization": f"Bearer {token}"}
    _, meta_raw = request(url + "?$select=id,name,size,eTag,file", headers=auth)
    meta = json.loads(meta_raw)
    if not isinstance(meta.get("file"), dict) or not meta.get("name", "").lower().endswith(".docx") or not meta.get("eTag"):
        raise ValueError("El elemento configurado debe ser un archivo DOCX existente con eTag.")
    if meta.get("size", MAX_DOCX + 1) > MAX_DOCX:
        raise ValueError("El documento supera el límite de 15 MiB.")
    # Do not forward the bearer token to Graph's preauthenticated download URL.
    _, metadata = request(url, headers=auth)
    download_url = json.loads(metadata).get("@microsoft.graph.downloadUrl")
    if not download_url or urllib.parse.urlparse(download_url).scheme != "https":
        raise ValueError("Graph no proporcionó una URL HTTPS de descarga.")
    _, original = request(download_url)
    updated, changed = append_docx(original, marker, lines)
    if not changed:
        print("La PR ya está documentada; no se ha modificado el archivo.")
        return
    session_body = json.dumps({"item": {"@microsoft.graph.conflictBehavior": "replace"}}).encode()
    _, session_raw = request(url + "/createUploadSession", "POST",
                             {**auth, "If-Match": meta["eTag"], "Content-Type": "application/json"}, session_body)
    upload_url = json.loads(session_raw)["uploadUrl"]
    if urllib.parse.urlparse(upload_url).scheme != "https":
        raise ValueError("Graph no proporcionó una URL HTTPS de carga.")
    for start in range(0, len(updated), CHUNK):
        chunk = updated[start:start + CHUNK]
        end = start + len(chunk) - 1
        status, _ = request(upload_url, "PUT", {
            "Content-Length": str(len(chunk)), "Content-Range": f"bytes {start}-{end}/{len(updated)}",
            "Content-Type": "application/octet-stream",
        }, chunk)
        if status not in (200, 201, 202):
            raise RuntimeError(f"Respuesta inesperada al subir: HTTP {status}")
        if end == len(updated) - 1 and status not in (200, 201):
            raise RuntimeError("La carga no ha sido confirmada por OneDrive.")
    print("Documento actualizado en OneDrive.")


def main():
    repo = required("GITHUB_REPOSITORY")
    if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repo):
        raise ValueError("Nombre de repositorio inválido.")
    number = required("PR_NUMBER")
    if not re.fullmatch(r"[1-9][0-9]*", number):
        raise ValueError("El número de PR debe ser un entero positivo.")
    kind = os.environ.get("PROJECT_TYPE", "").strip().upper()
    if kind not in ("AEM", "EDS"):
        raise ValueError("PROJECT_TYPE debe ser AEM o EDS.")
    pr, files, truncated = collect_pr(repo, number)
    marker, lines = make_lines(repo, number, pr, files, truncated, kind)
    update_onedrive(graph_token(), marker, lines)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"No se pudo actualizar el documento: {exc}", file=sys.stderr)
        sys.exit(1)
