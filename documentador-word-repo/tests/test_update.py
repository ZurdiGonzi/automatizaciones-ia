import importlib.util
import io
import unittest
from pathlib import Path
from unittest.mock import patch
import xml.etree.ElementTree as ET
import zipfile

script = Path(__file__).resolve().parents[1] / ".github/word-repo/update.py"
spec = importlib.util.spec_from_file_location("word_repo_update", script)
update = importlib.util.module_from_spec(spec)
spec.loader.exec_module(update)


def text_nodes(data):
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        root = ET.fromstring(archive.read("word/document.xml"))
        return [node.text or "" for node in root.iter(f"{{{update.W}}}t")]


class WordRepoTests(unittest.TestCase):
    def test_new_document_accumulates_entries_and_avoids_duplicates(self):
        first, changed = update.append_docx(update.empty_docx(), "[PR 1]", ["[PR 1]", "Primer cambio"])
        self.assertTrue(changed)
        second, changed = update.append_docx(first, "[PR 2]", ["[PR 2]", "Segundo cambio"])
        self.assertTrue(changed)
        self.assertEqual(text_nodes(second), ["[PR 1]", "Primer cambio", "[PR 2]", "Segundo cambio"])
        repeated, changed = update.append_docx(second, "[PR 1]", ["[PR 1]", "Otro"])
        self.assertFalse(changed)
        self.assertEqual(repeated, second)

    def test_preserves_existing_parts_and_escapes_text(self):
        original = update.empty_docx()
        output = io.BytesIO()
        with zipfile.ZipFile(io.BytesIO(original)) as source, zipfile.ZipFile(output, "w") as target:
            for info in source.infolist():
                target.writestr(info, source.read(info))
            target.writestr("word/styles.xml", b"estilos previos")
        result, changed = update.append_docx(output.getvalue(), "[PR 1]", ["[PR 1]", "Color <rojo> & azul"])
        self.assertTrue(changed)
        self.assertIn("Color <rojo> & azul", text_nodes(result))
        with zipfile.ZipFile(io.BytesIO(result)) as archive:
            self.assertEqual(archive.read("word/styles.xml"), b"estilos previos")

    def test_invalid_document_rejected(self):
        with self.assertRaises(ValueError):
            update.append_docx(b"no es un docx", "[PR]", ["[PR]"])

    def test_unmerged_or_wrong_branch_rejected(self):
        for pr in ({"merged_at": None, "base": {"ref": "main"}},
                   {"merged_at": "2026-01-01", "base": {"ref": "feature"}}):
            with self.subTest(pr=pr), patch.object(update, "github", return_value=pr):
                with self.assertRaises(ValueError):
                    update.collect_pr("org/repo", "1", "main")

    def test_collect_pr_pages_and_classifies_files(self):
        pr = {"merged_at": "2026-01-01", "base": {"ref": "main"}, "title": "Cambio"}
        with patch.object(update, "github", side_effect=[pr, [{"filename": "blocks/hero/hero.js", "status": "added"}]]):
            result, files, truncated = update.collect_pr("org/repo", "2", "main")
        marker, lines = update.make_lines("org/repo", "2", result, files, truncated, "EDS")
        self.assertEqual(marker, "[DOCUMENTADOR-PR org/repo#2]")
        self.assertTrue(any("Bloque: hero" in line for line in lines))
        self.assertFalse(truncated)


if __name__ == "__main__":
    unittest.main()
