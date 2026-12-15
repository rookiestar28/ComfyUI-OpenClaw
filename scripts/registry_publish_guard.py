#!/usr/bin/env python3
"""
Guard the Comfy registry publish workflow.

The registry is the source of truth: a version is published if and only if the
registry has no record of ``project.version``. Comparing with ``HEAD^`` is kept as a
diagnostic line only (see ``decide_should_publish``).
"""

from __future__ import annotations

import argparse
import http.client
import json
import re
import subprocess
import urllib.error
import urllib.request
from collections.abc import Callable
from pathlib import Path
from typing import BinaryIO, NoReturn

# The registry node id. A test pins it equal to ``[project].name`` in pyproject.toml.
REGISTRY_NODE_ID = "comfyui-openclaw"
# No ``statuses`` query on purpose: the registry lists every version, whatever its
# status (Active, Flagged, Deleted, Banned, ...), when the query is absent. A test pins
# this URL as built so a later change is deliberate.
REGISTRY_VERSIONS_URL = f"https://api.comfy.org/nodes/{REGISTRY_NODE_ID}/versions"
REQUEST_TIMEOUT_SEC = 20
# GUARD: never add ``include_status_reason`` (or any other query) to the URL above. The
# backend drops ``status_reason`` unless that flag is set, and the listing measured on
# 2026-12-14 is about 19 KB without it but about 4.25 MB with it (the status reasons alone
# are about 4.23 MB). With the flag, this cap would reject every real answer and fail every
# publish closed. Raising the cap instead would only hide the cost; the decision needs the
# version strings and nothing else.
MAX_RESPONSE_BYTES = 2 * 1024 * 1024
USER_AGENT = "registry-publish-guard/1"

# Strict version pattern. ``re.fullmatch`` is used on purpose: ``$`` would accept a
# trailing newline, and a newline in a value written to ``$GITHUB_OUTPUT`` starts a new
# output line.
VERSION_PATTERN = re.compile(
    r"[0-9]{1,9}(?:\.[0-9]{1,9}){1,3}(?:[-+][0-9A-Za-z.\-]{1,32})?"
)

REASON_VERSION_IN_REGISTRY = "version_in_registry"
REASON_VERSION_ABSENT = "version_absent_from_registry"
REASON_REGISTRY_UNAVAILABLE = "registry_unavailable"
REASON_INVALID_PROJECT_VERSION = "invalid_project_version"

EXIT_OK = 0
EXIT_LOOKUP_FAILED = 2


class RegistryLookupError(Exception):
    """The registry answer cannot be trusted. Carries a fixed detail code, never text."""

    def __init__(self, detail: str) -> None:
        super().__init__(detail)
        self.detail = detail


def is_valid_version(value: object) -> bool:
    return isinstance(value, str) and VERSION_PATTERN.fullmatch(value) is not None


def _extract_toml_section(text: str, header: str) -> str | None:
    pattern = re.compile(rf"(?ms)^\[{re.escape(header)}\]\s*$\n(?P<body>.*?)(?=^\[|\Z)")
    match = pattern.search(text)
    if not match:
        return None
    return match.group("body")


def _extract_version_from_section(section_text: str) -> str | None:
    match = re.search(
        r"""(?m)^\s*version\s*=\s*["'](?P<version>[^"']+)["']\s*$""",
        section_text,
    )
    if not match:
        return None
    return match.group("version")


def read_project_version(path: Path) -> str:
    text = path.read_text(encoding="utf-8-sig")
    section = _extract_toml_section(text, "project")
    if section is None:
        raise ValueError(f"missing [project] section in {path}")
    version = _extract_version_from_section(section)
    if version is None:
        raise ValueError(f"missing project.version in {path}")
    return version


