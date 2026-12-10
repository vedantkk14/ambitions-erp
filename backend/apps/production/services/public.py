"""Public Sales/replenishment contracts; implementations persist production demand."""

from ..contracts import ProductionRequestResult, ProductionStatus
from .requests import create_request, production_status, result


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
    return result(
        create_request(
            source_type=source_type,
            source_id=source_id,
            source_line_id=source_line_id,
            item_id=item_id,
            qty=qty,
            uom_id=uom_id,
            required_by=required_by,
            priority=priority,
            notes=notes,
            user=user,
        )
    )


def cancel_production_request(
    *,
    source_type,
    source_id,
    source_line_id,
    reason,
    user,
) -> list[ProductionRequestResult]:
    from .workflow import cancel_source

    return [
        result(row)
        for row in cancel_source(
            source_type=source_type,
            source_id=source_id,
            source_line_id=source_line_id,
            reason=reason,
            user=user,
        )
    ]


def get_production_status(
    *,
    source_type,
    source_id,
    source_line_id=None,
) -> list[ProductionStatus]:
    return production_status(
        source_type=source_type, source_id=source_id, source_line_id=source_line_id
    )
