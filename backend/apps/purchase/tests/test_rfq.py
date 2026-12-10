import base64
from datetime import timedelta
from decimal import Decimal

import pytest
from django.core import mail
from django.utils import timezone

from apps.catalog.services import seed_masters
from apps.core.exceptions import DomainError
from apps.core.models import Currency
from apps.inventory.tests.test_ledger import client_with, make_item
from apps.purchase import documents, selectors, services
from apps.purchase.models import RFQ, ItemSupplier, RFQSupplier, Supplier

D = Decimal
BASE = "/api/v1/purchase/"
PDF = {"name": "quote.pdf", "content": b"%PDF-1.4 x"}


@pytest.fixture(autouse=True)
def media(settings, tmp_path):
    settings.MEDIA_ROOT = tmp_path


def currency(code, rate):
    return Currency.objects.get_or_create(
        code=code, defaults={"name": code, "rate_to_aed": D(rate)}
    )[0]


@pytest.fixture
def item(db):
    return make_item("PVC-1")


def supplier(code, money="AED", status="ACTIVE", lead=5):
    return Supplier.objects.create(
        code=code,
        name=f"Supplier {code}",
        currency=currency(money, "1" if money == "AED" else "3.6725"),
        status=status,
        email=f"{code}@example.com",
        lead_time_days=lead,
        payment_terms="Net 30",
    )


def approved_line(item, qty="1500", days=11):
    pr = services.create_pr(
        [
            {
                "item_ref": item.ref,
                "qty": D(qty),
                "required_by": timezone.localdate() + timedelta(days=days),
            }
        ]
    )
    pr.status = "APPROVED"
    pr.save()
    return pr.lines.get()


def sent_rfq(item, *suppliers, qty="1500"):
    line = approved_line(item, qty)
    rfq = services.create_rfq([line.pk])
    services.send_rfq(rfq.number, [s.pk for s in suppliers], version=rfq.version)
    return fresh(rfq)


def fresh(rfq):
    return RFQ.objects.get(pk=rfq.pk)


def entry(rfq, sup):
    return RFQSupplier.objects.get(rfq=rfq, supplier=sup)


def quote(rfq, sup, price, lead, *, uom="", conversion=None, user=None, **header):
    rfq = fresh(rfq)
    return services.record_quote(
        rfq.number,
        entry(rfq, sup).pk,
        header,
        [
            {
                "rfq_line": line.pk,
                "unit_price": price,
                "lead_time_days": lead,
                "quoted_uom": uom,
                "conversion": conversion,
            }
            for line in rfq.lines.all()
        ],
        version=rfq.version,
        attachment=PDF,
        user=user,
    )


def choose(rfq, *picks, user=None):
    rfq = fresh(rfq)
    line = rfq.lines.get()
    return services.select_winners(
        rfq.number,
        [
            {"rfq_line": line.pk, "rfq_supplier": entry(rfq, s).pk, "qty": q, "reason": r}
            for s, q, r in picks
        ],
        version=rfq.version,
        user=user,
    )


@pytest.fixture
def trio(item):
    a, b, c = supplier("A"), supplier("B", "USD"), supplier("C")
    rfq = sent_rfq(item, a, b, c)
    quote(rfq, a, 520, 5)  # AED 5.20/kg, on time
    quote(rfq, b, 125000, 30, uom="TON", conversion=D(1000))  # USD 1,250/t
    quote(rfq, c, 490, 12)  # one day late
    return fresh(rfq), a, b, c


@pytest.mark.django_db
def test_suggestions_put_preferred_first_and_hide_blacklisted(item):
    plain, preferred = supplier("A"), supplier("B")
    held, banned = supplier("C", status="ON_HOLD"), supplier("D", status="BLACKLISTED")
    for s, star in ((plain, False), (preferred, True), (held, False), (banned, False)):
        ItemSupplier.objects.create(item=item, supplier=s, purchase_uom="kg", preferred=star)
    rows = selectors.suggest_suppliers([item.pk])
    assert [(r["code"], r["on_hold"]) for r in rows] == [("B", False), ("A", False), ("C", True)]
    rfq = services.create_rfq([approved_line(item).pk])
    with pytest.raises(DomainError) as exc:
        services.send_rfq(rfq.number, [banned.pk], version=rfq.version)
    assert exc.value.error_code == "blacklisted"


@pytest.mark.django_db
def test_only_free_approved_lines_and_cancel_releases_them(item):
    line = approved_line(item)
    draft = services.create_pr([{"item_ref": item.ref, "qty": D(1)}]).lines.get()
    with pytest.raises(DomainError):
        services.create_rfq([draft.pk])
    rfq = services.create_rfq([line.pk])
    with pytest.raises(DomainError) as exc:
        services.create_rfq([line.pk])
    assert exc.value.error_code == "already_in_rfq"
    assert selectors.get_approved_pr_lines()[0]["rfq_number"] == rfq.number
    pr = line.requisition
    with pytest.raises(DomainError) as exc:
        services.cancel_pr(pr.number, version=pr.version)
    assert exc.value.error_code == "in_rfq"
    services.cancel_rfq(rfq.number, version=rfq.version)
    assert selectors.get_approved_pr_lines()[0]["rfq_number"] == ""
    services.create_rfq([line.pk])


