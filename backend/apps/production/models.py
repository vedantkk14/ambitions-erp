"""Production-owned masters and versioned engineering documents."""

from decimal import Decimal

from django.conf import settings
from django.contrib.postgres.constraints import ExclusionConstraint
from django.contrib.postgres.fields import DateTimeRangeField, RangeOperators
from django.core.validators import MinValueValidator
from django.db import models
from django.db.models import Q
from django.db.models.functions import Upper

from apps.core.models import BaseModel

POSITIVE = MinValueValidator(Decimal("0.0001"))


def default_weekdays():
    return [0, 1, 2, 3, 4]


class NamedMaster(BaseModel):
    code = models.CharField(max_length=40)
    name = models.CharField(max_length=160)

    class Meta:
        abstract = True
        ordering = ["code", "pk"]
        constraints = [models.UniqueConstraint(Upper("code"), name="production_%(class)s_code_ci")]

    def __str__(self):
        return f"{self.code} - {self.name}"


class Shift(NamedMaster):
    start_time = models.TimeField()
    end_time = models.TimeField()
    break_minutes = models.PositiveSmallIntegerField(default=30)


class WorkCentre(NamedMaster):
    description = models.TextField(blank=True)
    wip_location = models.ForeignKey(
        "core.Location", on_delete=models.PROTECT, null=True, blank=True
    )
    default_shift = models.ForeignKey(Shift, on_delete=models.PROTECT, null=True, blank=True)


class Machine(NamedMaster):
    class Type(models.TextChoices):
        WIRE_DRAWING = "WIRE_DRAWING", "Wire drawing"
        WEAVING = "WEAVING", "Weaving"
        WELDING = "WELDING", "Welding"
        COATING = "COATING", "Coating"
        CUTTING = "CUTTING", "Cutting"
        BENDING = "BENDING", "Bending"
        FABRICATION = "FABRICATION", "Fabrication"
        PACKING = "PACKING", "Packing"
        OTHER = "OTHER", "Other"

    class Status(models.TextChoices):
        AVAILABLE = "AVAILABLE", "Available"
        RUNNING = "RUNNING", "Running"
        IDLE = "IDLE", "Idle"
        BREAKDOWN = "BREAKDOWN", "Breakdown"
        MAINTENANCE = "MAINTENANCE", "Maintenance"
        RETIRED = "RETIRED", "Retired"

    work_centre = models.ForeignKey(WorkCentre, on_delete=models.PROTECT, related_name="machines")
    machine_type = models.CharField(max_length=20, choices=Type.choices, default=Type.OTHER)
    make = models.CharField(max_length=100, blank=True)
    model = models.CharField(max_length=100, blank=True)
    serial_no = models.CharField(max_length=100, blank=True)
    capacity_per_hour = models.DecimalField(
        max_digits=18, decimal_places=4, null=True, blank=True, validators=[POSITIVE]
    )
    capacity_uom = models.ForeignKey(
        "catalog.UnitOfMeasure", on_delete=models.PROTECT, null=True, blank=True
    )
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.AVAILABLE)

    class Meta(NamedMaster.Meta):
        constraints = [
            *NamedMaster.Meta.constraints,
            models.CheckConstraint(
                condition=Q(capacity_per_hour__isnull=True)
                | (Q(capacity_per_hour__gt=0) & Q(capacity_uom__isnull=False)),
                name="production_machine_capacity",
            ),
        ]


class WorkingCalendar(BaseModel):
    singleton = models.PositiveSmallIntegerField(default=1, unique=True, editable=False)
    working_weekdays = models.JSONField(default=default_weekdays)
    active_shifts = models.ManyToManyField(Shift, blank=True)

    class Meta:
        constraints = [
            models.CheckConstraint(condition=Q(singleton=1), name="production_single_calendar")
        ]


class Holiday(BaseModel):
    date = models.DateField(unique=True)
    name = models.CharField(max_length=160)

    class Meta:
        ordering = ["date"]


