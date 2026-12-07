import * as mock from "./quotations";
import * as real from "./quotationsApi";
import { useMockMasters } from "./masters";

/** Quotations come from Django unless the mock flag is on. */
const source = useMockMasters
  ? {
      ...mock,
      convertibleQuotation: async (id: string) => mock.convertibleQuotation(id),
      linkQuotationToSalesOrder: async (id: string, order: { id: string; number: string }, userName = "") =>
        mock.linkQuotationToSalesOrder(id, order, userName),
    }
  : real;

export const {
  listQuotations, getQuotationSummary, getQuotation, getQuotationRevisions, getQuotationLookups,
  saveQuotation, quotationAction, getLatestQuotationRevision, simulateExternalEdit,
} = source;
export const convertibleQuotation = source.convertibleQuotation;
export const linkQuotationToSalesOrder: (id: string, order: { id: string; number: string }, userName: string) => Promise<void> =
  source.linkQuotationToSalesOrder;
