"""Starting records for the country, state, currency and location masters."""

from datetime import datetime
from decimal import Decimal
from zoneinfo import ZoneInfo

# AED per one unit, from open.er-api.com on this date. Editable in the Currency master.
RATES_AS_OF = datetime(2026, 12, 7, 4, 2, tzinfo=ZoneInfo("Asia/Dubai"))
CURRENCIES = [
    ("AED", "UNITED ARAB EMIRATES DIRHAM", "\u062f.\u0625", Decimal("1")),
    ("SAR", "SAUDI RIYAL", "\ufdfc", Decimal("0.979333")),
    ("NGN", "NIGERIAN NAIRA", "\u20a6", Decimal("0.002693")),
    ("GHS", "GHANAIAN CEDI", "GH\u20b5", Decimal("0.308442")),
    ("INR", "INDIAN RUPEE", "\u20b9", Decimal("0.039423")),
    ("USD", "US DOLLAR", "$", Decimal("3.672500")),
    ("OMR", "OMANI RIAL", "\u0631.\u0639.", Decimal("9.551463")),
]
# code, name, capital, dial code, internet code, currency
COUNTRIES = [
    ("SA", "SAUDI ARABIA", "RIYADH", "+966", ".sa", "SAR"),
    ("AE", "UAE", "Dubai", "+971", ".ae", "AED"),
    ("GH", "GHANA", "Accra", "+233", ".GN", "GHS"),
    ("NG", "NIGERIA", "Lagos", "+234", ".NG", "NGN"),
]
STATES = {
    "SA": [
        "AL-JOUF",
        "AL-BAHA",
        "NAJRAN",
        "JAZAN",
        "NORTHERN BORDER",
        "HAYEL",
        "TABOUK",
        "ASEER",
        "EASTERN REGION",
        "AL-QASEEM",
        "AL-MADINAH",
        "MAKKAH",
        "AL-RIYADH",
    ],
    "AE": [
        "DUBAI",
    ],
    "NG": [
        "ZAMFARA",
        "YOBE",
        "TARABA",
        "SOKOTO",
        "RIVERS",
        "PLATEAU",
        "OSUN",
        "ONDO",
    ],
}
# code, name, type, location number, active, company
LOCATIONS = [
    ("DXB-ORG", "Dubai", "ORGANISATION", 1, True, ""),
    ("DXB-STORE", "Dubai", "STORE", 0, False, "AMBITIONS METAL PRODUCTS LLC"),
    ("PNQ-ORG", "Pune", "ORGANISATION", 1, True, ""),
]