class Operator(BaseModel):
    employee_code = models.CharField(max_length=40, unique=True)
    full_name = models.CharField(max_length=160)
    phone = models.CharField(max_length=30, blank=True)
    user = models.OneToOneField(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, null=True, blank=True
    )
    primary_work_centre = models.ForeignKey(WorkCentre, on_delete=models.PROTECT)
    shift = models.ForeignKey(Shift, on_delete=models.PROTECT)
    skills = models.ManyToManyField(WorkCentre, related_name="skilled_operators", blank=True)

    class Meta:
        ordering = ["employee_code"]


class ReasonCode(NamedMaster):
    class Category(models.TextChoices):
        SCRAP = "SCRAP", "Scrap"
        REWORK = "REWORK", "Rework"
        REJECTION = "REJECTION", "Rejection"
        DOWNTIME = "DOWNTIME", "Downtime"
        HOLD = "HOLD", "Hold"

    category = models.CharField(max_length=20, choices=Category.choices)
    requires_note = models.BooleanField(default=False)

    class Meta(NamedMaster.Meta):
        constraints = [
            models.UniqueConstraint(
                Upper("code"), "category", name="production_reason_category_code"
            )
        ]


class MachineStatusLog(BaseModel):
    machine = models.ForeignKey(Machine, on_delete=models.PROTECT, related_name="status_logs")
    from_status = models.CharField(max_length=20)
    to_status = models.CharField(max_length=20)
    reason = models.ForeignKey(ReasonCode, on_delete=models.PROTECT, null=True, blank=True)
    note = models.TextField(blank=True)
    started_at = models.DateTimeField()
    ended_at = models.DateTimeField(null=True, blank=True)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, null=True)

    class Meta:
        ordering = ["-started_at", "-pk"]
        constraints = [
            models.UniqueConstraint(
                fields=["machine"],
                condition=Q(ended_at__isnull=True),
                name="production_machine_one_open_log",
            )
        ]


class EngineeringDocument(BaseModel):
    class Status(models.TextChoices):
        DRAFT = "DRAFT", "Draft"
        ACTIVE = "ACTIVE", "Active"
        ARCHIVED = "ARCHIVED", "Archived"

    item = models.ForeignKey("catalog.Item", on_delete=models.PROTECT, related_name="+")
    # BaseModel.version is the optimistic-lock token; revision is the per-item BOM/routing version.
    revision = models.PositiveIntegerField(editable=False)
    status = models.CharField(max_length=12, choices=Status.choices, default=Status.DRAFT)
    effective_from = models.DateField(null=True, blank=True)
    notes = models.TextField(blank=True)

    class Meta:
        abstract = True
        ordering = ["item_id", "-revision"]
        constraints = [
            models.UniqueConstraint(
                fields=["item", "revision"], name="production_%(class)s_item_revision"
            ),
            models.UniqueConstraint(
                fields=["item"],
                condition=Q(status="ACTIVE"),
                name="production_%(class)s_one_active",
            ),
        ]


class Routing(EngineeringDocument):
    pass


class RoutingOperation(BaseModel):
    routing = models.ForeignKey(Routing, on_delete=models.PROTECT, related_name="operations")
    sequence = models.PositiveIntegerField()
    name = models.CharField(max_length=160)
    work_centre = models.ForeignKey(WorkCentre, on_delete=models.PROTECT)
    default_machine = models.ForeignKey(Machine, on_delete=models.PROTECT, null=True, blank=True)
    setup_minutes = models.PositiveIntegerField(default=0)
    run_minutes_per_unit = models.DecimalField(
        max_digits=18, decimal_places=4, validators=[POSITIVE]
    )
    is_qc_point = models.BooleanField(default=False)
    instructions = models.TextField(blank=True)

    class Meta:
        ordering = ["sequence"]
        constraints = [
            models.UniqueConstraint(
                fields=["routing", "sequence"],
                condition=Q(is_active=True),
                name="production_operation_sequence",
            ),
            models.CheckConstraint(
                condition=Q(sequence__gt=0) & Q(run_minutes_per_unit__gt=0),
                name="production_operation_positive",
            ),
        ]


