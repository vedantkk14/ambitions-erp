"""Give every stored quotation PDF a `Document` row. The files themselves are not moved."""

import mimetypes

from django.db import migrations


def move(apps, schema_editor):
    entry_model = apps.get_model("purchase", "RFQSupplier")
    document_model = apps.get_model("purchase", "Document")
    for entry in entry_model.objects.exclude(attachment="").select_related("rfq"):
        name = entry.attachment_name or entry.attachment.name.rsplit("/", 1)[-1]
        if document_model.objects.filter(
            owner_type="RFQ", owner_ref=entry.rfq.number, supplier_id=entry.supplier_id,
            doc_type="QUOTATION", file=entry.attachment.name,
        ).exists():  # fmt: skip
            continue
        try:
            size = entry.attachment.size
        except OSError:
            size = 0
        document_model.objects.create(
            owner_type="RFQ",
            owner_ref=entry.rfq.number,
            doc_type="QUOTATION",
            file=entry.attachment.name,
            original_name=name[:200],
            content_type=mimetypes.guess_type(name)[0] or "application/octet-stream",
            size=size,
            supplier_id=entry.supplier_id,
            created_by_id=entry.entered_by_id,
        )


class Migration(migrations.Migration):
    dependencies = [("purchase", "0003_documents")]
    operations = [migrations.RunPython(move, migrations.RunPython.noop)]
