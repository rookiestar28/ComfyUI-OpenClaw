"""Constant-time comparison of request-controlled strings.

IMPORTANT: keep this module a leaf. It imports only the standard library, so every
service can use it without joining an import cycle (``webhook_auth`` lazily imports the
telemetry stack, which leads back to ``access_control``). Moving the helper back into a
module that has repository imports re-creates that cycle.
"""

from __future__ import annotations

import hmac


def constant_time_compare(a: str, b: str) -> bool:
    """Constant-time string comparison to prevent timing attacks.

    IMPORTANT: compare request-controlled ``str`` values (header, query and body fields)
    through this helper, never with ``hmac.compare_digest(str, str)``: that call raises
    ``TypeError`` for any non-ASCII character, so an unauthenticated header would turn into an
    uncaught exception inside the auth path. A lone surrogate (what invalid UTF-8 header bytes
    become under aiohttp's ``surrogateescape`` decoding) cannot be encoded at all; it is a
    mismatch, never an error.

    CRITICAL: ``("", "")`` compares equal. A caller that checks a client value against a
    configured secret must keep its ``secret and client_value`` guard, otherwise an anonymous
    request matches an unconfigured (empty) secret.
    """
    try:
        return hmac.compare_digest(a.encode("utf-8"), b.encode("utf-8"))
    except UnicodeEncodeError:
        return False
