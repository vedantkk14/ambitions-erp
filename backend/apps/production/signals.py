from django.dispatch import Signal

production_status_changed = Signal()

# Sales-facing contract (D4): request_id, source_type, source_id, source_line_id,
# status, qty_accepted. Distinct from `production_status_changed` above, which is the
# generic internal signal `services.common.transition()` sends for any document type
# with a different kwarg shape (document_type/document_id/from_status/to_status).
production_request_status_changed = Signal()
