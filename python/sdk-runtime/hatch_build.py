from __future__ import annotations

import os
import platform
import runpy
import stat
import sys
from pathlib import Path

from hatchling.builders.hooks.plugin.interface import BuildHookInterface


# The manifest loader lives in the package that ships it, so the build hook,
# the release staging script, and the installed runtime share one table.
_MANIFEST = runpy.run_path(
    str(Path(__file__).resolve().parent / "src" / "deepseek_harness_runtime" / "_manifest.py")
)
_PLATFORMS = _MANIFEST["load_platforms"]()
_HOST_PLATFORM = _MANIFEST["host_platform"]


def _build_platform():
    """Select the wheel target from the requested tag or the building host."""
    requested = os.environ.get("DSH_RUNTIME_PLATFORM_TAG")
    if requested:
        for entry in _PLATFORMS.values():
            if entry.tag == requested:
                return entry
        supported = ", ".join(sorted(entry.tag for entry in _PLATFORMS.values()))
        raise RuntimeError(
            f"unsupported DSH_RUNTIME_PLATFORM_TAG {requested!r}; expected one of {supported}"
        )
    entry = _HOST_PLATFORM(sys.platform, platform.machine())
    if entry is None:
        supported = ", ".join(sorted(_PLATFORMS))
        raise RuntimeError(
            "unsupported deepseek-harness-runtime-bin build platform: "
            f"sys.platform={sys.platform!r}, machine={platform.machine()!r}; supported: {supported}"
        )
    return entry


class RuntimeBuildHook(BuildHookInterface):
    """Assign the native wheel tag and reject incomplete or mixed-platform payloads."""

    def initialize(self, version: str, build_data: dict[str, object]) -> None:
        if version == "editable":
            return
        if self.target_name == "sdist":
            raise RuntimeError(
                "deepseek-harness-runtime-bin is wheel-only; build and publish platform wheels only."
            )

        entry = _build_platform()
        platform_tag = entry.tag
        expected_executable = entry.executable
        target = entry.name
        runtime_dir = Path(self.root) / "src" / "deepseek_harness_runtime" / "runtime"
        runtime_files = sorted(
            (path for path in runtime_dir.iterdir() if path.name != "node") if runtime_dir.is_dir() else []
        )
        expected_files = (
            [expected_executable, f"{expected_executable.removesuffix('.exe')}-rg.exe"]
            if expected_executable.endswith(".exe")
            else [expected_executable, f"{expected_executable}-rg"]
        )
        if entry.system == "linux":
            expected_files.append(f"{expected_executable}-landlock-run")
        if entry.system == "darwin":
            expected_files.append(f"{expected_executable}-spawn-helper")
        resources = runtime_dir / target
        expected_files.append(resources.name)
        expected_files.sort()
        found_files = [path.name for path in runtime_files]
        if found_files != expected_files:
            raise RuntimeError(
                f"runtime wheel {platform_tag} payload must be {expected_files}; found {found_files}"
            )
        for executable in runtime_files:
            if executable == resources:
                validate = runpy.run_path(str(runtime_dir.parent / "_resources.py"))["validate_downloads"]
                validate(resources, target)
                continue
            if not executable.is_file():
                raise RuntimeError(f"runtime executable is not a file: {executable}")
            if platform_tag != "win_amd64" and executable.stat().st_mode & stat.S_IXUSR == 0:
                raise RuntimeError(f"runtime executable is not executable: {executable}")
        build_data["pure_python"] = False
        build_data["infer_tag"] = False
        build_data["tag"] = f"py3-none-{platform_tag}"
