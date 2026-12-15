import os
import shutil
import sys
import tempfile
import unittest
import urllib.error
from io import BytesIO
from pathlib import Path
from unittest.mock import MagicMock, patch

sys.path.append(os.getcwd())

from services.safe_io import (
    PathTraversalError,
    SafeIOHTTPError,
    SSRFError,
    _normalize_host,
    is_private_ip,
    resolve_under_root,
    safe_fetch,
    safe_read_bytes,
    safe_read_text,
    safe_request_json,
    safe_request_text_stream,
    safe_write_text,
    validate_outbound_url,
)
from tests.directory_link_support import (
    assert_outside_repository,
    make_directory_link,
    remove_directory_link,
)


class TestPathSafety(unittest.TestCase):

    def setUp(self):
        self.root = tempfile.mkdtemp()
        os.makedirs(os.path.join(self.root, "subdir"), exist_ok=True)
        with open(os.path.join(self.root, "test.txt"), "w") as f:
            f.write("test content")
        with open(os.path.join(self.root, "subdir", "nested.txt"), "w") as f:
            f.write("nested content")

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def test_resolve_valid_path(self):
        """Test resolving a valid relative path."""
        result = resolve_under_root(self.root, "test.txt")
        self.assertEqual(result, os.path.join(self.root, "test.txt"))

    def test_resolve_nested_path(self):
        """Test resolving a nested path."""
        result = resolve_under_root(self.root, "subdir/nested.txt")
        self.assertTrue(result.endswith("nested.txt"))

    def test_reject_absolute_path(self):
        """Test that absolute paths are rejected."""
        with self.assertRaises(PathTraversalError):
            resolve_under_root(self.root, "/etc/passwd")

    def test_reject_traversal_basic(self):
        """Test that basic traversal is rejected."""
        with self.assertRaises(PathTraversalError):
            resolve_under_root(self.root, "../../../etc/passwd")

    def test_reject_traversal_mixed(self):
        """Test traversal with valid prefix."""
        with self.assertRaises(PathTraversalError):
            resolve_under_root(self.root, "subdir/../../etc/passwd")

    def test_safe_read_text(self):
        """Test safe reading of a file."""
        content = safe_read_text(self.root, "test.txt")
        self.assertEqual(content, "test content")

    def test_safe_read_bytes(self):
        """Test safe reading of a file as bytes."""
        content = safe_read_bytes(self.root, "test.txt")
        self.assertEqual(content, b"test content")

    def test_safe_read_bytes_capped(self):
        """Test that max_bytes actually caps bytes, not chars."""
        content = safe_read_bytes(self.root, "test.txt", max_bytes=4)
        self.assertEqual(len(content), 4)
        self.assertEqual(content, b"test")

    def test_safe_read_traversal_blocked(self):
        """Test that read blocks traversal."""
        with self.assertRaises(PathTraversalError):
            safe_read_text(self.root, "../../../etc/passwd")

    def test_safe_write_text(self):
        """Test safe writing of a file."""
        safe_write_text(self.root, "new_file.txt", "new content")
        content = safe_read_text(self.root, "new_file.txt")
        self.assertEqual(content, "new content")

    def test_safe_write_traversal_blocked(self):
        """Test that write blocks traversal."""
        with self.assertRaises(PathTraversalError):
            safe_write_text(self.root, "../escape.txt", "malicious")

    def test_reject_windows_drive_relative(self):
        """Test that Windows drive-relative paths (C:foo) are rejected."""
        with self.assertRaises(PathTraversalError):
            resolve_under_root(self.root, "C:foo")
        with self.assertRaises(PathTraversalError):
            resolve_under_root(self.root, "D:bar\\baz")

    @unittest.skipUnless(hasattr(os, "symlink"), "Symlinks not supported")
    def test_symlink_escape_blocked(self):
        """Test that symlinks pointing outside root are blocked."""
        # Create a symlink inside root pointing outside
        external_file = tempfile.NamedTemporaryFile(delete=False, suffix=".txt")
        external_file.write(b"secret data")
        external_file.close()

        symlink_path = os.path.join(self.root, "escape_link")
        try:
            os.symlink(external_file.name, symlink_path)
            # Attempting to read through symlink should fail (realpath resolves outside root)
            with self.assertRaises(PathTraversalError):
                safe_read_text(self.root, "escape_link")
        except OSError:
            # Symlink creation may fail on Windows without admin privileges
            self.skipTest("Symlink creation requires elevated privileges")
        finally:
            os.unlink(external_file.name)
            if os.path.exists(symlink_path):
                os.unlink(symlink_path)


