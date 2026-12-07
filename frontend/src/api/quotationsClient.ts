import * as mock from "./quotations";
import * as real from "./quotationsApi";
import { useMockMasters } from "./masters";
import { exchangeRates } from "./salesMasterData";

const mockReprice = async ({ fromRate, toCurrency, toRate, lines }: real.RepriceRequest): Promise<real.RepriceResult> => {
  const exchangeRate = toRate ?? exchangeRates[toCurrency] ?? 1;
  const move = (v: number | null) => (v === null ? null : Math.round((v * fromRate / exchangeRate) * 100) / 100);
  return { exchangeRate, lines: lines.map((l) => ({ unitPrice: move(l.unitPrice), unitCost: move(l.unitCost) })) };
};
export const repriceLines = useMockMasters ? mockReprice : real.repriceLines;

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
