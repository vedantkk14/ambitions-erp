"""Suppliers are maintained here until the supplier screens move off their mock data."""

from django.contrib import admin

from .models import ItemSupplier, Supplier


@admin.register(Supplier)
class SupplierAdmin(admin.ModelAdmin):
    list_display = ("code", "name", "country", "currency", "status", "email")
    list_filter = ("status", "currency")
    search_fields = ("code", "name")


@admin.register(ItemSupplier)
class ItemSupplierAdmin(admin.ModelAdmin):
    list_display = ("item", "supplier", "purchase_uom", "last_price", "preferred")
    search_fields = ("item__code", "supplier__name")