class TestPathConfinementPayloads(unittest.TestCase):
    """Effect-based payload coverage for the root-confined path helpers.

    A payload may be refused (PathTraversalError, or ValueError/OSError for values
    the OS cannot represent) or resolved; when it resolves, the result must lie
    under the root. Files that exist next to the root must stay unchanged.
    """

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="openclaw_safe_io_payloads_")
        assert_outside_repository(Path(self.tmp.name))
        self.base = Path(self.tmp.name)
        self.root = self.base / "root"
        self.root.mkdir()
        (self.root / "inside.txt").write_text("inside", encoding="utf-8")
        self.victim = self.base / "victim.txt"
        self.victim.write_text("victim", encoding="utf-8")
        # Sibling whose name starts with the root's name (prefix-confusion probe).
        self.sibling = self.base / "root-evil"
        self.sibling.mkdir()
        (self.sibling / "x.txt").write_text("sibling", encoding="utf-8")

    def tearDown(self):
        self.tmp.cleanup()

    def _payloads(self):
        return [
            "../victim.txt",
            "..\\victim.txt",
            "../../victim.txt",
            "subdir/../../victim.txt",
            "../root-evil/x.txt",
            "..\\root-evil\\x.txt",
            str(self.victim),
            str(self.victim).replace("\\", "/"),
            "/victim.txt",
            "\\victim.txt",
            "C:victim.txt",
            "C:\\victim.txt",
            "\\\\host\\share\\victim.txt",
            "\\\\?\\C:\\victim.txt",
            "..%2Fvictim.txt",
            "%2e%2e/victim.txt",
            "\uff0e\uff0e\uff0fvictim.txt",
            "bad\x00name.txt",
            "",
            "." * 300,
            "a" * 400,
        ]

    def _assert_inside(self, resolved: str) -> None:
        real_root = os.path.realpath(self.root)
        self.assertEqual(
            os.path.commonpath([real_root, os.path.realpath(resolved)]), real_root
        )

    def test_resolve_refuses_or_stays_inside(self):
        for rel in self._payloads():
            with self.subTest(rel=rel):
                try:
                    resolved = resolve_under_root(str(self.root), rel)
                except (PathTraversalError, ValueError, OSError):
                    continue
                self._assert_inside(resolved)

    def test_read_and_write_never_touch_outside_files(self):
        before = {
            self.victim: self.victim.read_bytes(),
            self.sibling / "x.txt": (self.sibling / "x.txt").read_bytes(),
        }
        entries = sorted(p.name for p in self.base.iterdir())
        for rel in self._payloads():
            with self.subTest(rel=rel):
                for action in (
                    lambda: safe_read_text(str(self.root), rel),
                    lambda: safe_read_bytes(str(self.root), rel),
                    lambda: safe_write_text(str(self.root), rel, "overwritten"),
                ):
                    try:
                        action()
                    except (PathTraversalError, ValueError, OSError):
                        pass
        for path, data in before.items():
            self.assertEqual(path.read_bytes(), data)
        self.assertEqual(sorted(p.name for p in self.base.iterdir()), entries)

    def test_directory_link_to_outside_directory_is_refused(self):
        """Windows: a junction; elsewhere: a symlink. Target made in this temp dir."""
        outside = self.base / "outside_dir"
        outside.mkdir()
        (outside / "secret.txt").write_text("secret", encoding="utf-8")
        link = self.root / "linkdir"
        make_directory_link(link, outside)
        try:
            with self.assertRaises(PathTraversalError):
                safe_read_text(str(self.root), "linkdir/secret.txt")
            with self.assertRaises(PathTraversalError):
                safe_write_text(str(self.root), "linkdir/new.txt", "x")
            with self.assertRaises(PathTraversalError):
                resolve_under_root(str(self.root), "linkdir")
            self.assertEqual(sorted(p.name for p in outside.iterdir()), ["secret.txt"])
        finally:
            # Link first, asserted gone, then the tree (tearDown).
            if os.path.lexists(link):
                remove_directory_link(link)

    def test_root_that_is_itself_a_link_resolves_to_the_real_directory(self):
        """The root is realpath-normalised, so a linked root still confines to its
        real directory instead of rejecting or widening."""
        real_dir = self.base / "real_root"
        real_dir.mkdir()
        (real_dir / "a.txt").write_text("a", encoding="utf-8")
        linked_root = self.base / "linked_root"
        make_directory_link(linked_root, real_dir)
        try:
            self.assertEqual(safe_read_text(str(linked_root), "a.txt"), "a")
            with self.assertRaises(PathTraversalError):
                safe_read_text(str(linked_root), "../victim.txt")
        finally:
            if os.path.lexists(linked_root):
                remove_directory_link(linked_root)


