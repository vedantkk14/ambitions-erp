import { z } from "zod";
import { materialTypeSchema } from "./material-type";
import { companyName } from "./item-type";

export const measurementCategories = [
  "Weight / Mass",
  "Length",
  "Area",
  "Volume",
  "Quantity / Count",
  "Time",
  "Packaging",
  "Other",
] as const;
export const unitOfMeasurementSchema = materialTypeSchema.extend({
  measurementCategory: z.enum(measurementCategories).nullable(),
  decimalPrecision: z.number().int().min(0).max(12).nullable(),
  referenceUnitId: z.string(),
  conversionFactor: z.number().positive().finite().nullable(),
});
export type UnitOfMeasurement = z.infer<typeof unitOfMeasurementSchema>;
const legacyUnits = [
  { name: "KGS", code: "", description: "" },
  { name: "Kilogram", code: "KG", description: "Kilogram" },
  { name: "LM", code: "LM", description: "LM" },
  { name: "Meters", code: "METER", description: "Meter" },
  { name: "MTR", code: "MTR", description: "MTR" },
];
export const initialUnits: UnitOfMeasurement[] = legacyUnits.map(
  (unit, index) => ({
    ...unit,
    id: `legacy-unit-${index}`,
    company: companyName,
    active: true,
    measurementCategory: null,
    decimalPrecision: null,
    referenceUnitId: "",
    conversionFactor: null,
  }),
);
