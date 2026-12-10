"""The shape in which a material request is handed to inventory.

Inventory keeps no foreign key to Production: build this from your own model and pass it in.
"""

import datetime
from dataclasses import dataclass
from decimal import Decimal


@dataclass(frozen=True)
class MRLine:
    line_ref: str  # stable id of the line; never reuse it
    item_ref: str  # catalog.Item.ref
    qty: Decimal
    uom: str | None = None  # unit code; None = the item's base unit


@dataclass(frozen=True)
class MaterialRequestData:
    number: str
    lines: tuple[MRLine, ...]
    status: str = "OPEN"  # OPEN, CANCELLED or CLOSED
    production_ref: str = ""
    demand_type: str = ""  # MTO or MTS
    demand_ref: str = ""
    required_by: datetime.date | None = None
    priority: str = "Normal"
    source_type: str = "MR"
