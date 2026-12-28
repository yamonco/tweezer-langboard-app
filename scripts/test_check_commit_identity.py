import contextlib
import io
import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from check_commit_identity import main


class CommitIdentityTest(unittest.TestCase):
    trusted = "100+fixture@users.noreply.github.com"
    local = "synthetic-builder@station.lan"

    def setUp(self):
        self.sandbox = tempfile.TemporaryDirectory()
        self.addCleanup(self.sandbox.cleanup)
        self.enterContext(contextlib.chdir(self.sandbox.name))
        self.run_git("init", "-q", "-b", "main")
        self.run_git("config", "commit.gpgsign", "false")
        self.run_git("config", "core.hooksPath", "/dev/null")
        self.commit("Legacy local identity", author=self.local)
        self.fork = self.run_git("rev-parse", "HEAD")
        self.commit("An unrelated commit on the destination", author=self.local)
        self.base = self.run_git("rev-parse", "HEAD")
        self.run_git("checkout", "-q", "-b", "change", self.fork)

    @staticmethod
    def run_git(*args, env=None):
        return subprocess.check_output(["git", *args], text=True, env=env).strip()

    def commit(self, message, author=None, committer=None):
        self.run_git(
            "commit",
            "-q",
            "--allow-empty",
            "-m",
            message,
            env={
                **os.environ,
                "GIT_AUTHOR_NAME": "Test Author",
                "GIT_AUTHOR_EMAIL": author or self.trusted,
                "GIT_COMMITTER_NAME": "Test Committer",
                "GIT_COMMITTER_EMAIL": committer or self.trusted,
            },
        )

    def simulate_pull_request(self, body="", event_head=None, event_base=None):
        head = self.run_git("rev-parse", "HEAD")
        self.run_git("checkout", "-q", "main")
        self.run_git(
            "-c",
            "user.name=Merge Fixture",
            "-c",
            f"user.email={self.trusted}",
            "merge",
            "-q",
            "--no-ff",
            "--no-edit",
            head,
        )
        payload = Path("event.json")
        payload.write_text(
            json.dumps(
                {
                    "pull_request": {
                        "base": {"sha": event_base or self.base},
                        "head": {"sha": event_head or head},
                        "body": body,
                    }
                }
            ),
            encoding="utf-8",
        )
        return self.check_event(payload)

    def check_event(self, payload, *args):
        with patch.dict(os.environ, {"GITHUB_EVENT_PATH": str(payload)}):
            with patch("sys.argv", ["check_commit_identity.py", *args]):
                with contextlib.redirect_stderr(io.StringIO()) as diagnostics:
                    status = main()
        self.assertNotIn(self.local, diagnostics.getvalue())
        return status, diagnostics.getvalue()

    def test_excludes_existing_base_history_and_allows_github_and_public_contributor(
        self,
    ):
        self.commit(
            "Changes from a contributor\n\nCo-authored-by: Fixture <fixture@public-domain.org>"
        )
        self.assertEqual(
            self.simulate_pull_request(
                "Thanks @contributor. Tested via pnpm@9, package@latest and package@test."
            ),
            (0, ""),
        )

    def test_reports_bad_author_and_committer_without_addresses(self):
        self.commit(
            "A synthetic local message",
            author=self.local,
            committer="synthetic-builder@localhost",
        )
        status, diagnostics = self.simulate_pull_request()
        self.assertEqual(status, 1)
        self.assertIn("local author identity", diagnostics)
        self.assertIn("local committer identity", diagnostics)
        self.assertNotIn("synthetic-builder", diagnostics)

    def test_reports_coauthor_and_pr_body(self):
        self.commit("Changes\n\nCo-authored-by: Fixture <" + self.local + ">")
        status, diagnostics = self.simulate_pull_request(
            f"Build contact: {self.local}."
        )
        self.assertEqual(status, 1)
        self.assertIn("invalid or local co-author identity", diagnostics)
        self.assertIn("PR description: local email", diagnostics)

    def test_body_only_simple_hostname_and_malformed_trailer(self):
        self.commit("Changes")
        status, diagnostics = self.simulate_pull_request(
            "Bad: <fixture@localhost>\n\nCo-authored-by:\nAnother line <fixture@public-domain.org>"
        )
        self.assertEqual(status, 1)
        self.assertIn(
            "PR description: invalid or local co-author identity", diagnostics
        )
        self.assertIn("PR description: local email", diagnostics)

    def test_checks_side_branch_commits_introduced_by_merge(self):
        self.run_git("checkout", "-q", "-b", "side", self.fork)
        self.commit("Local side branch commit", author=self.local)
        self.run_git("checkout", "-q", "change")
        self.commit("First contribution")
        self.run_git(
            "-c",
            "user.name=Merge Fixture",
            "-c",
            f"user.email={self.trusted}",
            "merge",
            "-q",
            "--no-edit",
            "side",
        )
        status, diagnostics = self.simulate_pull_request()
        self.assertEqual(status, 1)
        self.assertIn("local author identity", diagnostics)

    def test_edited_body_works_without_ref_or_git_checkout(self):
        payload = Path("edited.json")
        payload.write_text(
            json.dumps({"pull_request": {"body": f"Build contact: {self.local}"}}),
            encoding="utf-8",
        )
        with patch("check_commit_identity.git") as git_mock:
            status, diagnostics = self.check_event(payload, "--body-only")
        git_mock.assert_not_called()
        self.assertEqual(status, 1)
        self.assertIn("PR description: local email", diagnostics)

    def test_fails_closed_for_stale_head(self):
        self.commit("Changes")
        status, diagnostics = self.simulate_pull_request(event_head=self.fork)
        self.assertEqual(status, 1)
        self.assertIn("could not verify", diagnostics)

    def test_fails_closed_for_stale_base(self):
        self.commit("Changes")
        status, diagnostics = self.simulate_pull_request(event_base=self.fork)
        self.assertEqual(status, 1)
        self.assertIn("could not verify", diagnostics)


if __name__ == "__main__":
    unittest.main()
