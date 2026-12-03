"""Load the packaged platform manifest and match a host to one runtime wheel.

The manifest stays inside this package so an installed wheel can name the
executable it carries and the host it serves without a second copy of the
supported-platform table. The build hook, the release staging script, and the
installed runtime all read this file.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path


PLATFORM_MANIFEST = Path(__file__).with_name("platforms.json")


@dataclass(frozen=True, slots=True)
class Platform:
    """One published runtime wheel target."""

    name: str
    tag: str
    executable: str
    system: str
    machines: tuple[str, ...]

    def hosts(self, system: str, machine: str) -> bool:
        """Whether this target serves the given ``sys.platform`` and machine."""
        return self.system == system and machine.lower() in self.machines


def load_platforms(path: Path = PLATFORM_MANIFEST) -> dict[str, Platform]:
    """Read and validate the platform manifest, keyed by target name.

    Raises ``ValueError`` for an unreadable, malformed, or contradictory
    manifest, naming the file. One host resolves to at most one target.
    """
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise ValueError(f"could not read runtime platform manifest from {path}") from error
    if not isinstance(payload, dict) or not payload:
        raise ValueError(f"{path} must contain a non-empty platform object")
    platforms: dict[str, Platform] = {}
    hosts: set[tuple[str, str]] = set()
    for name, raw in payload.items():
        if (
            not isinstance(name, str)
            or not isinstance(raw, dict)
            or set(raw) != {"tag", "executable", "host"}
            or not isinstance(raw["tag"], str)
            or not isinstance(raw["executable"], str)
        ):
            raise ValueError(f"{path} platform entries must contain string tag and executable fields and a host object")
        host = raw["host"]
        if (
            not isinstance(host, dict)
            or set(host) != {"platform", "machines"}
            or not isinstance(host["platform"], str)
            or not isinstance(host["machines"], list)
            or not host["machines"]
            or not all(isinstance(machine, str) and machine for machine in host["machines"])
        ):
            raise ValueError(f"{path} platform hosts must name a platform and a non-empty machine list")
        machines = tuple(machine.lower() for machine in host["machines"])
        for machine in machines:
            key = (host["platform"], machine)
            if key in hosts:
                raise ValueError(f"{path} declares host {key} twice")
            hosts.add(key)
        platforms[name] = Platform(
            name=name,
            tag=raw["tag"],
            executable=raw["executable"],
            system=host["platform"],
            machines=machines,
        )
    return platforms


def platform(name: str) -> Platform:
    """Return one declared target, failing when the manifest does not name it."""
    try:
        return load_platforms()[name]
    except KeyError as error:
        raise ValueError(f"runtime platform manifest has no {name} entry") from error


def host_platform(system: str, machine: str) -> Platform | None:
    """Return the target declared for this host, or ``None`` when none is published."""
    for entry in load_platforms().values():
        if entry.hosts(system, machine):
            return entry
    return None
