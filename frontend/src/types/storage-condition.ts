import { materialTypeSchema } from "./material-type";
import { companyName } from "./item-type";
import { z } from "zod";

export const storageConditionSchema = materialTypeSchema.extend({
  storageInstructions: z.string(),
});
export type StorageCondition = z.infer<typeof storageConditionSchema>;

export const initialStorageConditions: StorageCondition[] = [
  {
    id: "cold",
    company: companyName,
    name: "Cold",
    code: "COLD",
    description: "Cold",
    storageInstructions: "",
    active: true,
  },
  {
    id: "covered",
    company: companyName,
    name: "Covered storage",
    code: "Covered storage",
    description: "Covered storage",
    storageInstructions: "",
    active: true,
  },
  {
    id: "moisture-free",
    company: companyName,
    name: "Dry moisture-free",
    code: "Dry moisture-free",
    description: "Dry moisture-free",
    storageInstructions: "",
    active: true,
  },
  {
    id: "dry-storage",
    company: companyName,
    name: "Dry storage",
    code: "Dry storage",
    description: "Dry storage",
    storageInstructions: "",
    active: true,
  },
  {
    id: "dry-ventilated",
    company: companyName,
    name: "Dry ventilated",
    code: "Dry ventilated",
    description: "Dry ventilated",
    storageInstructions: "",
    active: true,
  },
];
