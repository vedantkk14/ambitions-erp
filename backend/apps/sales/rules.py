"""Quotation business rules: money maths, approval thresholds, roles and the status flow."""

from dataclasses import dataclass
from decimal import ROUND_HALF_UP, Decimal

MAX_LINE_DISCOUNT_PCT = Decimal("10")
MIN_MARGIN_PCT = Decimal("15")
VALIDITY_DAYS = 30
EXPIRY_WARNING_DAYS = 7
LOST_REASONS = ["Price", "Timeline", "Competitor", "Spec mismatch", "Other"]
PRICE_BASES = ["Ex-works", "Delivered", "Supply & Install"]

# TODO(auth): these mirror the frontend's mock users until login exists.
USERS = {
    "u-omar": "Omar Khalid",
    "u-ravi": "Ravi Menon",
    "u-sara": "Sara Nasser",
    "u-faisal": "Faisal Ahmed",
    "u-leena": "Leena Joseph",
}
SALESPEOPLE = ["u-omar", "u-ravi", "u-sara", "u-faisal"]

_BASE = {"create", "edit", "send", "convert"}
ROLE_PERMISSIONS = {
    "sales_executive": _BASE,
    "sales_manager": _BASE | {"approve"},
    "finance_manager": set(),
    "director": _BASE | {"approve"},
}

TERMS_TEMPLATES = [
    {
        "id": "standard",
        "name": "Standard supply",
        "body": "1. Prices are valid until the date shown on this quotation.\n"
        "2. Prices exclude VAT unless shown separately.\n"
        "3. The delivery period starts on receipt of the signed order and any advance payment.\n"
        "4. Goods remain the property of Ambitions Metal Products LLC until paid in full.\n"
        "5. Quantity changes are charged at the quoted unit rates.",
    },
    {
        "id": "install",
        "name": "Supply & install",
        "body": "1. Prices are valid until the date shown on this quotation.\n"
        "2. Site access, clear working area, water and power are provided by the client.\n"
        "3. Civil works, excavation in rock and removal of existing fencing are excluded "
        "unless listed.\n"
        "4. Measurement for payment is based on the installed length on site.\n"
        "5. Defects liability period: 12 months from handover.",
    },
    {
        "id": "export",
        "name": "GCC export",
        "body": "1. Prices are Ex-works Dubai Investment Park unless stated otherwise.\n"
        "2. Customs clearance, duties and taxes at destination are paid by the buyer.\n"
        "3. Payment by irrevocable letter of credit or advance bank transfer.\n"
        "4. Delivery period is subject to confirmation at the time of order.",
    },
]


@dataclass(frozen=True)
class Actor:
    id: str
    role: str

    @property
    def name(self) -> str:
        return USERS.get(self.id, "Unknown")

    def can(self, permission: str) -> bool:
        return permission in ROLE_PERMISSIONS.get(self.role, set())


def _round(value: Decimal) -> int:
    return int(value.quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def convert(amount: Decimal, from_rate: Decimal, to_rate: Decimal) -> Decimal:
    """Convert between currencies using AED-per-unit rates, to 2 decimals."""
    return (amount * from_rate / to_rate).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def line_totals(line) -> dict[str, int]:
    """Integer minor units; each step rounds once (same as the frontend)."""
    qty = Decimal(line.qty)
    gross = _round(qty * _round(Decimal(line.unit_price) * 100))
    discount = _round(gross * Decimal(line.discount_pct) / 100)
    net = gross - discount
    vat = _round(net * Decimal(line.vat_pct) / 100)
    cost = _round(qty * _round(Decimal(line.unit_cost) * 100))
    return {"net": net, "vat": vat, "total": net + vat, "cost": cost}


def totals(lines) -> dict[str, int]:
    result = {"net": 0, "vat": 0, "total": 0, "cost": 0}
    for line in lines:
        for key, value in line_totals(line).items():
            result[key] += value
    return result


def approval_reasons(lines) -> list[str]:
    reasons = []
    if any(Decimal(line.discount_pct) > MAX_LINE_DISCOUNT_PCT for line in lines):
        reasons.append(f"A line discount is above {MAX_LINE_DISCOUNT_PCT}%.")
    sums = totals(lines)
    if sums["net"] > 0:
        margin = Decimal(sums["net"] - sums["cost"]) * 100 / sums["net"]
        if margin < MIN_MARGIN_PCT:
            reasons.append(f"Overall margin is below {MIN_MARGIN_PCT}%.")
    return reasons


def allowed_actions(quote, actor: Actor, today) -> set[str]:
    actions = {"print"}
    if actor.can("create"):
        actions.add("duplicate")
    if quote.superseded_by_id:
        return actions
    edit = actor.can("edit")
    status = quote.status
    if status == "draft" and edit:
        actions |= {"edit", "submit"}
    elif status == "pending_approval":
        if actor.can("approve") and quote.created_by != actor.id:
            actions |= {"approve", "reject"}
    elif status == "approved":
        if actor.can("send"):
            actions.add("send")
        if edit:
            actions.add("revise")
    elif status == "sent" and edit:
        actions |= {"won", "lost", "revise"}
    elif status == "expired" and edit:
        actions.add("revise")
    convertible = status == "won" or (status in {"approved", "sent"} and quote.valid_until >= today)
    if convertible and not quote.sales_order_ref and actor.can("convert"):
        actions.add("convert")
    return actions
