import io
import json
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path

from package_adapter.adapter import PACKAGE_ROOT
from package_adapter.cli import _output_path, main
from test_adapter import approved_input


class CliTests(unittest.TestCase):
    def test_output_path_cannot_escape_adapter_outputs(self):
        with self.assertRaisesRegex(ValueError, "under flow-artifacts/package-adapter/outputs"):
            _output_path(str(PACKAGE_ROOT.parent / "outside"), "update-history", "a" * 64)

    def test_cli_builds_package_and_proof_in_owned_output_tree(self):
        output_root = PACKAGE_ROOT / "outputs"
        output_root.mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(dir=output_root) as temp:
            input_path = Path(temp) / "approved-history.json"
            envelope = approved_input()
            input_path.write_text(json.dumps(envelope, ensure_ascii=False), encoding="utf-8")
            stdout = io.StringIO()
            with redirect_stdout(stdout):
                code = main(["--mode", "update-history", "--approved", str(input_path), "--output-dir", temp])
            self.assertEqual(code, 0)
            result = json.loads(stdout.getvalue())
            self.assertEqual(result["status"], "PACKAGE_BUILT_NOT_DEPLOYED")
            self.assertFalse(result["deployed"])
            self.assertEqual(result["requiredUiImportMode"], "Update existing history flow")
            self.assertTrue(Path(result["packagePath"]).is_file())
            self.assertTrue(Path(result["proofPath"]).is_file())


if __name__ == "__main__":
    unittest.main()
