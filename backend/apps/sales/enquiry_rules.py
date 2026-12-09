"""Client enquiry rules: phone tidy-up and overdue follow-ups."""

import re

MIN_DIGITS, MAX_DIGITS = 6, 12


class MobileError(ValueError):
    """The number can't be understood; the message is shown to the user."""


def digits(value) -> str:
    return re.sub(r"\D", "", value or "")


def dial_digits(country) -> str:
    return digits(country.dial_code) if country else ""


def display(country, national: str) -> str:
    code = (country.dial_code or "").strip()
    code = code if code.startswith("+") else f"+{digits(code)}"
    return f"{code} {national}"


def normalize_mobile(raw, selected, countries):
    """Return (country, national digits) from a number typed or pasted in any format.

    A leading "+" or "00" is read as an international number and the country is taken from
    the longest matching dialling code. Otherwise the selected country is used, and its own
    code is dropped if it was typed in front (e.g. "971 50 123 4567").
    """
    text = (raw or "").strip()
    number = digits(text)
    if not number:
        raise MobileError("Enter a mobile number.")
    country = selected
    if text.startswith("+") or text.startswith("00"):
        if text.startswith("00"):
            number = number[2:]
        found = next(
            (
                c
                for c in sorted(countries, key=lambda c: -len(dial_digits(c)))
                if dial_digits(c) and number.startswith(dial_digits(c))
            ),
            None,
        )
        if found is None:
            raise MobileError(
                "That country code isn't set up. Add the country under Master Data → Country first."
            )
        country, number = found, number[len(dial_digits(found)) :]
    elif country is None:
        raise MobileError("Choose the country code.")
    else:
        code = dial_digits(country)
        if not code:
            raise MobileError(
                f"{country.name} has no dialling code. Add one under Master Data → Country."
            )
        if number.startswith(code) and len(number) > 10 and len(number) >= len(code) + 8:
            number = number[len(code) :]
    national = number.lstrip("0")
    if not MIN_DIGITS <= len(national) <= MAX_DIGITS:
        raise MobileError(f"Enter a valid mobile number ({MIN_DIGITS} to {MAX_DIGITS} digits).")
    return country, national


def overdue_days(enquiry, now):
    """None when not overdue; otherwise whole days since the follow-up (0 = earlier today)."""
    if (
        enquiry.status.stage != "open"
        or enquiry.follow_up_at is None
        or enquiry.follow_up_at >= now
    ):
        return None
    return (now - enquiry.follow_up_at).days
