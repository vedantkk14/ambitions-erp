import pytest
from django.core.files.uploadedfile import SimpleUploadedFile

from apps.inventory.tests.test_ledger import client_with, make_item
from apps.purchase import document_services as docs
from apps.purchase.models import Document
from apps.purchase.tests.test_rfq import (  # noqa: F401
    PDF,
    fresh,
    media,
    quote,
    sent_rfq,
    supplier,
)

BASE = "/api/v1/purchase/documents/"


@pytest.fixture
def item(db):
    return make_item("PVC-1")


def upload(client, owner, name="note.pdf", content=b"%PDF-1.4 note", kind="RFQ"):
    return client.post(
        BASE,
        {"owner_type": kind, "owner_id": owner, "file": SimpleUploadedFile(name, content)},
        format="multipart",
    )


@pytest.mark.django_db
def test_sending_and_quoting_keep_the_files(item):
    a = supplier("A")
    rfq = sent_rfq(item, a)
    quote(rfq, a, 520, 5)
    kinds = sorted(Document.objects.filter(owner_ref=rfq.number).values_list("doc_type", flat=True))
    assert kinds == ["EXCEL_TEMPLATE", "QUOTATION", "RFQ_SENT"]
    again = quote(rfq, a, 500, 5)  # a re-entered quote replaces the old file
    assert (
        Document.objects.filter(owner_ref=rfq.number, doc_type="QUOTATION", is_active=True).count()
        == 1
    )
    assert again.attachment_name == "quote.pdf"
    doc = Document.objects.get(owner_ref=rfq.number, doc_type="QUOTATION", is_active=True)
    assert doc.file.name.startswith(f"rfq/{rfq.number}/")
    assert doc.supplier == a


@pytest.mark.django_db
def test_upload_download_and_permissions(item):
    a = supplier("A")
    rfq = sent_rfq(item, a)
    writer = client_with("w@example.com", "rfq.view", "rfq.create")
    reader = client_with("r@example.com", "rfq.view")
    nobody = client_with("n@example.com")

    made = upload(writer, rfq.number)
    assert made.status_code == 201, made.content
    pk = made.json()["id"]
    assert made.json()["can_delete"] is True
    assert upload(reader, rfq.number).status_code == 403
    assert nobody.get(BASE, {"owner_type": "RFQ", "owner_id": rfq.number}).status_code == 403
    assert nobody.get(f"{BASE}{pk}/download/").status_code == 404

    listed = reader.get(BASE, {"owner_type": "RFQ", "owner_id": rfq.number}).json()
    assert {d["doc_type"] for d in listed} == {"OTHER", "RFQ_SENT", "EXCEL_TEMPLATE"}
    assert all(d["can_delete"] is False for d in listed)  # readers and generated files
    got = reader.get(f"{BASE}{pk}/download/")
    assert got.status_code == 200
    assert b"".join(got.streaming_content).startswith(b"%PDF")
    assert "attachment" in got["Content-Disposition"]
    assert "inline" in reader.get(f"{BASE}{pk}/download/", {"inline": "1"})["Content-Disposition"]

    assert reader.delete(f"{BASE}{pk}/").status_code == 403
    other_writer = client_with("w2@example.com", "rfq.view", "rfq.create")
    assert other_writer.delete(f"{BASE}{pk}/").status_code == 403  # not the uploader
    assert writer.delete(f"{BASE}{pk}/").status_code == 204
    assert writer.get(f"{BASE}{pk}/download/").status_code == 404


@pytest.mark.django_db
def test_admin_may_delete_and_closed_documents_are_locked(item):
    a = supplier("A")
    rfq = sent_rfq(item, a)
    writer = client_with("w@example.com", "rfq.view", "rfq.create")
    admin = client_with("a@example.com", "rfq.view", "rfq.create", "document.delete_any")
    pk = upload(writer, rfq.number).json()["id"]
    assert admin.delete(f"{BASE}{pk}/").status_code == 204

    pk = upload(writer, rfq.number).json()["id"]
    rfq = fresh(rfq)
    rfq.status = "CANCELLED"
    rfq.save()
    assert writer.delete(f"{BASE}{pk}/").status_code == 403
    assert upload(writer, rfq.number).status_code == 201  # files may still be added for the record
    listed = writer.get(BASE, {"owner_type": "RFQ", "owner_id": rfq.number}).json()
    assert not any(d["can_delete"] for d in listed)


@pytest.mark.django_db
def test_file_rules(item):
    a = supplier("A")
    rfq = sent_rfq(item, a)
    writer = client_with("w@example.com", "rfq.view", "rfq.create")
    assert upload(writer, rfq.number, "x.exe", b"MZ").json()["error"]["code"] == "attachment_type"
    assert (
        upload(writer, rfq.number, "x.pdf", b"not a pdf").json()["error"]["code"]
        == "attachment_type"
    )
    assert upload(writer, rfq.number, "x.pdf", b"").json()["error"]["code"] == "attachment_required"
    big = b"%PDF" + b"0" * docs.MAX_BYTES
    assert (
        upload(writer, rfq.number, "x.pdf", big).json()["error"]["code"] == "attachment_too_large"
    )
    assert upload(writer, "RFQ-9999-0001").status_code == 404
    assert upload(writer, rfq.number, kind="XX").status_code == 404
    assert upload(writer, rfq.number, "pic.png", b"\x89PNG\r\n").status_code == 201
