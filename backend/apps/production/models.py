"""Production-owned masters and versioned engineering documents."""

from decimal import Decimal

from django.conf import settings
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
