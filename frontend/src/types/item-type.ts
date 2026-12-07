import { z } from "zod";

export const itemTypeSchema = z.object({
  id: z.string(),
  company: z.string(),
  name: z.string(),
  code: z.string(),
  description: z.string(),
  finishedProduct: z.boolean(),
  active: z.boolean(),
});
export type ItemType = z.infer<typeof itemTypeSchema>;

export const companyName = "Ambitions Metal Products LLC";
export const initialItemTypes: ItemType[] = [
  {
    id: "accessories",
    company: companyName,
    name: "Accessories",
    code: "Accessories",
    description: "",
    finishedProduct: false,
    active: true,
  },
  {
    id: "finished-product",
    company: companyName,
    name: "Finished Product",
    code: "FG",
    description: "Finished Product",
    finishedProduct: true,
    active: true,
  },
  {
    id: "guard-rail",
    company: companyName,
    name: "Guard Rail",
    code: "7",
    description: "",
    finishedProduct: false,
    active: true,
  },
  {
    id: "machine",
    company: companyName,
    name: "Machine",
    code: "MACHINE",
    description: "Machine",
    finishedProduct: false,
    active: true,
  },
  {
    id: "other",
    company: companyName,
    name: "Other",
    code: "8",
    description: "",
    finishedProduct: false,
    active: true,
  },
];