class TestURLSafety(unittest.TestCase):

    class _FakeResponse:
        def __init__(self, code, *, headers=None, body=b"", lines=None):
            self._code = code
            self.headers = headers or {}
            self._body = body
            self._lines = list(lines or [])

        def getcode(self):
            return self._code

        def read(self, _max_bytes=None):
            return self._body

        def readline(self, _max_bytes):
            if self._lines:
                return self._lines.pop(0)
            return b""

        def close(self):
            return None

    def test_reject_no_allowlist(self):
        """Test that URLs are rejected when no allowlist is provided."""
        with self.assertRaises(SSRFError) as ctx:
            validate_outbound_url("https://example.com")
        self.assertIn("denied by default", str(ctx.exception))

    @patch("socket.getaddrinfo")
    def test_reject_not_in_allowlist(self, mock_dns):
        """Test that URLs not in allowlist are rejected."""
        with self.assertRaises(SSRFError):
            validate_outbound_url("https://evil.com", allow_hosts={"example.com"})

    def test_reject_non_http_scheme(self):
        """Test that non-HTTP schemes are rejected."""
        with self.assertRaises(SSRFError):
            validate_outbound_url("file:///etc/passwd", allow_hosts={"localhost"})

    def test_reject_credentials(self):
        """Test that credentials in URL are rejected."""
        with self.assertRaises(SSRFError):
            validate_outbound_url(
                "https://user:pass@example.com", allow_hosts={"example.com"}
            )

    def test_private_ip_detection(self):
        """Test private IP detection."""
        self.assertTrue(is_private_ip("127.0.0.1"))
        self.assertTrue(is_private_ip("10.0.0.1"))
        self.assertTrue(is_private_ip("192.168.1.1"))
        self.assertTrue(is_private_ip("172.16.0.1"))
        self.assertTrue(is_private_ip("::1"))

    def test_public_ip_allowed(self):
        """Test that public IPs are not blocked."""
        self.assertFalse(is_private_ip("8.8.8.8"))
        self.assertFalse(is_private_ip("1.1.1.1"))

    @patch("socket.getaddrinfo")
    def test_validate_with_mocked_dns(self, mock_dns):
        """Test URL validation with mocked DNS (deterministic)."""
        # Mock DNS to return a public IP
        mock_dns.return_value = [(2, 1, 6, "", ("93.184.216.34", 443))]

        result = validate_outbound_url(
            "https://example.com", allow_hosts={"example.com"}
        )
        self.assertEqual(result, ("https", "example.com", 443, ["93.184.216.34"]))

    @patch("socket.getaddrinfo")
    def test_reject_private_ip_from_dns(self, mock_dns):
        """Test that private IPs from DNS are blocked."""
        mock_dns.return_value = [(2, 1, 6, "", ("127.0.0.1", 443))]

        with self.assertRaises(SSRFError) as ctx:
            validate_outbound_url("https://example.com", allow_hosts={"example.com"})
        self.assertIn("Private/reserved IP", str(ctx.exception))

    @patch("socket.getaddrinfo")
    def test_allow_loopback_private_ip_with_explicit_host_gate(self, mock_dns):
        """Loopback may be allowed only with explicit allow_loopback_hosts host gate."""
        mock_dns.return_value = [(2, 1, 6, "", ("127.0.0.1", 443))]

        result = validate_outbound_url(
            "https://localhost",
            allow_hosts={"localhost"},
            allow_loopback_hosts={"localhost"},
        )
        self.assertEqual(result, ("https", "localhost", 443, ["127.0.0.1"]))

    @patch("socket.getaddrinfo")
    def test_loopback_allowlist_does_not_allow_other_private_ranges(self, mock_dns):
        """Loopback exception must not allow non-loopback private IPs."""
        mock_dns.return_value = [(2, 1, 6, "", ("192.168.1.9", 443))]

        with self.assertRaises(SSRFError) as ctx:
            validate_outbound_url(
                "https://localhost",
                allow_hosts={"localhost"},
                allow_loopback_hosts={"localhost"},
            )
        self.assertIn("Private/reserved IP", str(ctx.exception))

    @patch("socket.getaddrinfo")
    def test_private_network_allowance_requires_exact_host_allowlist(self, mock_dns):
        """Scoped private-network allowance must not widen allow-any-public mode."""
        mock_dns.return_value = [(2, 1, 6, "", ("192.168.1.9", 443))]

        with self.assertRaises(SSRFError) as ctx:
            validate_outbound_url(
                "https://not-configured.example",
                allow_any_public_host=True,
                allow_private_network=True,
            )
        self.assertIn("exact host allowlist", str(ctx.exception))

        result = validate_outbound_url(
            "https://configured.example",
            allow_hosts={"configured.example"},
            allow_any_public_host=True,
            allow_private_network=True,
        )
        self.assertEqual(
            result,
            ("https", "configured.example", 443, ["192.168.1.9"]),
        )

    @patch("services.safe_io._build_pinned_opener")
    @patch("services.safe_io.validate_outbound_url")
    def test_safe_request_json_get_without_body(self, mock_validate, mock_build):
        """GET requests should work when json_body is omitted/None."""
        mock_validate.return_value = ("https", "example.com", 443, ["93.184.216.34"])

        mock_response = MagicMock()
        mock_response.getcode.return_value = 200
        mock_response.read.return_value = b'{"ok": true}'

        mock_opener = MagicMock()
        mock_opener.open.return_value.__enter__.return_value = mock_response
        mock_build.return_value = mock_opener

        out = safe_request_json(
            method="GET",
            url="https://example.com/models",
            json_body=None,
            allow_hosts={"example.com"},
        )
        self.assertEqual(out["ok"], True)

    @patch("services.safe_io._build_pinned_opener")
    @patch("services.safe_io.validate_outbound_url")
    def test_safe_request_json_http_error_preserves_retry_headers_and_body(
        self, mock_validate, mock_build
    ):
        """HTTP errors should surface structured metadata for provider retry logic."""
        mock_validate.return_value = ("https", "example.com", 443, ["93.184.216.34"])

        mock_opener = MagicMock()
        mock_opener.open.side_effect = urllib.error.HTTPError(
            url="https://example.com/fail",
            code=429,
            msg="Too Many Requests",
            hdrs={"Retry-After": "17", "Content-Type": "application/json"},
            fp=BytesIO(b'{"error":{"retry_after":11}}'),
        )
        mock_build.return_value = mock_opener

        with self.assertRaises(SafeIOHTTPError) as ctx:
            safe_request_json(
                method="POST",
                url="https://example.com/fail",
                json_body={"x": 1},
                allow_hosts={"example.com"},
            )

        self.assertEqual(ctx.exception.status_code, 429)
        self.assertEqual(ctx.exception.headers.get("Retry-After"), "17")
        self.assertIn("retry_after", ctx.exception.body or "")

    @patch("services.safe_io._build_pinned_opener")
    @patch("services.safe_io.validate_outbound_url")
    def test_safe_request_json_accept_header_is_allowed(
        self, mock_validate, mock_build
    ):
        """JSON request path should allow Accept header (parity with stream path)."""
        mock_validate.return_value = ("https", "example.com", 443, ["93.184.216.34"])

        mock_response = MagicMock()
        mock_response.getcode.return_value = 200
        mock_response.read.return_value = b'{"ok": true}'

        mock_opener = MagicMock()
        mock_opener.open.return_value.__enter__.return_value = mock_response
        mock_build.return_value = mock_opener

        out = safe_request_json(
            method="POST",
            url="https://example.com/accept",
            json_body={"x": 1},
            headers={
                "Accept": "application/json",
                "X-Test": "ok",
                "Bad-Header": "blocked",
            },
            allow_hosts={"example.com"},
        )

        self.assertEqual(out["ok"], True)
        request_arg = mock_opener.open.call_args.args[0]
        header_map = {k.lower(): v for k, v in request_arg.header_items()}
        self.assertEqual(header_map.get("accept"), "application/json")
        self.assertEqual(header_map.get("x-test"), "ok")
        self.assertNotIn("bad-header", header_map)

    @patch("services.safe_io._build_pinned_opener")
    @patch("services.safe_io.validate_outbound_url")
    def test_safe_request_json_supports_form_encoded_raw_body(
        self, mock_validate, mock_build
    ):
        """Non-JSON callers should still use safe_io without direct client sessions."""
        mock_validate.return_value = ("https", "slack.com", 443, ["93.184.216.34"])

        mock_response = MagicMock()
        mock_response.getcode.return_value = 200
        mock_response.read.return_value = b'{"ok": true}'

        mock_opener = MagicMock()
        mock_opener.open.return_value.__enter__.return_value = mock_response
        mock_build.return_value = mock_opener

        out = safe_request_json(
            method="POST",
            url="https://slack.com/api/oauth.v2.access",
            raw_body=b"code=test&client_id=abc",
            content_type="application/x-www-form-urlencoded",
            headers={"Accept": "application/json"},
            allow_hosts={"slack.com"},
        )

        self.assertEqual(out["ok"], True)
        request_arg = mock_opener.open.call_args.args[0]
        self.assertEqual(request_arg.data, b"code=test&client_id=abc")
        header_map = {k.lower(): v for k, v in request_arg.header_items()}
        self.assertEqual(
            header_map.get("content-type"), "application/x-www-form-urlencoded"
        )
        self.assertEqual(header_map.get("accept"), "application/json")

    @patch("services.safe_io._build_pinned_opener")
    @patch("services.safe_io.validate_outbound_url")
    def test_safe_fetch_revalidates_each_redirect_hop(self, mock_validate, mock_build):
        mock_validate.side_effect = [
            ("https", "example.com", 443, ["93.184.216.34"]),
            ("https", "cdn.example.com", 443, ["93.184.216.35"]),
        ]
        opener_one = MagicMock()
        opener_one.open.return_value = self._FakeResponse(
            302, headers={"Location": "https://cdn.example.com/file.bin"}
        )
        opener_two = MagicMock()
        opener_two.open.return_value = self._FakeResponse(200, body=b"payload")
        mock_build.side_effect = [opener_one, opener_two]

        out = safe_fetch(
            "https://example.com/file.bin",
            allow_hosts={"example.com", "cdn.example.com"},
            max_redirects=1,
        )

        self.assertEqual(out, b"payload")
        self.assertEqual(mock_validate.call_count, 2)
        self.assertEqual(
            mock_validate.call_args_list[1].args[0], "https://cdn.example.com/file.bin"
        )

    @patch("services.safe_io._build_pinned_opener")
    @patch("services.safe_io.validate_outbound_url")
    def test_safe_request_json_revalidates_redirect_and_rewrites_post_to_get(
        self, mock_validate, mock_build
    ):
        mock_validate.side_effect = [
            ("https", "example.com", 443, ["93.184.216.34"]),
            ("https", "api.example.com", 443, ["93.184.216.35"]),
        ]
        opener_one = MagicMock()
        opener_one.open.return_value = self._FakeResponse(
            302, headers={"Location": "https://api.example.com/final"}
        )
        opener_two = MagicMock()
        opener_two.open.return_value = self._FakeResponse(200, body=b'{"ok": true}')
        mock_build.side_effect = [opener_one, opener_two]

        out = safe_request_json(
            method="POST",
            url="https://example.com/start",
            json_body={"x": 1},
            allow_hosts={"example.com", "api.example.com"},
            max_redirects=1,
        )

        self.assertEqual(out["ok"], True)
        self.assertEqual(mock_validate.call_count, 2)
        second_request = opener_two.open.call_args.args[0]
        self.assertEqual(second_request.get_method(), "GET")
        self.assertIsNone(second_request.data)

    @patch("services.safe_io._build_pinned_opener")
    @patch("services.safe_io.validate_outbound_url")
    def test_safe_request_text_stream_revalidates_redirect_and_rewrites_post_to_get(
        self, mock_validate, mock_build
    ):
        mock_validate.side_effect = [
            ("https", "example.com", 443, ["93.184.216.34"]),
            ("https", "stream.example.com", 443, ["93.184.216.35"]),
        ]
        opener_one = MagicMock()
        opener_one.open.return_value = self._FakeResponse(
            303, headers={"Location": "https://stream.example.com/events"}
        )
        opener_two = MagicMock()
        opener_two.open.return_value = self._FakeResponse(
            200,
            lines=[b"data: one\n", b""],
        )
        mock_build.side_effect = [opener_one, opener_two]

        lines = list(
            safe_request_text_stream(
                method="POST",
                url="https://example.com/start",
                json_body={"x": 1},
                allow_hosts={"example.com", "stream.example.com"},
                max_redirects=1,
            )
        )

        self.assertEqual(lines, ["data: one\n"])
        self.assertEqual(mock_validate.call_count, 2)
        second_request = opener_two.open.call_args.args[0]
        self.assertEqual(second_request.get_method(), "GET")
        self.assertIsNone(second_request.data)

    @patch("services.safe_io._build_pinned_opener")
    @patch("services.safe_io.validate_outbound_url")
    def test_safe_request_text_stream_accept_header_is_allowed(
        self, mock_validate, mock_build
    ):
        """Stream request path should share same allowed-header contract."""
        mock_validate.return_value = ("https", "example.com", 443, ["93.184.216.34"])

        class _FakeStreamResponse:
            def __init__(self):
                self.headers = {}
                self._lines = [b"data: one\n", b""]

            def getcode(self):
                return 200

            def readline(self, _max_bytes):
                return self._lines.pop(0)

            def close(self):
                return None

        fake_response = _FakeStreamResponse()
        mock_opener = MagicMock()
        mock_opener.open.return_value = fake_response
        mock_build.return_value = mock_opener

        lines = list(
            safe_request_text_stream(
                method="POST",
                url="https://example.com/stream",
                json_body={"x": 1},
                headers={
                    "Accept": "text/event-stream",
                    "X-Test": "ok",
                    "Bad-Header": "blocked",
                },
                allow_hosts={"example.com"},
            )
        )

        self.assertEqual(lines, ["data: one\n"])
        request_arg = mock_opener.open.call_args.args[0]
        header_map = {k.lower(): v for k, v in request_arg.header_items()}
        self.assertEqual(header_map.get("accept"), "text/event-stream")
        self.assertEqual(header_map.get("x-test"), "ok")
        self.assertNotIn("bad-header", header_map)

    def test_host_normalization_case(self):
        """Test host normalization is case-insensitive."""
        self.assertEqual(_normalize_host("Example.COM"), "example.com")

    def test_host_normalization_trailing_dot(self):
        """Test host normalization strips trailing dot."""
        self.assertEqual(_normalize_host("example.com."), "example.com")

    @patch("socket.getaddrinfo")
    def test_allowlist_case_insensitive(self, mock_dns):
        """Test that allowlist matching is case-insensitive."""
        mock_dns.return_value = [(2, 1, 6, "", ("93.184.216.34", 443))]

        # Should match despite case difference
        result = validate_outbound_url(
            "https://EXAMPLE.COM", allow_hosts={"example.com"}
        )
        self.assertEqual(result[1], "example.com")


if __name__ == "__main__":
    unittest.main()
