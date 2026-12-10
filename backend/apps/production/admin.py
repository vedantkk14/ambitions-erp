"""Admin inspection only: business writes go through the permission-gated API."""

from django.contrib import admin

from apps.core.admin import BaseModelAdmin

from . import models


class ProductionAdmin(BaseModelAdmin):
    def get_readonly_fields(self, request, obj=None):
        return tuple(field.name for field in self.model._meta.fields)

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False


for model in [
    models.WorkCentre,
    models.Machine,
    models.Shift,
    models.WorkingCalendar,
    models.Holiday,
    models.Operator,
    models.ReasonCode,
    models.MachineStatusLog,
    models.Routing,
    models.RoutingOperation,
    models.BOM,
    models.BOMLine,
    models.StatusHistory,
]:
    admin.site.register(model, ProductionAdmin)
