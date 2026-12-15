"""Directory-link helpers for path-confinement tests.

A link is created only inside the test's own temporary directory, pointing at a
directory the test made there (a junction on Windows, a symlink elsewhere). The
link is removed first with a link-only call and asserted gone before any tree is
removed. The temp root must not lie inside the repository.
"""

import os
import subprocess
from pathlib import Path

REPOSITORY_ROOT = Path(__file__).resolve().parents[1]


def assert_outside_repository(path: Path) -> None:
    """Fail loudly when TMP/TEMP points into the checkout.

    GUARD: a link inside the repository (or any worktree) could be followed by a later
    recursive delete, so a temp root under the repository is refused instead of skipped.
    """
    real = Path(os.path.realpath(path))
    if real == REPOSITORY_ROOT or REPOSITORY_ROOT in real.parents:
        raise AssertionError("test temp root is inside the repository: " + str(real))


def make_directory_link(link: Path, target: Path) -> None:
    """Create a directory link; both paths lie in the same temporary directory."""
    assert target.is_dir()
    assert target.parent in link.parents or target.parent == link.parent
    assert_outside_repository(link.parent)
    if os.name == "nt":
        result = subprocess.run(
            ["cmd", "/c", "mklink", "/J", str(link), str(target)],
            capture_output=True,
            text=True,
            check=False,
        )
        assert result.returncode == 0, result.stdout + result.stderr
    else:
        os.symlink(target, link, target_is_directory=True)


def remove_directory_link(link: Path) -> None:
    """Remove only the link, then assert that it is gone, before any tree removal."""
    if os.name == "nt":
        os.rmdir(link)  # on a junction this removes the junction, not its target
    else:
        os.unlink(link)
    assert not os.path.lexists(link), "link still present after removal"