class BOM(EngineeringDocument):
    base_quantity = models.DecimalField(max_digits=18, decimal_places=4, validators=[POSITIVE])
    base_uom = models.ForeignKey("catalog.UnitOfMeasure", on_delete=models.PROTECT)
    qty_base = models.DecimalField(max_digits=18, decimal_places=4)
    routing = models.ForeignKey(Routing, on_delete=models.PROTECT, null=True, blank=True)

    class Meta(EngineeringDocument.Meta):
        constraints = [
            *EngineeringDocument.Meta.constraints,
            models.CheckConstraint(
                condition=Q(base_quantity__gt=0) & Q(qty_base__gt=0),
                name="production_bom_positive",
            ),
        ]


class BOMLine(BaseModel):
    bom = models.ForeignKey(BOM, on_delete=models.PROTECT, related_name="lines")
    sequence = models.PositiveIntegerField(default=10)
    component = models.ForeignKey("catalog.Item", on_delete=models.PROTECT)
    quantity = models.DecimalField(max_digits=18, decimal_places=4, validators=[POSITIVE])
    uom = models.ForeignKey("catalog.UnitOfMeasure", on_delete=models.PROTECT)
    qty_base = models.DecimalField(max_digits=18, decimal_places=4)
    scrap_pct = models.DecimalField(max_digits=7, decimal_places=4, default=0)
    operation_sequence = models.PositiveIntegerField(null=True, blank=True)
    notes = models.TextField(blank=True)

    class Meta:
        ordering = ["sequence", "pk"]
        constraints = [
            models.UniqueConstraint(
                fields=["bom", "component", "operation_sequence"],
                nulls_distinct=False,
                condition=Q(is_active=True),
                name="production_bom_component_operation",
            ),
            models.CheckConstraint(
                condition=Q(quantity__gt=0)
                & Q(qty_base__gt=0)
                & Q(scrap_pct__gte=0)
                & Q(scrap_pct__lt=100),
                name="production_bom_line_quantities",
            ),
        ]


class StatusHistory(BaseModel):
    document_type = models.CharField(max_length=40)
    document_id = models.PositiveBigIntegerField()
    from_status = models.CharField(max_length=20)
    to_status = models.CharField(max_length=20)
    reason = models.TextField(blank=True)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, null=True)
    at = models.DateTimeField()

    class Meta:
        ordering = ["at", "pk"]


class IdempotencyRecord(BaseModel):
    key = models.CharField(max_length=200)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    endpoint = models.CharField(max_length=300)
    request_hash = models.CharField(max_length=64)
    response_hash = models.CharField(max_length=64, blank=True)
    response = models.JSONField(default=dict)
    response_status = models.PositiveSmallIntegerField(default=200)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["key", "user", "endpoint"], name="production_idempotency_scope"
            )
        ]


class EngineeringLock(BaseModel):
    """Production-owned lock per item, serializing first revisions and activations."""

    item = models.OneToOneField("catalog.Item", on_delete=models.PROTECT)


class DemandSourceLock(BaseModel):
    source_type = models.CharField(max_length=3)
    source_id = models.PositiveBigIntegerField()

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["source_type", "source_id"],
                name="production_source_lock",
            )
        ]


