# Masters (shared lookup data)

Eight lookup masters plus UOM conversions are served by the backend under
`/api/v1/<module>/masters/<key>/` and managed on the page `#masters/<key>`.

| Key | Module | Used for |
| --- | --- | --- |
| `item-types` | catalog | classification + `is_stocked`, `can_purchase`, `can_sell`, `can_produce` |
| `material-types` | catalog | material of an item |
| `storage-conditions` | catalog | storage rules + `handling_notes` (printed on delivery notes) |
| `uoms` (+ `uom-conversions`) | catalog | units, `symbol`, `category`, `decimals` |
| `enquiry-statuses` | sales | colour + `stage` (`open` / `won` / `lost` / `on_hold`) |
| `enquiry-sectors`, `scopes-of-work`, `job-types` | sales | enquiry / quotation / order classification |

## Pieces

- `registry.ts`: one config per master (label, icon, extra fields and columns). Add a master by adding an entry here.
- `src/api/masters.ts`: generic client. `VITE_USE_MOCK_MASTERS=true` (default in `.env.development`) uses `src/api/mastersMock.ts` and `seed.ts`.
- `src/hooks/useMasters.ts`: `useMasterList(key, { activeOnly, search })`, `useMasterMutations(key)`, `useUomConvert()`.
- `src/components/masters/MasterSelect.tsx`: `<MasterSelect masterKey="uoms" value={id} onChange={(id, record) => ...} filter={(t) => t.can_sell === true} />`.
- `adapters.ts`: the only place that maps legacy names (`"m"`, `"pcs"`, `"nos"`) to master codes and ids.

## Rules

- Store the master **id** (`uomId`, `itemTypeId`, ...) and keep a display copy only where a document must keep its text (for example `uom` = the symbol on a quotation line).
- Never branch on a master's name. Use `code`, or `stage` for enquiry statuses.
- Use `MasterSelect` for pickers: it hides inactive records but keeps an already saved inactive value visible as "Name (inactive)".
- Mock ids are the 1-based position in `seed.ts`; a database seeded with `manage.py seed_masters` gets the same ids. TODO: resolve by code once sales talks to the API.

## TODO for the module owners (separate PRs; do not edit here)

Replace the local UOM / item-type lists with `useMasterList("uoms" | "item-types")` or `MasterSelect`, store the master id, and map old values once through `adapters.ts`.

**Inventory**
- `features/inventory/types.ts`, `api/seed.ts`, `api/index.ts`: local UOM and item-type values.
- `features/inventory/pages/ItemSheet.tsx`, `InventoryOverview.tsx`, `components.tsx`: pickers and display.
- `features/inventory/pages/import/parse.ts`, `ReviewStep.tsx`: map imported UOM text to a UOM code.
- `features/inventory/lib/inventory.ts`: unit handling (use `decimals` from the master for rounding).

**Procurement**
- `features/procurement/types.ts`, `api/seed.ts`, `api/index.ts`: local UOM lists.
- `features/procurement/components/ItemPicker.tsx`, `lib/calc.ts`, `lib/format.ts`: unit display and maths.
- `features/procurement/pages/mapping/*` (Form, Detail, List, Bulk, Import) and `pages/suppliers/SupplierDetail.tsx`, `ProcurementDashboard.tsx`.
- Purchase unit to stock unit: use `GET /api/v1/catalog/masters/uoms/convert/?from=&to=&qty=` (`convertUom`).

**Production**
- Production has no local UOM list yet. Use `MasterSelect` for BOM and work-order units when they are added.

**Client Enquiries** (placeholder): `masters/presets.tsx` exports ready selects for status, sector, scope and job type.