@pytest.mark.django_db
def test_send_mails_both_files(item):
    rfq = sent_rfq(item, supplier("A"))
    assert rfq.status == "SENT"
    names = [a[0] for a in mail.outbox[0].attachments]
    assert names == [f"{rfq.number}.pdf", f"{rfq.number}-quote.xlsx"]
    assert mail.outbox[0].attachments[0][1].startswith(b"%PDF")


@pytest.mark.django_db
def test_comparison_converts_currency_and_unit_and_recommends_on_time(trio):
    rfq, a, b, c = trio
    assert rfq.status == "ALL_RECEIVED"
    offers = {o["rfq_supplier"]: o for o in selectors.compare_rfq(rfq)["lines"][0]["offers"]}
    oa, ob, oc = (offers[entry(rfq, s).pk] for s in (a, b, c))
    assert ob["price_aed"] == D("459.0625")  # 1,250 USD/t in fils per kg
    assert (oa["late_by_days"], ob["late_by_days"], oc["late_by_days"]) == (0, 19, 1)
    assert (ob["lowest"], oa["fastest"], oa["recommended"], ob["recommended"]) == (
        True,
        True,
        True,
        False,
    )
    assert oa["total_aed"] == 780_000


@pytest.mark.django_db
def test_when_nobody_is_on_time_the_earliest_is_recommended(item):
    cheap, soon = supplier("A"), supplier("B")
    rfq = sent_rfq(item, cheap, soon)
    quote(rfq, cheap, 100, 40)
    quote(rfq, soon, 900, 20)
    offers = selectors.compare_rfq(fresh(rfq))["lines"][0]["offers"]
    assert [o["rfq_supplier"] for o in offers if o["recommended"]] == [entry(rfq, soon).pk]


@pytest.mark.django_db
def test_reason_rules_split_quantities_and_po_lines(trio):
    rfq, a, b, c = trio
    for picks, code in (
        ([(a, D(1500), "")], "reason_required"),  # not the lowest
        ([(b, D(1500), "")], "reason_required"),  # late
        ([(a, D(1000), "on time")], "qty_mismatch"),
    ):
        with pytest.raises(DomainError) as exc:
            choose(rfq, *picks)
        assert exc.value.error_code == code
    choose(rfq, (a, D(1000), "needed on time"), (b, D(500), "cheaper balance"))
    assert fresh(rfq).status == "EVALUATED"
    choose(rfq, (a, D(1500), "needed on time"))
    groups = selectors.get_selected_lines_for_po(fresh(rfq))
    assert [(g["supplier_code"], g["lines"][0]["qty"]) for g in groups] == [("A", 1500)]

    # Changing the chosen quote reopens the line.
    quote(rfq, a, 530, 5)
    assert fresh(rfq).status == "ALL_RECEIVED"
    assert selectors.get_selected_lines_for_po(fresh(rfq)) == []


@pytest.mark.django_db
def test_expired_declined_and_cannot_supply_are_never_offered(item):
    a, b, c = supplier("A"), supplier("B"), supplier("C")
    rfq = sent_rfq(item, a, b, c)
    today = timezone.localdate()
    quote(
        rfq,
        a,
        100,
        1,
        quote_date=today - timedelta(days=9),
        valid_until=today - timedelta(days=1),
    )
    assert entry(rfq, a).status == "EXPIRED"
    rfq = fresh(rfq)
    services.record_quote(
        rfq.number,
        entry(rfq, b).pk,
        {},
        [{"rfq_line": rfq.lines.get().pk, "can_supply": False}],
        version=rfq.version,
        attachment=PDF,
    )
    rfq = fresh(rfq)
    services.mark_no_response(rfq.number, entry(rfq, c).pk, version=rfq.version)
    offers = selectors.compare_rfq(fresh(rfq))["lines"][0]["offers"]
    assert not any(o["eligible"] or o["recommended"] for o in offers)
    with pytest.raises(DomainError):
        choose(rfq, (a, D(1500), "x"))


@pytest.mark.django_db
def test_fx_rate_is_a_snapshot_and_attachment_is_required(item):
    s = supplier("A", "USD")
    rfq = sent_rfq(item, s)
    with pytest.raises(DomainError) as exc:
        services.record_quote(
            rfq.number,
            entry(rfq, s).pk,
            {},
            [{"rfq_line": rfq.lines.get().pk, "unit_price": 100}],
            version=rfq.version,
        )
    assert exc.value.error_code == "attachment_required"
    quote(rfq, s, 100, 3)
    Currency.objects.filter(code="USD").update(rate_to_aed=D("4"))
    quote(rfq, s, 100, 3)
    assert entry(rfq, s).fx_rate_to_aed == D("3.6725")


@pytest.mark.django_db
def test_large_values_need_a_different_selector(trio, settings):
    rfq, a, _b, _c = trio
    settings.PURCHASE_APPROVAL_LIMIT_AED = 100
    user = client_with("e@example.com", "rfq.select").handler._force_user
    e = entry(rfq, a)
    e.entered_by = user
    e.save()
    with pytest.raises(DomainError) as exc:
        choose(rfq, (a, D(1500), "on time"), user=user)
    assert exc.value.error_code == "selection_not_allowed"


