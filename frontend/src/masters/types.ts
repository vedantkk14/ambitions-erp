import type { MasterKey } from "./registry";

export interface MasterRecord {
  id: number;
  code: string;
  name: string;
  description: string;
  sort_order: number;
  is_active: boolean;
  is_default: boolean;
  is_system: boolean;
  usage_count: number;
  created_at: string;
  updated_at: string;
  version: number;
  /** Per-master extra fields (see registry). */
  [field: string]: unknown;
}
export interface UomConversion {
  id: number;
  from_uom: number;
  to_uom: number;
  from_code: string;
  to_code: string;
  factor: string;
  version: number;
  created_at: string;
  updated_at: string;
}
export interface MasterUsage {
  total: number;
  used_in: { model: string; label: string; count: number }[];
}
export interface UomConvertResult { from: string; to: string; qty: string; result: string; rounded: string }
export interface MasterListParams { search?: string; isActive?: boolean }
export type MasterWriteData = Record<string, unknown>;
export type { MasterKey };