class ProductionRequest(BaseModel):
    class Status(models.TextChoices):
        NEW = "NEW", "New"
        PLANNED = "PLANNED", "Planned"
        IN_PROGRESS = "IN_PROGRESS", "In progress"
        ON_HOLD = "ON_HOLD", "On hold"
        COMPLETED = "COMPLETED", "Completed"
        CANCELLED = "CANCELLED", "Cancelled"
        SHORT_CLOSED = "SHORT_CLOSED", "Short closed"

    class Priority(models.TextChoices):
        LOW = "LOW", "Low"
        NORMAL = "NORMAL", "Normal"
        HIGH = "HIGH", "High"
        URGENT = "URGENT", "Urgent"

    number = models.CharField(max_length=30, unique=True, editable=False)
    source_type = models.CharField(
        max_length=3, choices=[("SO", "Sales order"), ("MTS", "Replenishment")]
    )
    source_id = models.PositiveBigIntegerField()
    source_line_id = models.PositiveBigIntegerField(null=True, blank=True)
    item = models.ForeignKey("catalog.Item", on_delete=models.PROTECT)
    qty = models.DecimalField(max_digits=18, decimal_places=4, validators=[POSITIVE])
    uom = models.ForeignKey("catalog.UnitOfMeasure", on_delete=models.PROTECT)
    qty_base = models.DecimalField(max_digits=18, decimal_places=4)
    required_by = models.DateField()
    priority = models.CharField(max_length=8, choices=Priority.choices, default=Priority.NORMAL)
    status = models.CharField(max_length=15, choices=Status.choices, default=Status.NEW)
    bom = models.ForeignKey(BOM, on_delete=models.PROTECT, null=True, blank=True)
    routing = models.ForeignKey(Routing, on_delete=models.PROTECT, null=True, blank=True)
    needs_engineering = models.BooleanField(default=False)
    qty_planned_base = models.DecimalField(max_digits=18, decimal_places=4, default=0)
    qty_completed_base = models.DecimalField(max_digits=18, decimal_places=4, default=0)
    qty_accepted_base = models.DecimalField(max_digits=18, decimal_places=4, default=0)
    notes = models.TextField(blank=True)
    hold_reason = models.TextField(blank=True)
    cancel_reason = models.TextField(blank=True)
    held_from = models.CharField(max_length=15, blank=True)

    class Meta:
        ordering = ["-created_at", "-pk"]
        constraints = [
            models.UniqueConstraint(
                fields=["source_type", "source_id", "source_line_id"],
                nulls_distinct=False,
                condition=~Q(status="CANCELLED")
                & ~Q(source_type="MTS", source_id=0, source_line_id__isnull=True),
                name="production_request_live_source_line",
            ),
            models.CheckConstraint(
                condition=Q(qty__gt=0)
                & Q(qty_base__gt=0)
                & Q(qty_planned_base__gte=0)
                & Q(qty_planned_base__lte=models.F("qty_base")),
                name="production_request_quantities",
            ),
        ]


class WorkOrder(BaseModel):
    class Status(models.TextChoices):
        DRAFT = "DRAFT", "Draft"
        PLANNED = "PLANNED", "Planned"
        RELEASED = "RELEASED", "Released"
        IN_PROGRESS = "IN_PROGRESS", "In progress"
        COMPLETED = "COMPLETED", "Completed"
        CLOSED = "CLOSED", "Closed"
        ON_HOLD = "ON_HOLD", "On hold"
        CANCELLED = "CANCELLED", "Cancelled"

    number = models.CharField(max_length=30, unique=True, editable=False)
    production_request = models.ForeignKey(
        ProductionRequest, on_delete=models.PROTECT, related_name="work_orders"
    )
    item = models.ForeignKey("catalog.Item", on_delete=models.PROTECT)
    qty = models.DecimalField(max_digits=18, decimal_places=4, validators=[POSITIVE])
    uom = models.ForeignKey("catalog.UnitOfMeasure", on_delete=models.PROTECT)
    qty_base = models.DecimalField(max_digits=18, decimal_places=4)
    bom = models.ForeignKey(BOM, on_delete=models.PROTECT)
    routing = models.ForeignKey(Routing, on_delete=models.PROTECT)
    status = models.CharField(max_length=15, choices=Status.choices, default=Status.DRAFT)
    planned_start = models.DateTimeField(null=True, blank=True)
    planned_end = models.DateTimeField(null=True, blank=True)
    actual_start = models.DateTimeField(null=True, blank=True)
    actual_end = models.DateTimeField(null=True, blank=True)
    priority = models.CharField(
        max_length=8, choices=ProductionRequest.Priority.choices, default="NORMAL"
    )
    qty_good_base = models.DecimalField(max_digits=18, decimal_places=4, default=0)
    qty_rejected_base = models.DecimalField(max_digits=18, decimal_places=4, default=0)
    qty_scrap_base = models.DecimalField(max_digits=18, decimal_places=4, default=0)
    qty_accepted_base = models.DecimalField(max_digits=18, decimal_places=4, default=0)
    hold_reason = models.TextField(blank=True)
    close_reason = models.TextField(blank=True)
    held_from = models.CharField(max_length=15, blank=True)

    class Meta:
        ordering = ["-created_at", "-pk"]
        constraints = [
            models.CheckConstraint(
                condition=Q(qty__gt=0) & Q(qty_base__gt=0), name="production_wo_positive"
            )
        ]