def read_previous_project_version(
    *, pyproject: Path, previous_pyproject: Path | None, previous_ref: str | None
) -> str | None:
    if previous_pyproject is not None:
        if not previous_pyproject.is_file():
            return None
        return read_project_version(previous_pyproject)

    if not previous_ref:
        return None

    repo_relative_path = pyproject.as_posix()
    result = subprocess.run(
        ["git", "show", f"{previous_ref}:{repo_relative_path}"],
        capture_output=True,
        text=True,
        check=False,
    )
    if result.returncode != 0:
        return None

    section = _extract_toml_section(result.stdout, "project")
    if section is None:
        return None
    return _extract_version_from_section(section)


def _read_previous_version_for_diagnosis(
    *, pyproject: Path, previous_pyproject: Path | None, previous_ref: str | None
) -> str | None:
    """Best effort and diagnostic only: it never influences the publish decision."""
    try:
        previous = read_previous_project_version(
            pyproject=pyproject,
            previous_pyproject=previous_pyproject,
            previous_ref=previous_ref,
        )
    except (OSError, ValueError):
        return None
    # A value that is not a strict version is dropped, never echoed to the output file.
    return previous if is_valid_version(previous) else None


class _HttpsOnlyRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Follow a redirect only when it stays on HTTPS."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not newurl.lower().startswith("https://"):
            return None
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _build_opener() -> urllib.request.OpenerDirector:
    """The single network seam; tests replace it to prove no request is made."""
    return urllib.request.build_opener(_HttpsOnlyRedirectHandler)


def _read_capped(stream: BinaryIO, limit: int = MAX_RESPONSE_BYTES) -> bytes:
    data: bytes = stream.read(limit + 1)
    if len(data) > limit:
        raise RegistryLookupError("response_too_large")
    return data


def fetch_registry_versions_body(
    url: str = REGISTRY_VERSIONS_URL,
    *,
    opener_factory: Callable[[], urllib.request.OpenerDirector] | None = None,
) -> bytes:
    if not url.lower().startswith("https://"):
        raise RegistryLookupError("not_https")
    request = urllib.request.Request(
        url,
        headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
        method="GET",
    )
    opener = (opener_factory or _build_opener)()
    try:
        with opener.open(request, timeout=REQUEST_TIMEOUT_SEC) as response:
            if getattr(response, "status", None) != 200:
                raise RegistryLookupError("unexpected_status")
            if not response.geturl().lower().startswith("https://"):
                raise RegistryLookupError("not_https")
            return _read_capped(response)
    except (
        urllib.error.URLError,
        TimeoutError,
        OSError,
        http.client.HTTPException,
        ValueError,
    ) as error:
        # Only a fixed code is kept: the exception text can carry response content.
        raise RegistryLookupError("request_failed") from error


def read_registry_versions_file(path: Path) -> bytes:
    try:
        with path.open("rb") as handle:
            return _read_capped(handle)
    except OSError as error:
        raise RegistryLookupError("file_unreadable") from error


def _reject_json_constant(_name: str) -> NoReturn:
    raise ValueError("non-finite number")


def parse_registry_versions(body: bytes) -> frozenset[str]:
    """Strictly parse the listing into a set of version strings, or fail closed."""
    try:
        data = json.loads(body.decode("utf-8"), parse_constant=_reject_json_constant)
    except (UnicodeDecodeError, ValueError, RecursionError) as error:
        raise RegistryLookupError("malformed_json") from error
    if not isinstance(data, list):
        raise RegistryLookupError("not_an_array")
    # An unknown node id answers ``200 []`` and this node has published versions, so an
    # empty list can only be a wrong node id or a service anomaly: fail closed.
    if not data:
        raise RegistryLookupError("empty_array")
    versions: set[str] = set()
    for element in data:
        if not isinstance(element, dict):
            raise RegistryLookupError("element_not_an_object")
        version = element.get("version")
        if not isinstance(version, str):
            raise RegistryLookupError("element_without_version")
        if not is_valid_version(version):
            raise RegistryLookupError("element_version_not_strict")
        versions.add(version)
    return frozenset(versions)


