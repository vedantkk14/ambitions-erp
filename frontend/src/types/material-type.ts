import { z } from "zod";
import { companyName } from "./item-type";

export const materialTypeSchema = z.object({
  id: z.string(),
  company: z.string(),
  name: z.string(),
  code: z.string(),
  description: z.string(),
  active: z.boolean(),
});
export type MaterialType = z.infer<typeof materialTypeSchema>;
export type MasterType = MaterialType & {
  finishedProduct?: boolean;
  storageInstructions?: string;
  measurementCategory?: string | null;
  decimalPrecision?: number | null;
  referenceUnitId?: string;
  conversionFactor?: number | null;
};

export const initialMaterialTypes: MaterialType[] = [
  {
    id: "galvanized-steel",
    company: companyName,
    name: "GALVANIZED STEEL",
    code: "",
    description: "",
    active: true,
  },
  {
    id: "iron",
    company: companyName,
    name: "IRON",
    code: "IRON",
    description: "Iron",
    active: true,
  },
  {
    id: "mild-steel",
    company: companyName,
    name: "Mild Steel",
    code: "Mild Steel",
    description: "Mild Steel",
    active: true,
  },
  {
    id: "stainless-steel",
    company: companyName,
    name: "Stainless Steel",
    code: "Stainless Steel",
    description: "",
    active: true,
  },
  {
    id: "steel",
    company: companyName,
    name: "Steel",
    code: "STEEL",
    description: "STEEL",
    active: true,
  },
];