class WorkOrderOperation(BaseModel):
    class Status(models.TextChoices):
        PENDING = "PENDING", "Pending"
        READY = "READY", "Ready"
        RUNNING = "RUNNING", "Running"
        PAUSED = "PAUSED", "Paused"
        DONE = "DONE", "Done"
        SKIPPED = "SKIPPED", "Skipped"

    work_order = models.ForeignKey(WorkOrder, on_delete=models.PROTECT, related_name="operations")
    sequence = models.PositiveIntegerField()
    name = models.CharField(max_length=160)
    work_centre = models.ForeignKey(WorkCentre, on_delete=models.PROTECT)
    setup_minutes = models.PositiveIntegerField(default=0)
    run_minutes_per_unit = models.DecimalField(max_digits=18, decimal_places=4)
    is_qc_point = models.BooleanField(default=False)
    instructions = models.TextField(blank=True)
    planned_machine = models.ForeignKey(Machine, on_delete=models.PROTECT, null=True, blank=True)
    machine_is_fixed = models.BooleanField(default=False)
    planned_start = models.DateTimeField(null=True, blank=True)
    planned_end = models.DateTimeField(null=True, blank=True)
    actual_start = models.DateTimeField(null=True, blank=True)
    actual_end = models.DateTimeField(null=True, blank=True)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.PENDING)

    class Meta:
        ordering = ["sequence", "pk"]
        constraints = [
            models.UniqueConstraint(
                fields=["work_order", "sequence"], name="production_wo_operation_sequence"
            )
        ]


class MachineBooking(BaseModel):
    machine = models.ForeignKey(Machine, on_delete=models.PROTECT, related_name="bookings")
    wo_operation = models.ForeignKey(
        WorkOrderOperation, on_delete=models.PROTECT, related_name="bookings"
    )
    period = DateTimeRangeField()
    at_risk = models.BooleanField(default=False)
    risk_reason = models.CharField(max_length=200, blank=True)

    class Meta:
        ordering = ["period", "pk"]
        constraints = [
            ExclusionConstraint(
                name="production_machine_no_overlap",
                expressions=[
                    ("machine", RangeOperators.EQUAL),
                    ("period", RangeOperators.OVERLAPS),
                ],
                condition=Q(is_active=True),
            )
        ]


class MaterialRequest(BaseModel):
    class Status(models.TextChoices):
        DRAFT = "DRAFT", "Draft"
        SUBMITTED = "SUBMITTED", "Submitted"
        PARTIALLY_RESERVED = "PARTIALLY_RESERVED", "Partially reserved"
        RESERVED = "RESERVED", "Reserved"
        PARTIALLY_ISSUED = "PARTIALLY_ISSUED", "Partially issued"
        ISSUED = "ISSUED", "Issued"
        CLOSED = "CLOSED", "Closed"
        CANCELLED = "CANCELLED", "Cancelled"

    number = models.CharField(max_length=30, unique=True, editable=False)
    work_order = models.OneToOneField(
        WorkOrder, on_delete=models.PROTECT, related_name="material_request"
    )
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.DRAFT)

    class Meta:
        ordering = ["-created_at", "-pk"]


