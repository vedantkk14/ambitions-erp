from django.contrib import admin

from .models import Customer, CustomerContact


class ContactInline(admin.TabularInline):
    model = CustomerContact
    extra = 1


@admin.register(Customer)
class CustomerAdmin(admin.ModelAdmin):
    list_display = ["code", "name", "country", "status"]
    search_fields = ["code", "name"]
    inlines = [ContactInline]