def decide_should_publish(
    *, current_version: str, registry_versions: frozenset[str]
) -> tuple[bool, str]:
    # GUARD: the registry decides, never ``HEAD^``. A push that carries the version
    # bump plus later commits has a ``HEAD^`` that already holds the new version, so a
    # git comparison reports "unchanged" and silently skips the release (version 1.2.0
    # was lost this way), and a manual dispatch could never recover it. Do not bring the
    # git comparison back as a decision input. The reasons are fixed codes and the
    # versions are validated first because everything written to ``$GITHUB_OUTPUT`` is
    # a ``name=value`` line: registry-derived or file-derived text there could inject an
    # extra line such as ``should_publish=true``.
    if current_version in registry_versions:
        return False, REASON_VERSION_IN_REGISTRY
    return True, REASON_VERSION_ABSENT


def _write_outputs(
    *,
    output_path: Path | None,
    should_publish: bool,
    reason: str,
    current_version: str,
    previous_version: str | None,
) -> None:
    values = {
        "reason": reason,
        "current_version": current_version,
        "previous_version": previous_version or "",
    }
    for value in values.values():
        # Defense in depth behind the validation above: a line break would start a new
        # output line.
        if "\n" in value or "\r" in value:
            raise ValueError("refusing to write a multi-line output value")
    lines = [
        f"should_publish={'true' if should_publish else 'false'}",
        *(f"{name}={value}" for name, value in values.items()),
    ]
    if output_path is None:
        for line in lines:
            print(line)
        return
    output_path.parent.mkdir(parents=True, exist_ok=True)
    with output_path.open("a", encoding="utf-8") as handle:
        for line in lines:
            handle.write(f"{line}\n")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Decide whether the Comfy registry publish workflow should run."
    )
    parser.add_argument("--pyproject", default="pyproject.toml")
    parser.add_argument("--previous-pyproject", default=None)
    parser.add_argument("--previous-ref", default=None)
    parser.add_argument(
        "--registry-versions-file",
        default=None,
        help="Read a saved versions listing instead of asking the registry.",
    )
    parser.add_argument("--github-output", default=None)
    args = parser.parse_args(argv)

    pyproject = Path(args.pyproject)
    previous_pyproject = (
        Path(args.previous_pyproject) if args.previous_pyproject else None
    )
    output_path = Path(args.github_output) if args.github_output else None

    try:
        current_version = read_project_version(pyproject)
    except (OSError, ValueError):
        current_version = ""
    if not is_valid_version(current_version):
        _write_outputs(
            output_path=output_path,
            should_publish=False,
            reason=REASON_INVALID_PROJECT_VERSION,
            current_version="",
            previous_version=None,
        )
        print(
            "Registry publish guard: should_publish=False "
            f"reason={REASON_INVALID_PROJECT_VERSION}"
        )
        return EXIT_LOOKUP_FAILED

    previous_version = _read_previous_version_for_diagnosis(
        pyproject=pyproject,
        previous_pyproject=previous_pyproject,
        previous_ref=args.previous_ref,
    )

    try:
        if args.registry_versions_file:
            body = read_registry_versions_file(Path(args.registry_versions_file))
        else:
            body = fetch_registry_versions_body()
        registry_versions = parse_registry_versions(body)
    except RegistryLookupError as error:
        _write_outputs(
            output_path=output_path,
            should_publish=False,
            reason=REASON_REGISTRY_UNAVAILABLE,
            current_version=current_version,
            previous_version=previous_version,
        )
        print(
            "Registry publish guard: should_publish=False "
            f"reason={REASON_REGISTRY_UNAVAILABLE} detail={error.detail} "
            f"current_version={current_version}"
        )
        return EXIT_LOOKUP_FAILED

    should_publish, reason = decide_should_publish(
        current_version=current_version, registry_versions=registry_versions
    )
    _write_outputs(
        output_path=output_path,
        should_publish=should_publish,
        reason=reason,
        current_version=current_version,
        previous_version=previous_version,
    )
    print(
        "Registry publish guard: "
        f"should_publish={should_publish} reason={reason} "
        f"current_version={current_version} previous_version={previous_version or 'none'} "
        f"(previous_version is a diagnostic only)"
    )
    return EXIT_OK


if __name__ == "__main__":
    raise SystemExit(main())
