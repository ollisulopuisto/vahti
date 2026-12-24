"""Programs Vahti doesn't ship run without Vahti's macOS permissions. Needs macOS; VAHTI_TEST_APP also checks a built app."""

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
# Who macOS holds answerable for this process: that program's privacy permissions are the ones it gets.
WHO = (
    "import ctypes, json, os, sys; who = ctypes.CDLL(None).responsibility_get_pid_responsible_for_pid; "
    "print(json.dumps([os.getpid(), who(os.getpid()), sys.stdin.read(), os.environ.get('MARK')]))"
)


@unittest.skipUnless(sys.platform == "darwin", "requires macOS")
class DisclaimTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.folder = tempfile.TemporaryDirectory(prefix="vahti disclaim ")
        cls.helper = Path(cls.folder.name) / "disclaim"
        subprocess.run(["xcrun", "clang", "-O2", "-Wall", "-Werror", str(ROOT / "app/helpers/disclaim.c"), "-o", str(cls.helper)], check=True)

    @classmethod
    def tearDownClass(cls):
        cls.folder.cleanup()

    def ask(self, *before):
        child = subprocess.Popen([*before, sys.executable, "-c", WHO], stdin=subprocess.PIPE, stdout=subprocess.PIPE, env={**os.environ, "MARK": "kept"})
        out, _ = child.communicate(b"input", timeout=30)
        self.assertEqual(child.returncode, 0)
        pid, responsible, text, mark = json.loads(out)
        self.assertEqual((pid, text, mark), (child.pid, "input", "kept"))
        return pid, responsible

    def test_the_program_answers_for_itself(self):
        pid, responsible = self.ask()
        self.assertNotEqual(responsible, pid, "without the helper the parent's app answers, or this test proves nothing")
        pid, responsible = self.ask(str(self.helper))
        self.assertEqual(responsible, pid)

    def test_exit_codes_pass_and_a_missing_program_fails(self):
        run = lambda *a: subprocess.run([str(self.helper), *a], stderr=subprocess.DEVNULL, timeout=30).returncode
        self.assertEqual(run("/bin/sh", "-c", "exit 7"), 7)
        self.assertEqual(run("/nonexistent/program"), 126)
        self.assertEqual(run("relative"), 126)
        self.assertEqual(run(), 126)

    @unittest.skipUnless(os.environ.get("VAHTI_TEST_APP"), "no built app given")
    def test_the_built_app_starts_other_programs_that_way(self):
        resources = Path(os.environ["VAHTI_TEST_APP"]).resolve() / "Contents/Resources"
        script = (
            f"const c = await import({json.dumps((resources / 'daemon/lib/child-process.mjs').as_uri())});"
            f"const args = ['-c', {json.dumps(WHO)}], python = {json.dumps(sys.executable)};"
            "const plain = JSON.parse(c.execFileSync(python, args, { input: '' }));"
            "const p = c.managedSpawn(python, args, { stdio: ['ignore', 'pipe', 'inherit'] });"
            "let out = ''; for await (const x of p.stdout) out += x;"
            "console.log(JSON.stringify([plain, JSON.parse(out)]))"
        )
        out = subprocess.run([str(resources / "runtime/node"), "--input-type=module", "-e", script], check=True, capture_output=True, timeout=60).stdout
        for pid, responsible, *_ in json.loads(out):
            self.assertEqual(responsible, pid)


if __name__ == "__main__":
    unittest.main()
