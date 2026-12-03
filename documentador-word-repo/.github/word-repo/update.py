#!/usr/bin/env python3
"""Añade al Word del repositorio los datos de una PR fusionada."""
import io
import json
import os
from pathlib import Path
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from xml.sax.saxutils import escape

W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
MAX_DOCX = 15 * 1024 * 1024


def required(name):
    value = os.environ.get(name, "").strip()
    if not value:
        raise ValueError(f"Falta {name}")
    return value


def github(path):
    request = urllib.request.Request(
        "https://api.github.com" + path,
        headers={
            "Authorization": "Bearer " + required("GITHUB_TOKEN"),
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "documentador-word-repo",
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            return json.load(response)
    except urllib.error.HTTPError as error:
        raise RuntimeError(f"GitHub rechazó la solicitud: HTTP {error.code}") from None
    except urllib.error.URLError:
        raise RuntimeError("No se pudo contactar con GitHub") from None


def collect_pr(repo, number, branch):
    owner, name = repo.split("/", 1)
    root = f"/repos/{urllib.parse.quote(owner, safe='')}/{urllib.parse.quote(name, safe='')}/pulls/{number}"
    pr = github(root)
    if not pr.get("merged_at") or (pr.get("base") or {}).get("ref") != branch:
        raise ValueError("La PR no está fusionada en la rama predeterminada.")
    files = []
    for page in range(1, 31):
        batch = github(f"{root}/files?per_page=100&page={page}")
        files.extend(batch)
        if len(batch) < 100:
            break
    return pr, files, len(files) >= 3000


def area(path, kind):
    if kind == "EDS":
        if path.startswith("blocks/") and len(path.split("/")) > 2:
            return "Bloque: " + path.split("/")[1]
        if path.startswith("scripts/"):
            return "Scripts"
        if path.startswith("styles/"):
            return "Estilos"
    else:
        for prefix, label in (
            ("ui.apps/", "Componentes"), ("ui.content/", "Contenido"),
            ("core/", "Código Java"), ("dispatcher/", "Dispatcher"),
            ("ui.config/", "Configuración"), ("ui.frontend/", "Frontend"),
        ):
            if path.startswith(prefix):
                return label
    return "Otros archivos"


def make_lines(repo, number, pr, files, truncated, kind):
    marker = f"[DOCUMENTADOR-PR {repo}#{number}]"
    lines = [
        marker,
        f"Proyecto: {kind}",
        f"PR #{number}: {pr.get('title') or '(sin título)'}",
        f"Repositorio: {repo}",
        f"Creador: {(pr.get('user') or {}).get('login') or 'No disponible'}",
        f"Fusionada: {pr.get('merged_at')}",
        f"URL: {pr.get('html_url') or 'No disponible'}",
        "Descripción de la PR:",
    ]
    lines.extend((pr.get("body") or "Sin descripción proporcionada.").splitlines())
    lines.append("Archivos modificados:")
    for item in files:
        path = item.get("filename", "")
        previous = f"; anterior: {item['previous_filename']}" if item.get("previous_filename") else ""
        lines.append(f"{area(path, kind)} — {item.get('status', 'desconocido')}: {path}{previous}")
    if not files:
        lines.append("No se han obtenido archivos modificados.")
    if truncated:
        lines.append("La lista puede estar incompleta: GitHub limita la API a 3000 archivos.")
    lines.append("Datos de GitHub; no se ha comprobado el funcionamiento ni se ha generado un análisis de IA.")
    return marker, lines


def clean_xml(value):
    return "".join(c for c in str(value) if c in "\t\n\r" or 0x20 <= ord(c) <= 0xD7FF or 0xE000 <= ord(c) <= 0xFFFD or 0x10000 <= ord(c) <= 0x10FFFF)


def empty_docx():
    parts = {
        "[Content_Types].xml": '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
        "_rels/.rels": '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
        "word/document.xml": f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="{W}"><w:body><w:sectPr/></w:body></w:document>',
    }
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, content in parts.items():
            archive.writestr(name, content)
    return out.getvalue()


def append_docx(data, marker, lines):
    if len(data) > MAX_DOCX:
        raise ValueError("El Word supera 15 MiB.")
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            infos = archive.infolist()
            names = [i.filename for i in infos]
            if len(names) != len(set(names)) or any(i.flag_bits & 1 for i in infos):
                raise ValueError("DOCX con entradas duplicadas o cifradas.")
            if any(n.startswith("_xmlsignatures/") for n in names):
                raise ValueError("No se admite un Word firmado digitalmente.")
            if "word/document.xml" not in names or sum(i.file_size for i in infos) > 100 * 1024 * 1024:
                raise ValueError("DOCX incompatible o demasiado grande.")
            raw = archive.read("word/document.xml")
            root = ET.fromstring(raw)
            body = root.find(f"{{{W}}}body")
            if body is None:
                raise ValueError("No se encontró el cuerpo del documento.")
            for paragraph in body.iter(f"{{{W}}}p"):
                if "".join(n.text or "" for n in paragraph.iter(f"{{{W}}}t")) == marker:
                    return data, False
            decoded = raw.decode("utf-8")
            if not re.search(r"""xmlns:w=["']""" + re.escape(W) + r"""["']""", decoded):
                raise ValueError("DOCX incompatible: prefijo Word no reconocido.")
            closing = list(re.finditer(r"</w:body\s*>", decoded))
            if len(closing) != 1:
                raise ValueError("DOCX incompatible: cierre del cuerpo no reconocido.")
            position = closing[0].start()
            if len(body) and body[-1].tag == f"{{{W}}}sectPr":
                sections = list(re.finditer(r"<w:sectPr(?:\s|/|>)", decoded[:position]))
                if not sections:
                    raise ValueError("DOCX incompatible: sección final no reconocida.")
                position = sections[-1].start()
            paragraphs = "".join(
                f'<w:p><w:r><w:t xml:space="preserve">{escape(clean_xml(line))}</w:t></w:r></w:p>'
                for line in lines
            )
            updated = (decoded[:position] + paragraphs + decoded[position:]).encode("utf-8")
            ET.fromstring(updated)
            out = io.BytesIO()
            with zipfile.ZipFile(out, "w") as target:
                for info in infos:
                    target.writestr(info, updated if info.filename == "word/document.xml" else archive.read(info))
            result = out.getvalue()
            if len(result) > MAX_DOCX:
                raise ValueError("El Word actualizado supera 15 MiB.")
            return result, True
    except (zipfile.BadZipFile, KeyError, ET.ParseError, UnicodeError) as error:
        raise ValueError(f"El archivo no es un DOCX compatible: {error}") from None


def main():
    repo = required("GITHUB_REPOSITORY")
    number = required("PR_NUMBER")
    branch = required("DEFAULT_BRANCH")
    kind = os.environ.get("PROJECT_TYPE", "").strip().upper()
    if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repo):
        raise ValueError("Repositorio inválido.")
    if not re.fullmatch(r"[1-9][0-9]*", number):
        raise ValueError("Número de PR inválido.")
    if kind not in ("AEM", "EDS"):
        raise ValueError("WORD_PROJECT_TYPE debe ser AEM o EDS.")
    pr, files, truncated = collect_pr(repo, number, branch)
    marker, lines = make_lines(repo, number, pr, files, truncated, kind)
    path = Path("docs/historial-pr.docx")
    original = path.read_bytes() if path.exists() else empty_docx()
    updated, changed = append_docx(original, marker, lines)
    if changed:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(updated)
        print("Word actualizado.")
    else:
        print("La PR ya estaba documentada.")


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(f"No se pudo actualizar el Word: {error}", file=sys.stderr)
        sys.exit(1)
