"""Files on purchase documents: one place for rules, storage and who may do what.

Other apps never touch `Document`; they ask for a document's files by owner type and number.
"""

import mimetypes

from django.core.files.base import ContentFile
from django.db import transaction

from apps.core.auth import has_permission
from apps.core.exceptions import DomainError

from .models import RFQ, Document

MAX_BYTES = 10 * 1024 * 1024
ALLOWED = {"pdf", "xlsx", "xls", "jpg", "jpeg", "png"}
# Leading bytes each type must start with; "xls" has several flavours, so it is only named.
SIGNATURES = {
    "pdf": b"%PDF",
    "xlsx": b"PK",
    "png": b"\x89PNG",
    "jpg": b"\xff\xd8",
    "jpeg": b"\xff\xd8",
}
Kind = Document.Kind
Owner = Document.Owner

# Permission codes in `purchase/permissions.py`.
DELETE_ANY = "document.delete_any"


def _error(message, code, status_code=400):
    return DomainError(message, code=code, status_code=status_code)


class Parent:
    """What a document needs to know about the thing it is attached to."""

    def __init__(self, view, write, editable):
        self.view, self.write, self.editable = view, write, editable


def _rfq_parent(ref):
    rfq = RFQ.objects.filter(number=ref).first()
    if rfq is None:
        return None
    live = rfq.status not in (RFQ.Status.CLOSED, RFQ.Status.CANCELLED)
    return Parent("rfq.view", "rfq.create", live)


def _po_parent(ref):
    from .models import PurchaseOrder

    po = PurchaseOrder.objects.filter(number=ref).first()
    if po is None:
        return None
    # Files may be added until the order is finished; deletion needs a draft.
    return Parent(
        "purchase_order.view",
        "purchase_order.create",
        po.status == PurchaseOrder.Status.DRAFT,
    )


def _supplier_parent(ref):
    from .models import Supplier

    found = Supplier.objects.filter(code=ref, is_active=True).first()
    return Parent("supplier.view", "supplier.edit", True) if found else None


def _receipt_parent(ref):
    from .models import MaterialReceipt

    found = MaterialReceipt.objects.filter(number=ref).first()
    if found is None:
        return None
    draft = found.status == MaterialReceipt.Status.DRAFT
    return Parent("receiving.view", "receiving.create", draft)


def _inspection_parent(ref):
    from .models import Inspection

    found = Inspection.objects.filter(number=ref).first()
    if found is None:
        return None
    # Photos may be removed only until the inspection is completed.
    draft = found.status == Inspection.Status.DRAFT
    return Parent("qc.view", "qc.inspect", draft)


_PARENTS = {
    Owner.RFQ: _rfq_parent,
    Owner.PO: _po_parent,
    Owner.SUPPLIER: _supplier_parent,
    Owner.RECEIPT: _receipt_parent,
    Owner.INSPECTION: _inspection_parent,
}


def parent_of(owner_type, owner_ref) -> Parent:
    finder = _PARENTS.get(owner_type)
    found = finder(owner_ref) if finder else None
    if found is None:
        raise _error("Unknown document.", "not_found", 404)
    return found


def _extension(name) -> str:
    return name.rsplit(".", 1)[-1].lower() if "." in name else ""


def check_file(name, content: bytes):
    ext = _extension(name)
    if ext not in ALLOWED:
        raise _error("Attach a PDF, Excel file or image (jpg, png).", "attachment_type")
    if not content:
        raise _error(f"{name} is empty.", "attachment_required")
    if len(content) > MAX_BYTES:
        raise _error(f"{name} is larger than 10 MB.", "attachment_too_large")
    expected = SIGNATURES.get(ext)
    if expected and not content.startswith(expected):
        raise _error(f"{name} is not a valid .{ext} file.", "attachment_type")


@transaction.atomic
def save_document(
    owner_type,
    owner_ref,
    doc_type,
    name,
    content: bytes,
    *,
    user=None,
    supplier=None,
    replace=False,
) -> Document:
    """Store a file. With `replace`, earlier files of that type for the same supplier retire."""
    check_file(name, content)
    if replace:
        old = Document.objects.filter(
            owner_type=owner_type, owner_ref=owner_ref, doc_type=doc_type, is_active=True
        )
        old = old.filter(supplier=supplier) if supplier else old
        for doc in old:
            doc.is_active = False
            doc.save(user=user)
    document = Document(
        owner_type=owner_type,
        owner_ref=owner_ref,
        doc_type=doc_type,
        original_name=name[:200],
        content_type=mimetypes.guess_type(name)[0] or "application/octet-stream",
        size=len(content),
        supplier=supplier,
    )
    document.file.save(name[-120:], ContentFile(content), save=False)
    document.save(user=user)
    return document


def upload_other(owner_type, owner_ref, name, content: bytes, *, user) -> Document:
    parent = parent_of(owner_type, owner_ref)
    if not has_permission(user, parent.write):
        raise _error("You cannot add files here.", "forbidden", 403)
    return save_document(owner_type, owner_ref, Kind.OTHER, name, content, user=user)


def can_delete(document, user, parent=None) -> bool:
    parent = parent or parent_of(document.owner_type, document.owner_ref)
    return (
        document.is_active
        and document.doc_type not in Document.GENERATED
        and document.doc_type != Kind.QUOTATION
        and parent.editable
        and has_permission(user, parent.write)
        and (document.created_by_id == user.pk or has_permission(user, DELETE_ANY))
    )


@transaction.atomic
def delete_document(document_id, *, user) -> None:
    document = Document.objects.select_for_update().filter(pk=document_id, is_active=True).first()
    if document is None:
        raise _error("Unknown file.", "not_found", 404)
    parent = parent_of(document.owner_type, document.owner_ref)
    if not has_permission(user, parent.view):
        raise _error("Unknown file.", "not_found", 404)
    if not can_delete(document, user, parent):
        raise _error("This file cannot be deleted.", "document_locked", 403)
    document.is_active = False
    document.save(user=user)


def documents_for(owner_type, owner_ref, *, user) -> list[dict]:
    parent = parent_of(owner_type, owner_ref)
    if not has_permission(user, parent.view):
        raise _error("You cannot view these files.", "forbidden", 403)
    rows = Document.objects.filter(
        owner_type=owner_type, owner_ref=owner_ref, is_active=True
    ).select_related("supplier", "created_by")
    return [
        {
            "id": d.pk,
            "doc_type": d.doc_type,
            "name": d.original_name,
            "content_type": d.content_type,
            "size": d.size,
            "supplier_id": d.supplier_id,
            "supplier": d.supplier.name if d.supplier else "",
            "uploaded_by": (getattr(d.created_by, "full_name", "") or d.created_by.email)
            if d.created_by
            else "System",
            "uploaded_at": d.created_at,
            "can_delete": can_delete(d, user, parent),
        }
        for d in rows
    ]


def open_document(document_id, *, user) -> Document:
    """The row for a download, once the caller is allowed to see its parent."""
    document = Document.objects.filter(pk=document_id, is_active=True).first()
    if document is None:
        raise _error("Unknown file.", "not_found", 404)
    parent = parent_of(document.owner_type, document.owner_ref)
    if not has_permission(user, parent.view):
        raise _error("Unknown file.", "not_found", 404)
    return document


def quotation_for(owner_ref, supplier) -> Document | None:
    return Document.objects.filter(
        owner_type=Owner.RFQ,
        owner_ref=owner_ref,
        doc_type=Kind.QUOTATION,
        supplier=supplier,
        is_active=True,
    ).first()
