import * as mock from "./salesOrders";
import * as real from "./salesOrdersApi";
import { useMockMasters } from "./masters";

/** Sales orders come from Django unless the mock flag is on. Credit holds, advance payments,
 * invoicing, amendments and editing a saved draft are mock-only until order_services.py grows
 * them (see salesOrdersApi.ts).
 */
export const {
  listSalesOrders,
  getSalesOrderSummary,
  getSalesOrder,
  findOrdersByLpo,
  saveSalesOrder,
  salesOrderAction,
  amendSalesOrder,
} = useMockMasters ? mock : real;

export const {
  PAGE_SIZE,
  getSalesOrderLookups,
  getOrderPrefillFromQuotation,
  simulateExternalEdit,
  simulateStockChange,
  orderStore,
  ApiError,
} = mock;