class MaterialRequestLine(BaseModel):
    class Status(models.TextChoices):
        PENDING = "PENDING", "Pending"
        RESERVED = "RESERVED", "Reserved"
        PARTIAL = "PARTIAL", "Partially reserved"
        SHORT = "SHORT", "Short"

    material_request = models.ForeignKey(
        MaterialRequest, on_delete=models.PROTECT, related_name="lines"
    )
    operation_sequence = models.PositiveIntegerField(null=True, blank=True)
    item = models.ForeignKey("catalog.Item", on_delete=models.PROTECT)
    uom = models.ForeignKey("catalog.UnitOfMeasure", on_delete=models.PROTECT)
    required_base = models.DecimalField(max_digits=18, decimal_places=4, validators=[POSITIVE])
    reserved_base = models.DecimalField(max_digits=18, decimal_places=4, default=0)
    issued_base = models.DecimalField(max_digits=18, decimal_places=4, default=0)
    returned_base = models.DecimalField(max_digits=18, decimal_places=4, default=0)
    consumed_base = models.DecimalField(max_digits=18, decimal_places=4, default=0)
    shortage_base = models.DecimalField(max_digits=18, decimal_places=4, default=0)
    purchase_ref = models.CharField(max_length=60, blank=True)
    reservation_refs = models.JSONField(default=list, blank=True)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.PENDING)

    class Meta:
        ordering = ["operation_sequence", "pk"]
        constraints = [
            models.CheckConstraint(
                condition=Q(required_base__gt=0)
                & Q(reserved_base__gte=0)
                & Q(issued_base__gte=0)
                & Q(returned_base__gte=0)
                & Q(consumed_base__gte=0)
                & Q(shortage_base__gte=0)
                & Q(reserved_base__lte=models.F("required_base")),
                name="production_mr_line_quantities",
            ),
            models.CheckConstraint(
                condition=Q(issued_base__gte=models.F("consumed_base") + models.F("returned_base")),
                name="production_mr_line_wip_not_negative",
            ),
        ]


class JobCard(BaseModel):
    class Status(models.TextChoices):
        PENDING = "PENDING", "Pending"
        READY = "READY", "Ready"
        RUNNING = "RUNNING", "Running"
        PAUSED = "PAUSED", "Paused"
        DONE = "DONE", "Done"
        CANCELLED = "CANCELLED", "Cancelled"

    number = models.CharField(max_length=30, unique=True, editable=False)
    work_order = models.ForeignKey(WorkOrder, on_delete=models.PROTECT, related_name="job_cards")
    operation = models.ForeignKey(
        WorkOrderOperation, on_delete=models.PROTECT, related_name="job_cards"
    )
    planned_qty_base = models.DecimalField(max_digits=18, decimal_places=4, validators=[POSITIVE])
    machine = models.ForeignKey(
        Machine, on_delete=models.PROTECT, null=True, blank=True, related_name="job_cards"
    )
    shift = models.ForeignKey(Shift, on_delete=models.PROTECT, null=True, blank=True)
    operators = models.ManyToManyField(Operator, blank=True, related_name="job_cards")
    planned_start = models.DateTimeField(null=True, blank=True)
    planned_end = models.DateTimeField(null=True, blank=True)
    actual_start = models.DateTimeField(null=True, blank=True)
    actual_end = models.DateTimeField(null=True, blank=True)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.PENDING)
    hold_reason = models.TextField(blank=True)
    is_rework = models.BooleanField(default=False)
    rework_of = models.ForeignKey(
        "self", on_delete=models.PROTECT, null=True, blank=True, related_name="rework_cards"
    )

    class Meta:
        ordering = ["operation__sequence", "pk"]
        constraints = [
            models.UniqueConstraint(
                fields=["operation"],
                condition=Q(is_rework=False),
                name="production_jobcard_one_primary_per_operation",
            )
        ]


class JobCardTimeLog(BaseModel):
    job_card = models.ForeignKey(JobCard, on_delete=models.PROTECT, related_name="time_logs")
    started_at = models.DateTimeField()
    ended_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["started_at", "pk"]


class MaterialIssue(BaseModel):
    mr_line = models.ForeignKey(
        MaterialRequestLine, on_delete=models.PROTECT, related_name="issues"
    )
    qty_base = models.DecimalField(max_digits=18, decimal_places=4, validators=[POSITIVE])
    location = models.ForeignKey("core.Location", on_delete=models.PROTECT, null=True, blank=True)
    reason = models.TextField(blank=True)
    at = models.DateTimeField()

    class Meta:
        ordering = ["-at", "-pk"]


class MaterialReturn(BaseModel):
    mr_line = models.ForeignKey(
        MaterialRequestLine, on_delete=models.PROTECT, related_name="returns"
    )
    qty_base = models.DecimalField(max_digits=18, decimal_places=4, validators=[POSITIVE])
    location = models.ForeignKey("core.Location", on_delete=models.PROTECT, null=True, blank=True)
    reason = models.TextField(blank=True)
    at = models.DateTimeField()

    class Meta:
        ordering = ["-at", "-pk"]


