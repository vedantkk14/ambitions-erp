"""STUB. Contract agreed with Sales; bodies become real in milestone B.

These preview results never create or claim a persisted production request.
"""

import logging
from decimal import Decimal

from rest_framework.exceptions import ValidationError

from ..contracts import ProductionRequestResult, ProductionStatus
from ..integrations import catalog

logger = logging.getLogger(__name__)


def create_production_request(
    *,
    source_type,
    source_id,
    source_line_id,
    item_id,
    qty,
    uom_id,
    required_by,
    priority="NORMAL",
    notes="",
    user,
) -> ProductionRequestResult:
    if source_type not in {"SO", "MTS"}:
        raise ValidationError({"source_type": "Use SO or MTS."})
    if Decimal(qty) <= 0:
        raise ValidationError({"qty": "Must be positive."})
    row = catalog.item(item_id, active=True, manufactured=True)
    qty_base = catalog.convert(qty, row, uom_id, active=True)
    logger.info(
        "STUB create_production_request source_type=%s source_id=%s", source_type, source_id
    )
    return ProductionRequestResult(0, "STUB", "STUB", item_id, qty_base, required_by)


def cancel_production_request(
    *,
    source_type,
    source_id,
    source_line_id,
    reason,
    user,
) -> list[ProductionRequestResult]:
    logger.info(
        "STUB cancel_production_request source_type=%s source_id=%s", source_type, source_id
    )
    return []


def get_production_status(
    *,
    source_type,
    source_id,
    source_line_id=None,
) -> list[ProductionStatus]:
    logger.info("STUB get_production_status source_type=%s source_id=%s", source_type, source_id)
    return []
