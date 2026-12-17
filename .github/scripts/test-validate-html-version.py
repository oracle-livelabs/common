#!/usr/bin/env python3

from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
import sys
import unittest


SCRIPT = Path(__file__).with_name("validate-html-version.py")
SPEC = spec_from_file_location("validate_html_version", SCRIPT)
MODULE = module_from_spec(SPEC)
sys.modules[SPEC.name] = MODULE
SPEC.loader.exec_module(MODULE)


VALID_DOCUMENT = """<!DOCTYPE html>
<!--VERSION VERIFICATION - Do not change
    version 26.4
-->
<html lang="en">
<body><main id="module-content"></main></body>
</html>
"""


class ValidateHtmlVersionTests(unittest.TestCase):
    def test_accepts_required_comment(self):
        self.assertEqual([], MODULE.validate_html(VALID_DOCUMENT))

    def test_accepts_crlf_and_utf8_bom(self):
        document = "\ufeff" + VALID_DOCUMENT.replace("\n", "\r\n")
        self.assertEqual([], MODULE.validate_html(document))

    def test_rejects_missing_comment(self):
        document = "<!DOCTYPE html>\n" + VALID_DOCUMENT[VALID_DOCUMENT.index("<html"):]
        self.assertIn("missing the required", MODULE.validate_html(document)[0])

    def test_rejects_wrong_version(self):
        document = VALID_DOCUMENT.replace("version 26.4", "version 26.3")
        self.assertIn("missing the required", MODULE.validate_html(document)[0])

    def test_rejects_changed_protection_text(self):
        document = VALID_DOCUMENT.replace("Do not change", "Version marker")
        self.assertIn("missing the required", MODULE.validate_html(document)[0])

    def test_rejects_comment_after_html_element(self):
        document = VALID_DOCUMENT.replace(
            "<!--VERSION VERIFICATION - Do not change",
            "<html lang=\"en\">\n<!--VERSION VERIFICATION - Do not change",
        )
        self.assertIn("must appear immediately after", MODULE.validate_html(document)[0])

    def test_allows_asset_path_changes_with_a_valid_comment(self):
        document = VALID_DOCUMENT.replace(
            "<body>",
            '<head><link rel="stylesheet" href="/preview/workshop.css">'
            '<script src="/preview/workshop.js"></script></head><body>',
        )
        self.assertEqual([], MODULE.validate_html(document))

    def test_rejects_missing_comment_on_older_launcher(self):
        document = '<!DOCTYPE html><script src="/redwood-hol/js/main.min.js"></script>'
        self.assertIn("missing the required", MODULE.validate_html(document)[0])

    def test_skips_unrelated_index(self):
        document = '<!DOCTYPE html><title>QA portal</title><script src="portal.js"></script>'
        self.assertIsNone(MODULE.validate_html(document))


if __name__ == "__main__":
    unittest.main()
