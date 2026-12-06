import { finite, quoteTotals, type LineInput } from "./salesMath";

export * from "./salesMath";

/** Lines with a bigger discount, or quotes with a lower margin, need a manager's approval. */
export const APPROVAL_RULES = { maxLineDiscountPct: 10, minMarginPct: 15 } as const;
export const QUOTE_VALIDITY_DAYS = 30;
export const EXPIRY_WARNING_DAYS = 7;

export function approvalCheck(lines: LineInput[]) {
  const reasons: string[] = [];
  if (lines.some((line) => finite(line.discountPct) > APPROVAL_RULES.maxLineDiscountPct))
    reasons.push(`A line discount is above ${APPROVAL_RULES.maxLineDiscountPct}%.`);
  const { marginPct: margin } = quoteTotals(lines);
  if (margin !== null && margin < APPROVAL_RULES.minMarginPct)
    reasons.push(`Overall margin is below ${APPROVAL_RULES.minMarginPct}%.`);
  return { required: reasons.length > 0, reasons };
}

