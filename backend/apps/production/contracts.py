"""Immutable public production contracts. Quantities are always Decimal base units."""

from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal


@dataclass(frozen=True)
class Requirement:
    item_id: int
    item_code: str
    qty_base: Decimal
    uom_id: int
    operation_sequence: int | None
    level: int
    path: tuple[int, ...]


@dataclass(frozen=True)
class ProductionRequestResult:
    id: int
    number: str
    status: str
    item_id: int
    qty_base: Decimal
    required_by: date


@dataclass(frozen=True)
class ProductionStatus:
    request_id: int
    request_number: str
    status: str
    qty_requested: Decimal
    qty_planned: Decimal
    qty_completed: Decimal
    qty_accepted: Decimal
    expected_completion: datetime | None
    at_risk: bool
    at_risk_reasons: list[str]
