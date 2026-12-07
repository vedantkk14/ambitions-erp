"""Shared seed context; module seeds own their data and report counts."""

from dataclasses import dataclass, field
from random import Random
from typing import Any


@dataclass
class SeedContext:
    user: Any
    stdout: Any
    style: Any
    rng: Random = field(default_factory=lambda: Random(42))
    options: dict = field(default_factory=dict)
