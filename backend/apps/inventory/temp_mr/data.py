"""TEMP: turns a temp request into the shape inventory services accept."""

from ..mr_data import MaterialRequestData, MRLine


def to_data(mr) -> MaterialRequestData:
    return MaterialRequestData(
        number=mr.number,
        status=mr.status,
        production_ref=mr.production_ref,
        demand_type=mr.demand_type,
        demand_ref=mr.demand_ref,
        required_by=mr.required_by,
        priority=mr.priority,
        lines=tuple(
            MRLine(f"{mr.number}-L{line.pk}", line.item.ref, line.qty, line.uom)
            for line in mr.lines.select_related("item")
        ),
    )