def filled(content, **cells):
    """Return the template with extra cells typed in, as a spreadsheet program would."""
    parsed = documents.read_cells(content)
    parsed.update(cells)
    import io
    import re
    import zipfile
    from xml.sax.saxutils import escape

    rows: dict = {}
    for ref, value in parsed.items():
        n = int(re.sub(r"\D", "", ref))
        rows.setdefault(n, []).append(
            f'<c r="{ref}" t="inlineStr"><is><t>{escape(str(value))}</t></is></c>'
        )
    xml = (
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
        + "".join(f'<row r="{n}">{"".join(c)}</row>' for n, c in sorted(rows.items()))
        + "</sheetData></worksheet>"
    )
    out = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(content)) as src, zipfile.ZipFile(out, "w") as dst:
        for name in src.namelist():
            data = xml if name == "xl/worksheets/sheet1.xml" else src.read(name)
            dst.writestr(name, data)
    return out.getvalue()


@pytest.mark.django_db
def test_excel_round_trip_through_the_api(item):
    s = supplier("A")
    rfq = sent_rfq(item, s)
    client = client_with("r@example.com", "rfq.view", "rfq.create")
    one = f"{BASE}rfqs/{rfq.number}/suppliers/{entry(rfq, s).pk}/"
    download = client.get(f"{one}files/template/").json()
    template = base64.b64decode(download["content"])

    def upload(content, name="q.xlsx"):
        body = {
            "version": fresh(rfq).version,
            "file": {"name": name, "content": base64.b64encode(content).decode()},
        }
        return client.post(f"{one}import/", body, format="json")

    assert upload(b"not a workbook").json()["error"]["code"] == "invalid_file"
    bad = upload(filled(template, H11="abc", K11="2.5", C5="soon"))
    assert bad.json()["error"]["code"] == "invalid_rows"
    assert [r["row"] for r in bad.json()["error"]["details"]["rows"]] == [5, 11, 11]
    assert entry(rfq, s).status == "SENT"  # nothing saved
    assert upload(template).json()["error"]["details"]["rows"][0]["error"] == "No line has a price."

    done = upload(filled(template, C3="Q-77", H11="5,200", I11="t", J11="1000", K11="5"))
    assert done.status_code == 200, done.content
    got = done.json()["entries"][0]
    assert (got["status"], got["entry_method"], got["quote_ref"]) == ("RECEIVED", "EXCEL", "Q-77")
    assert got["quotes"][0]["unit_price"] == 520_000
    assert selectors.compare_rfq(fresh(rfq))["lines"][0]["offers"][0]["price_aed"] == 520
    assert client.get(f"{one}files/attachment/").json()["name"] == "q.xlsx"


@pytest.mark.django_db
def test_seed_scenario_through_the_api():
    from apps.inventory import services as inventory
    from apps.inventory.temp_mr.seed import seed_temp_requests
    from apps.purchase.seed import run

    seed_masters()
    currency("AED", "1")
    currency("USD", "3.6725")
    inventory.seed_opening_stock()
    seed_temp_requests()
    run(None)
    assert run(None)["created"] == 0

    client = client_with("s@example.com", "rfq.view", "rfq.select", "rfq.create", "rfq.send")
    url = f"{BASE}rfqs/"
    rows = client.get(f"{url}?search=1.5").json()["results"]
    one = f"{url}{rows[0]['number']}/"
    compare = client.get(f"{one}compare/").json()
    names = {s["rfq_supplier"]: s["name"] for s in compare["suppliers"]}
    offers = {names[o["rfq_supplier"]].split()[0]: o for o in compare["lines"][0]["offers"]}
    assert (offers["Ningbo"]["lowest"], offers["Ningbo"]["late_by_days"]) == (True, 19)
    assert offers["Malabar"]["late_by_days"] == 1
    assert offers["Al"]["recommended"] and offers["Al"]["late_by_days"] == 0

    version = client.get(one).json()["version"]
    refused = client.post(f"{one}select-recommended/", {"version": version}, format="json")
    assert refused.json()["error"]["code"] == "reason_required"
    done = client.post(
        f"{one}select-recommended/",
        {"version": version, "reason": "Only on-time offer"},
        format="json",
    ).json()
    assert done["status"] == "EVALUATED"
    assert [(g["supplier_name"], g["lines"][0]["qty"]) for g in done["selected"]] == [
        ("Al Noor Wire Industries LLC", 1500)
    ]
    overview = client.get(f"{url}overview/").json()
    assert overview["status_counts"]["EVALUATED"] == 1
    other = client.get(f"{url}?status=SENT").json()["results"][0]
    entries = client.get(f"{url}{other['number']}/").json()["entries"]
    assert sorted(e["status"] for e in entries) == ["EXPIRED", "NO_RESPONSE"]
    assert client.get(f"{BASE}rfqs/supplier-options/").status_code == 200
    assert client_with("n@example.com").get(url).status_code == 403
