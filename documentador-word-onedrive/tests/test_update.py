import importlib.util
import io
import json
from pathlib import Path
import unittest
from unittest.mock import patch
import zipfile

path = Path(__file__).resolve().parents[1] / ".github/word-onedrive/update.py"
spec = importlib.util.spec_from_file_location("update", path)
update = importlib.util.module_from_spec(spec)
spec.loader.exec_module(update)


def docx():
    out = io.BytesIO()
    xml = (f'<w:document xmlns:w="{update.W}"><w:body>'
           '<w:p><w:r><w:t>Texto previo</w:t></w:r></w:p>'
           '<w:sectPr/></w:body></w:document>')
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("word/document.xml", xml)
        archive.writestr("word/styles.xml", "estilos anteriores")
    return out.getvalue()


class UpdateTests(unittest.TestCase):
    def test_docx_append_preserves_other_parts_and_is_idempotent(self):
        original = docx()
        marker = "[DOCUMENTADOR-PR equipo/repo#42]"
        updated, changed = update.append_docx(original, marker, [marker, "Línea <&>"])
        self.assertTrue(changed)
        with zipfile.ZipFile(io.BytesIO(updated)) as archive:
            xml = archive.read("word/document.xml").decode()
            self.assertIn("Texto previo", xml)
            self.assertIn("Línea &lt;&amp;&gt;", xml)
            self.assertLess(xml.index(marker), xml.index("<w:sectPr"))
            self.assertEqual(archive.read("word/styles.xml"), b"estilos anteriores")
        second, changed = update.append_docx(updated, marker, [marker])
        self.assertFalse(changed)
        self.assertEqual(second, updated)

    def test_invalid_docx(self):
        with self.assertRaises(ValueError):
            update.append_docx(b"not a zip", "marker", ["marker"])

    def test_unmerged_pr_is_rejected(self):
        with patch.object(update, "github", return_value={"merged_at": None}):
            with self.assertRaisesRegex(ValueError, "no está fusionada"):
                update.collect_pr("owner/repo", "1")

    def test_classification(self):
        self.assertEqual(update.area("blocks/hero/hero.js", "EDS"), "Bloque EDS: hero")
        self.assertEqual(update.area("core/src/App.java", "AEM"), "Código Java")

    def test_security_review_uses_added_lines_without_exposing_secrets(self):
        secret = "AKIA" + "A" * 16
        files = [
            {"filename": "hero.js", "patch": f'+element.innerHTML = input;\n+const key = "{secret}";\n-doGet(request)'},
            {"filename": "sin-parche.java"},
        ]
        marker, lines = update.make_lines("org/repo", "1", {}, files, False, "EDS")
        data, _ = update.append_docx(docx(), marker, lines)
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            report = archive.read("word/document.xml").decode()
        self.assertIn("Cobertura: 1 de 2", report)
        self.assertIn("XSS: indicio que requiere revisión manual en hero.js", report)
        self.assertIn("Secretos expuestos: indicio que requiere revisión manual en hero.js", report)
        self.assertIn("CSRF: no verificable", report)
        self.assertNotIn(secret, report)

    @patch.dict(update.os.environ, {"ONEDRIVE_DRIVE_ID": "drive", "ONEDRIVE_ITEM_ID": "item"})
    def test_existing_marker_does_not_upload(self):
        original, _ = update.append_docx(docx(), "[PR 42]", ["[PR 42]"])
        def fake_request(url, method="GET", headers=None, data=None):
            if "?$select" in url:
                return 200, json.dumps({"file": {}, "name": "historial.docx", "eTag": "v1", "size": len(original)}).encode()
            if url.endswith("/items/item"):
                return 200, json.dumps({"@microsoft.graph.downloadUrl": "https://download.example/file"}).encode()
            if url == "https://download.example/file":
                return 200, original
            self.fail("No debe crearse una sesión de carga")
        with patch.object(update, "request", side_effect=fake_request):
            update.update_onedrive("token", "[PR 42]", ["[PR 42]"])

    @patch.dict(update.os.environ, {"ONEDRIVE_DRIVE_ID": "drive", "ONEDRIVE_ITEM_ID": "item"})
    def test_version_conflict_does_not_upload(self):
        original = docx()
        def fake_request(url, method="GET", headers=None, data=None):
            if "?$select" in url:
                return 200, json.dumps({"file": {}, "name": "historial.docx", "eTag": "v1", "size": len(original)}).encode()
            if url.endswith("/items/item"):
                return 200, json.dumps({"@microsoft.graph.downloadUrl": "https://download.example/file"}).encode()
            if url == "https://download.example/file":
                return 200, original
            if url.endswith("/createUploadSession"):
                self.assertEqual(headers["If-Match"], "v1")
                raise RuntimeError("Servicio remoto rechazó la solicitud: HTTP 412")
            self.fail("No debe subirse el documento")
        with patch.object(update, "request", side_effect=fake_request):
            with self.assertRaisesRegex(RuntimeError, "HTTP 412"):
                update.update_onedrive("token", "[PR 42]", ["[PR 42]"])

    @patch.dict(update.os.environ, {"ONEDRIVE_DRIVE_ID": "drive", "ONEDRIVE_ITEM_ID": "item"})
    def test_graph_upload_etag_and_idempotency(self):
        original = docx()
        calls = []
        def fake_request(url, method="GET", headers=None, data=None):
            calls.append((url, method, headers, data))
            if "?$select" in url:
                return 200, json.dumps({"file": {}, "name": "historial.docx", "eTag": "version1", "size": len(original)}).encode()
            if url.endswith("/items/item"):
                return 200, json.dumps({"@microsoft.graph.downloadUrl": "https://download.example/file"}).encode()
            if url == "https://download.example/file":
                return 200, original
            if url.endswith("/createUploadSession"):
                self.assertEqual(headers["If-Match"], "version1")
                return 200, json.dumps({"uploadUrl": "https://upload.example/session"}).encode()
            if url == "https://upload.example/session":
                self.assertNotIn("Authorization", headers)
                self.assertTrue(headers["Content-Range"].startswith("bytes 0-"))
                return 201, b"{}"
            self.fail(f"Solicitud inesperada: {url}")
        with patch.object(update, "request", side_effect=fake_request):
            update.update_onedrive("token", "[PR 42]", ["[PR 42]"])
        self.assertTrue(any(call[1] == "PUT" for call in calls))


if __name__ == "__main__":
    unittest.main()
