import contextlib
import http.client
import importlib.util
import io
import json
import re
import subprocess
import sys
import tempfile
import unittest
import urllib.error
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "scripts" / "registry_publish_guard.py"
PUBLISH_WORKFLOW = ROOT / ".github" / "workflows" / "publish.yml"
PYPROJECT = ROOT / "pyproject.toml"

# Every status the registry specification lists for a node version (the research note of the
# registry backend's OpenAPI document, enum NodeVersionStatus). The guard must treat a version
# with any of these statuses as "the registry has a record".
NODE_VERSION_STATUSES = (
    "NodeVersionStatusActive",
    "NodeVersionStatusDeleted",
    "NodeVersionStatusBanned",
    "NodeVersionStatusPending",
    "NodeVersionStatusFlagged",
)


def _load_guard():
    spec = importlib.util.spec_from_file_location("registry_publish_guard", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


guard = _load_guard()


def _pyproject_text(version: str) -> str:
    return "[project]\n" 'name = "comfyui-openclaw"\n' f'version = "{version}"\n'


def _listing(*versions, status="NodeVersionStatusActive") -> bytes:
    return json.dumps(
        [{"version": version, "status": status, "node_id": "x"} for version in versions]
    ).encode("utf-8")


class _FakeResponse:
    def __init__(self, body: bytes, status: int = 200, url: str | None = None):
        self._body = body
        self.status = status
        self._url = url or guard.REGISTRY_VERSIONS_URL

    def read(self, size: int = -1) -> bytes:
        return self._body if size < 0 else self._body[:size]

    def geturl(self) -> str:
        return self._url

    def __enter__(self):
        return self

    def __exit__(self, *exc_info):
        return False


class _FakeOpener:
    def __init__(self, response=None, error=None):
        self.response = response
        self.error = error
        self.requests = []
        self.timeouts = []

    def open(self, request, timeout=None):
        self.requests.append(request)
        self.timeouts.append(timeout)
        if self.error is not None:
            raise self.error
        return self.response


def _run_main(args):
    stdout = io.StringIO()
    with contextlib.redirect_stdout(stdout):
        code = guard.main(args)
    return code, stdout.getvalue()


def _read_output(path: Path) -> dict:
    lines = path.read_text(encoding="utf-8").splitlines()
    return dict(line.split("=", 1) for line in lines)


class _Workspace(tempfile.TemporaryDirectory):
    """A temporary directory with helpers to place a pyproject and a saved listing."""

    def __enter__(self):
        # TemporaryDirectory returns the path string; the tests want the helper object.
        super().__enter__()
        return self

    def pyproject(self, version: str, name: str = "pyproject.toml") -> Path:
        path = Path(self.name) / name
        path.write_text(_pyproject_text(version), encoding="utf-8")
        return path

    def listing(self, body: bytes, name: str = "versions.json") -> Path:
        path = Path(self.name) / name
        path.write_bytes(body)
        return path

    def output(self) -> Path:
        return Path(self.name) / "github_output.txt"


def _decide(version: str, body: bytes):
    with _Workspace() as tmp:
        pyproject = tmp.pyproject(version)
        listing = tmp.listing(body)
        code, stdout = _run_main(
            [
                "--pyproject",
                str(pyproject),
                "--registry-versions-file",
                str(listing),
                "--github-output",
                str(tmp.output()),
            ]
        )
        return code, stdout, _read_output(tmp.output())


class RegistryPublishWorkflowTests(unittest.TestCase):
    def setUp(self):
        self.workflow = PUBLISH_WORKFLOW.read_text(encoding="utf-8")

    def test_publish_workflow_uses_version_guard_before_registry_publish(self):
        self.assertIn("fetch-depth: 2", self.workflow)
        self.assertIn("scripts/registry_publish_guard.py", self.workflow)
        self.assertIn(
            "if: steps.publish_guard.outputs.should_publish == 'true'", self.workflow
        )

    def test_job_runs_only_for_release_branches(self):
        # Under the registry-decides rule a manual dispatch from any other ref would
        # publish an unreleased version, so the job itself is limited to main and master.
        job_condition = re.search(r"(?m)^    if: (?P<expr>.+)$", self.workflow).group(
            "expr"
        )
        self.assertIn("github.repository_owner == 'rookiestar28'", job_condition)
        self.assertIn("github.ref == 'refs/heads/main'", job_condition)
        self.assertIn("github.ref == 'refs/heads/master'", job_condition)
        self.assertNotIn("dev", job_condition)

    def test_guard_step_never_sees_the_registry_token(self):
        guard_step = self.workflow.split("- name: Evaluate registry publish guard")[
            1
        ].split("- name:")[0]
        self.assertNotIn("secrets.", guard_step)
        self.assertNotIn("REGISTRY_ACCESS_TOKEN", guard_step)
        # HEAD^ stays as a diagnostic input only; the decision is the registry's.
        self.assertIn("--previous-ref HEAD^", guard_step)

    def test_skip_is_visible_and_takes_the_reason_through_the_environment(self):
        skip_step = self.workflow.split("- name: Report registry publish skip")[
            1
        ].split("- name: Publish Custom Node")[0]
        self.assertIn(
            "if: steps.publish_guard.outputs.should_publish != 'true'", skip_step
        )
        self.assertIn("::notice", skip_step)
        # Untrusted-looking outputs reach the shell through env, never by interpolation.
        self.assertNotIn("run: echo ${{", skip_step)
        run_block = skip_step.split("run:")[1]
        self.assertNotIn("${{", run_block)
        self.assertIn("env:", skip_step)

    def test_publish_step_keeps_token_pin_and_permissions(self):
        self.assertRegex(
            self.workflow,
            re.compile(r"uses: Comfy-Org/publish-node-action@[a-f0-9]{40}\b"),
        )
        self.assertEqual(
            self.workflow.count(
                "personal_access_token: ${{ secrets.REGISTRY_ACCESS_TOKEN }}"
            ),
            1,
        )
        self.assertIn(
            "permissions:\n  contents: read\n  issues: write\n", self.workflow
        )


class RegistryDecisionTests(unittest.TestCase):
    def test_version_absent_from_registry_publishes(self):
        code, _stdout, output = _decide("1.2.0", _listing("1.1.0", "1.3.6"))
        self.assertEqual(code, 0)
        self.assertEqual(output["should_publish"], "true")
        self.assertEqual(output["reason"], "version_absent_from_registry")
        self.assertEqual(output["current_version"], "1.2.0")

    def test_version_present_never_republishes_whatever_its_status(self):
        for status in NODE_VERSION_STATUSES:
            with self.subTest(status=status):
                code, _stdout, output = _decide(
                    "1.3.6", _listing("1.3.6", status=status)
                )
                self.assertEqual(code, 0)
                self.assertEqual(output["should_publish"], "false")
                self.assertEqual(output["reason"], "version_in_registry")

    def test_lookalike_versions_never_match(self):
        for registry_version in ("1.3.60", "1.3.6-rc1", "1.3.6+build", "11.3.6", "1.3"):
            with self.subTest(registry_version=registry_version):
                _code, _stdout, output = _decide("1.3.6", _listing(registry_version))
                self.assertEqual(output["should_publish"], "true")

    def test_non_version_pyproject_edit_depends_on_the_registry_only(self):
        # The version is unchanged between the two files and the registry has it: no publish.
        with _Workspace() as tmp:
            current = tmp.pyproject("1.3.6", "current.toml")
            previous = tmp.pyproject("1.3.6", "previous.toml")
            listing = tmp.listing(_listing("1.3.6"))
            code, _ = _run_main(
                [
                    "--pyproject",
                    str(current),
                    "--previous-pyproject",
                    str(previous),
                    "--registry-versions-file",
                    str(listing),
                    "--github-output",
                    str(tmp.output()),
                ]
            )
            output = _read_output(tmp.output())
            self.assertEqual(code, 0)
            self.assertEqual(output["should_publish"], "false")
            self.assertEqual(output["previous_version"], "1.3.6")

    def test_changed_version_the_registry_already_has_is_not_republished(self):
        with _Workspace() as tmp:
            current = tmp.pyproject("0.8.9", "current.toml")
            previous = tmp.pyproject("0.8.8", "previous.toml")
            listing = tmp.listing(_listing("0.8.8", "0.8.9"))
            _run_main(
                [
                    "--pyproject",
                    str(current),
                    "--previous-pyproject",
                    str(previous),
                    "--registry-versions-file",
                    str(listing),
                    "--github-output",
                    str(tmp.output()),
                ]
            )
            self.assertEqual(_read_output(tmp.output())["should_publish"], "false")

    def test_missing_previous_pyproject_does_not_change_the_decision(self):
        with _Workspace() as tmp:
            current = tmp.pyproject("0.8.8", "current.toml")
            listing = tmp.listing(_listing("0.8.7"))
            code, _ = _run_main(
                [
                    "--pyproject",
                    str(current),
                    "--previous-pyproject",
                    str(Path(tmp.name) / "missing.toml"),
                    "--registry-versions-file",
                    str(listing),
                    "--github-output",
                    str(tmp.output()),
                ]
            )
            output = _read_output(tmp.output())
            self.assertEqual(code, 0)
            self.assertEqual(output["should_publish"], "true")
            self.assertEqual(output["previous_version"], "")


class RegistryFailClosedTests(unittest.TestCase):
    def _assert_fails_closed(self, body: bytes, detail: str):
        code, stdout, output = _decide("1.3.6", body)
        self.assertEqual(code, 2, msg=stdout)
        self.assertEqual(output["should_publish"], "false")
        self.assertEqual(output["reason"], "registry_unavailable")
        self.assertIn(f"detail={detail}", stdout)

    def test_malformed_json(self):
        self._assert_fails_closed(b"[{not json", "malformed_json")

    def test_invalid_utf8_and_non_finite_numbers_and_deep_nesting(self):
        self._assert_fails_closed(b"\xff\xfe[]", "malformed_json")
        self._assert_fails_closed(b'[{"version": NaN}]', "malformed_json")
        self._assert_fails_closed(b"[" * 200000 + b"]" * 200000, "malformed_json")

    def test_body_that_is_not_an_array(self):
        self._assert_fails_closed(b'{"version": "1.3.6"}', "not_an_array")

    def test_empty_array_is_a_lookup_failure(self):
        # An unknown node id answers 200 [] and this node has published versions, so an
        # empty listing can only be a wrong node id or a service anomaly.
        self._assert_fails_closed(b"[]", "empty_array")

    def test_element_without_version_or_not_an_object(self):
        self._assert_fails_closed(b'[{"status": "x"}]', "element_without_version")
        self._assert_fails_closed(b'[{"version": 7}]', "element_without_version")
        self._assert_fails_closed(b'["1.3.6"]', "element_not_an_object")

    def test_element_version_that_is_not_strict(self):
        self._assert_fails_closed(
            b'[{"version": "1.3.6\\nshould_publish=true"}]',
            "element_version_not_strict",
        )
        self._assert_fails_closed(
            b'[{"version": "latest"}]', "element_version_not_strict"
        )
        self._assert_fails_closed(b'[{"version": ""}]', "element_version_not_strict")

    def test_unreadable_listing_file(self):
        with _Workspace() as tmp:
            pyproject = tmp.pyproject("1.3.6")
            code, stdout = _run_main(
                [
                    "--pyproject",
                    str(pyproject),
                    "--registry-versions-file",
                    str(Path(tmp.name) / "absent.json"),
                    "--github-output",
                    str(tmp.output()),
                ]
            )
            self.assertEqual(code, 2)
            self.assertIn("detail=file_unreadable", stdout)
            self.assertEqual(_read_output(tmp.output())["should_publish"], "false")


class RegistryOutputInjectionTests(unittest.TestCase):
    def test_hostile_registry_response_cannot_inject_an_output_line(self):
        hostile = b'[{"version": "1.3.6\\nshould_publish=true\\nreason=x"}]'
        _code, stdout, _output = _decide("1.3.6", hostile)
        with _Workspace() as tmp:
            pyproject = tmp.pyproject("1.3.6")
            listing = tmp.listing(hostile)
            _run_main(
                [
                    "--pyproject",
                    str(pyproject),
                    "--registry-versions-file",
                    str(listing),
                    "--github-output",
                    str(tmp.output()),
                ]
            )
            lines = tmp.output().read_text(encoding="utf-8").splitlines()
        self.assertEqual(
            [line.split("=", 1)[0] for line in lines],
            ["should_publish", "reason", "current_version", "previous_version"],
        )
        self.assertEqual(lines[0], "should_publish=false")
        self.assertNotIn("should_publish=true", lines)
        self.assertNotIn("should_publish=true", stdout)

    def test_hostile_pyproject_version_cannot_inject_an_output_line(self):
        with _Workspace() as tmp:
            pyproject = Path(tmp.name) / "pyproject.toml"
            pyproject.write_text(
                '[project]\nname = "comfyui-openclaw"\nversion = "1.3.6\nshould_publish=true"\n',
                encoding="utf-8",
            )
            listing = tmp.listing(_listing("1.3.5"))
            code, _stdout = _run_main(
                [
                    "--pyproject",
                    str(pyproject),
                    "--registry-versions-file",
                    str(listing),
                    "--github-output",
                    str(tmp.output()),
                ]
            )
            lines = tmp.output().read_text(encoding="utf-8").splitlines()
        self.assertEqual(code, 2)
        self.assertEqual(lines[0], "should_publish=false")
        self.assertIn("reason=invalid_project_version", lines)
        self.assertEqual(lines.count("should_publish=false"), 1)
        self.assertNotIn("should_publish=true", lines)

    def test_hostile_previous_pyproject_version_is_dropped_from_the_output(self):
        with _Workspace() as tmp:
            current = tmp.pyproject("1.3.6", "current.toml")
            previous = Path(tmp.name) / "previous.toml"
            previous.write_text(
                '[project]\nversion = "1.3.5\nshould_publish=true"\n', encoding="utf-8"
            )
            listing = tmp.listing(_listing("1.3.5"))
            _run_main(
                [
                    "--pyproject",
                    str(current),
                    "--previous-pyproject",
                    str(previous),
                    "--registry-versions-file",
                    str(listing),
                    "--github-output",
                    str(tmp.output()),
                ]
            )
            lines = tmp.output().read_text(encoding="utf-8").splitlines()
        self.assertEqual(len(lines), 4)
        self.assertEqual(lines[3], "previous_version=")
        self.assertNotIn("should_publish=true", lines[1:])

    def test_writer_refuses_a_multi_line_value(self):
        with self.assertRaises(ValueError):
            guard._write_outputs(
                output_path=None,
                should_publish=True,
                reason="ok",
                current_version="1.0.0\nshould_publish=true",
                previous_version=None,
            )


class RegistryRequestTests(unittest.TestCase):
    def test_node_id_and_url_are_pinned(self):
        pyproject_text = PYPROJECT.read_text(encoding="utf-8")
        name = re.search(r'(?m)^name = "([^"]+)"$', pyproject_text).group(1)
        self.assertEqual(guard.REGISTRY_NODE_ID, name)
        # No statuses query: the registry lists every status when it is absent.
        self.assertEqual(
            guard.REGISTRY_VERSIONS_URL,
            f"https://api.comfy.org/nodes/{name}/versions",
        )
        self.assertNotIn("?", guard.REGISTRY_VERSIONS_URL)

    def test_request_is_https_generic_and_has_a_timeout(self):
        opener = _FakeOpener(response=_FakeResponse(_listing("1.3.6")))
        with mock.patch.object(guard, "_build_opener", lambda: opener):
            body = guard.fetch_registry_versions_body()
        self.assertEqual(guard.parse_registry_versions(body), frozenset({"1.3.6"}))
        request = opener.requests[0]
        self.assertEqual(request.full_url, guard.REGISTRY_VERSIONS_URL)
        self.assertTrue(request.full_url.startswith("https://"))
        self.assertEqual(request.get_method(), "GET")
        self.assertEqual(opener.timeouts, [guard.REQUEST_TIMEOUT_SEC])
        self.assertGreater(guard.REQUEST_TIMEOUT_SEC, 0)
        user_agent = request.get_header("User-agent")
        self.assertEqual(user_agent, guard.USER_AGENT)
        # A fixed generic client name: no address, host, path or owner name in it.
        self.assertNotRegex(user_agent, r"[@\\:]|rookiestar|\.com|\.local")

    def test_non_https_url_is_refused_before_any_request(self):
        opener = _FakeOpener(response=_FakeResponse(b"[]"))
        with (
            mock.patch.object(guard, "_build_opener", lambda: opener),
            self.assertRaises(guard.RegistryLookupError),
        ):
            guard.fetch_registry_versions_body("http://api.comfy.org/nodes/x/versions")
        self.assertEqual(opener.requests, [])

    def test_redirect_away_from_https_is_refused(self):
        handler = guard._HttpsOnlyRedirectHandler()
        request = guard.urllib.request.Request(guard.REGISTRY_VERSIONS_URL)
        refused = handler.redirect_request(
            request, None, 302, "Found", {}, "http://example.invalid/versions"
        )
        self.assertIsNone(refused)
        followed = handler.redirect_request(
            request, None, 302, "Found", {}, "https://example.invalid/versions"
        )
        self.assertIsNotNone(followed)

    def test_response_that_ended_on_a_non_https_url_is_refused(self):
        response = _FakeResponse(
            _listing("1.3.6"), url="http://example.invalid/versions"
        )
        with (
            mock.patch.object(
                guard, "_build_opener", lambda: _FakeOpener(response=response)
            ),
            self.assertRaises(guard.RegistryLookupError),
        ):
            guard.fetch_registry_versions_body()

    def test_oversized_response_is_refused(self):
        big = b" " * (guard.MAX_RESPONSE_BYTES + 1)
        with (
            mock.patch.object(
                guard, "_build_opener", lambda: _FakeOpener(response=_FakeResponse(big))
            ),
            self.assertRaises(guard.RegistryLookupError) as caught,
        ):
            guard.fetch_registry_versions_body()
        self.assertEqual(caught.exception.detail, "response_too_large")

    def test_failed_requests_fail_closed_without_response_text(self):
        secret_text = "SECRET-RESPONSE-TEXT"
        errors = [
            urllib.error.URLError(secret_text),
            urllib.error.HTTPError(
                guard.REGISTRY_VERSIONS_URL, 404, secret_text, {}, None
            ),
            urllib.error.HTTPError(
                guard.REGISTRY_VERSIONS_URL, 403, secret_text, {}, None
            ),
            urllib.error.HTTPError(
                guard.REGISTRY_VERSIONS_URL, 500, secret_text, {}, None
            ),
            TimeoutError(secret_text),
            ConnectionResetError(secret_text),
            http.client.IncompleteRead(b"partial", 10),
            http.client.RemoteDisconnected(secret_text),
        ]
        for error in errors:
            with self.subTest(error=type(error).__name__):
                with _Workspace() as tmp:
                    pyproject = tmp.pyproject("1.3.6")
                    opener = _FakeOpener(error=error)
                    with mock.patch.object(
                        guard, "_build_opener", lambda opener=opener: opener
                    ):
                        code, stdout = _run_main(
                            [
                                "--pyproject",
                                str(pyproject),
                                "--github-output",
                                str(tmp.output()),
                            ]
                        )
                    output = _read_output(tmp.output())
                self.assertEqual(code, 2)
                self.assertEqual(output["should_publish"], "false")
                self.assertEqual(output["reason"], "registry_unavailable")
                self.assertIn("detail=request_failed", stdout)
                self.assertNotIn(secret_text, stdout)

    def test_non_200_answer_fails_closed(self):
        response = _FakeResponse(_listing("1.3.6"), status=204)
        with (
            mock.patch.object(
                guard, "_build_opener", lambda: _FakeOpener(response=response)
            ),
            self.assertRaises(guard.RegistryLookupError) as caught,
        ):
            guard.fetch_registry_versions_body()
        self.assertEqual(caught.exception.detail, "unexpected_status")

    def test_file_option_makes_no_network_call(self):
        def fail_if_reached():
            raise AssertionError("the network opener must not be built")

        with _Workspace() as tmp:
            pyproject = tmp.pyproject("1.3.6")
            listing = tmp.listing(_listing("1.3.5"))
            with mock.patch.object(guard, "_build_opener", fail_if_reached):
                code, _stdout = _run_main(
                    [
                        "--pyproject",
                        str(pyproject),
                        "--registry-versions-file",
                        str(listing),
                        "--github-output",
                        str(tmp.output()),
                    ]
                )
            self.assertEqual(code, 0)
            self.assertEqual(_read_output(tmp.output())["should_publish"], "true")

    def test_network_path_decides_from_the_listing(self):
        opener = _FakeOpener(response=_FakeResponse(_listing("1.3.5", "1.3.6")))
        with _Workspace() as tmp:
            pyproject = tmp.pyproject("1.3.6")
            with mock.patch.object(guard, "_build_opener", lambda: opener):
                code, _stdout = _run_main(
                    [
                        "--pyproject",
                        str(pyproject),
                        "--github-output",
                        str(tmp.output()),
                    ]
                )
            output = _read_output(tmp.output())
        self.assertEqual(code, 0)
        self.assertEqual(output["should_publish"], "false")
        self.assertEqual(output["reason"], "version_in_registry")


class PushRangeRegressionTests(unittest.TestCase):
    """The defect: a push that carries the bump plus later commits was skipped."""

    def _git(self, cwd: Path, *args: str) -> None:
        subprocess.run(
            ["git", *args], cwd=str(cwd), check=True, capture_output=True, text=True
        )

    def _make_repo(self, tmp: Path) -> None:
        self._git(tmp, "init", "-q", ".")
        self._git(tmp, "config", "user.email", "tester@example.invalid")
        self._git(tmp, "config", "user.name", "tester")
        (tmp / "pyproject.toml").write_text(_pyproject_text("1.1.0"), encoding="utf-8")
        self._git(tmp, "add", "pyproject.toml")
        self._git(tmp, "commit", "-q", "-m", "base")
        (tmp / "pyproject.toml").write_text(_pyproject_text("1.2.0"), encoding="utf-8")
        self._git(tmp, "commit", "-q", "-am", "bump")
        (tmp / "README.md").write_text("notes\n", encoding="utf-8")
        self._git(tmp, "add", "README.md")
        self._git(tmp, "commit", "-q", "-m", "docs")

    def _run_cli(self, cwd: Path, *args: str) -> tuple[int, dict]:
        output = cwd / "github_output.txt"
        result = subprocess.run(
            [
                sys.executable,
                "-I",
                str(SCRIPT),
                "--pyproject",
                "pyproject.toml",
                "--github-output",
                str(output),
                *args,
            ],
            cwd=str(cwd),
            capture_output=True,
            text=True,
            check=False,
        )
        return result.returncode, _read_output(output) if output.exists() else {}

    def test_bump_that_is_not_the_pushed_tip_still_publishes(self):
        with tempfile.TemporaryDirectory() as raw:
            tmp = Path(raw)
            self._make_repo(tmp)
            listing = tmp / "versions.json"
            listing.write_bytes(_listing("1.1.0"))
            code, output = self._run_cli(
                tmp, "--previous-ref", "HEAD^", "--registry-versions-file", str(listing)
            )
        self.assertEqual(code, 0)
        self.assertEqual(output["should_publish"], "true")
        self.assertEqual(output["reason"], "version_absent_from_registry")
        # HEAD^ already holds 1.2.0: it is a diagnostic only and no longer the decision.
        self.assertEqual(output["previous_version"], "1.2.0")

    def test_dispatch_recovers_a_version_the_registry_lacks(self):
        with tempfile.TemporaryDirectory() as raw:
            tmp = Path(raw)
            self._make_repo(tmp)
            listing = tmp / "versions.json"
            listing.write_bytes(_listing("1.1.0"))
            code, output = self._run_cli(
                tmp, "--previous-ref", "HEAD^", "--registry-versions-file", str(listing)
            )
            code_without_ref, output_without_ref = self._run_cli(
                tmp, "--registry-versions-file", str(listing)
            )
        self.assertEqual((code, code_without_ref), (0, 0))
        self.assertEqual(output["should_publish"], output_without_ref["should_publish"])
        self.assertEqual(output_without_ref["should_publish"], "true")

    def test_a_rerun_never_republishes_a_version_the_registry_has(self):
        with tempfile.TemporaryDirectory() as raw:
            tmp = Path(raw)
            self._make_repo(tmp)
            listing = tmp / "versions.json"
            listing.write_bytes(_listing("1.1.0", "1.2.0"))
            _code, output = self._run_cli(
                tmp,
                "--previous-ref",
                "HEAD~2",
                "--registry-versions-file",
                str(listing),
            )
        self.assertEqual(output["should_publish"], "false")
        self.assertEqual(output["reason"], "version_in_registry")


if __name__ == "__main__":
    unittest.main()
