from django.urls import include, path
from rest_framework.routers import DefaultRouter

from . import views

app_name = "catalog"

router = DefaultRouter()
router.include_root_view = False
router.register("item-types", views.ItemTypeViewSet, basename="item-types")
router.register("material-types", views.MaterialTypeViewSet, basename="material-types")
router.register("storage-conditions", views.StorageConditionViewSet, basename="storage-conditions")
router.register("uoms", views.UnitOfMeasureViewSet, basename="uoms")
router.register("uom-conversions", views.UomConversionViewSet, basename="uom-conversions")

items = DefaultRouter()
items.include_root_view = False
items.register("items", views.ItemViewSet, basename="items")

urlpatterns = [path("masters/", include(router.urls)), path("", include(items.urls))]