class ProductionOutput(BaseModel):
    job_card = models.ForeignKey(JobCard, on_delete=models.PROTECT, related_name="outputs")
    shift = models.ForeignKey(Shift, on_delete=models.PROTECT, null=True, blank=True)
    good_base = models.DecimalField(max_digits=18, decimal_places=4, default=0)
    rejected_base = models.DecimalField(max_digits=18, decimal_places=4, default=0)
    scrap_base = models.DecimalField(max_digits=18, decimal_places=4, default=0)
    rejected_disposed_base = models.DecimalField(max_digits=18, decimal_places=4, default=0)
    rejected_reason = models.ForeignKey(
        ReasonCode, on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    scrap_reason = models.ForeignKey(
        ReasonCode, on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    note = models.TextField(blank=True)
    is_correction = models.BooleanField(default=False)
    corrects = models.ForeignKey(
        "self", on_delete=models.PROTECT, null=True, blank=True, related_name="corrections"
    )
    at = models.DateTimeField()

    class Meta:
        ordering = ["-at", "-pk"]
        constraints = [
            models.CheckConstraint(
                condition=Q(is_correction=True)
                | (Q(good_base__gte=0) & Q(rejected_base__gte=0) & Q(scrap_base__gte=0)),
                name="production_output_quantities_non_negative",
            ),
            models.CheckConstraint(
                condition=Q(rejected_disposed_base__gte=0),
                name="production_output_disposed_non_negative",
            ),
        ]


class QCChecklistParameter(BaseModel):
    item_type = models.ForeignKey(
        "catalog.ItemType", on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    material_type = models.ForeignKey(
        "catalog.MaterialType", on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    parameter = models.CharField(max_length=160)
    method = models.CharField(max_length=160, blank=True)
    min_value = models.DecimalField(max_digits=18, decimal_places=4, null=True, blank=True)
    max_value = models.DecimalField(max_digits=18, decimal_places=4, null=True, blank=True)
    unit = models.CharField(max_length=40, blank=True)
    mandatory = models.BooleanField(default=True)
    sequence = models.PositiveIntegerField(default=10)

    class Meta:
        ordering = ["sequence", "pk"]
        constraints = [
            models.CheckConstraint(
                condition=Q(item_type__isnull=False) | Q(material_type__isnull=False),
                name="production_qc_parameter_scope_required",
            )
        ]


class QCInspection(BaseModel):
    class Status(models.TextChoices):
        DRAFT = "DRAFT", "Draft"
        COMPLETED = "COMPLETED", "Completed"
        CANCELLED = "CANCELLED", "Cancelled"

    number = models.CharField(max_length=30, unique=True, editable=False)
    work_order = models.ForeignKey(
        WorkOrder, on_delete=models.PROTECT, related_name="qc_inspections"
    )
    qty_base = models.DecimalField(max_digits=18, decimal_places=4, validators=[POSITIVE])
    accepted_base = models.DecimalField(max_digits=18, decimal_places=4, default=0)
    rework_base = models.DecimalField(max_digits=18, decimal_places=4, default=0)
    scrap_base = models.DecimalField(max_digits=18, decimal_places=4, default=0)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.DRAFT)
    inspector = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    override_reason = models.TextField(blank=True)
    at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at", "-pk"]
        constraints = [
            models.CheckConstraint(
                condition=Q(accepted_base__gte=0) & Q(rework_base__gte=0) & Q(scrap_base__gte=0),
                name="production_qc_inspection_quantities",
            )
        ]


class QCResult(BaseModel):
    inspection = models.ForeignKey(QCInspection, on_delete=models.PROTECT, related_name="results")
    parameter = models.ForeignKey(QCChecklistParameter, on_delete=models.PROTECT, related_name="+")
    value = models.CharField(max_length=100, blank=True)
    passed = models.BooleanField(null=True)

    class Meta:
        ordering = ["parameter__sequence", "pk"]
