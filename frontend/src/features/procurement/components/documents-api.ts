/** Purchase files: `/api/v1/purchase/documents/`. Uploads are multipart; downloads need the token. */
import { ApiError, refresh } from "../../../shared/auth/api";
import { tokenStore } from "../../../shared/auth/tokenStore";

export type OwnerType = "RFQ" | "PO" | "SUPPLIER" | "RECEIPT" | "INSPECTION";
export type DocType = "QUOTATION" | "RFQ_SENT" | "EXCEL_TEMPLATE" | "PO_PDF" | "OTHER";
export interface DocumentRow {
  id: number; doc_type: DocType; name: string; content_type: string; size: number; supplier_id: number | null;
  supplier: string; uploaded_by: string; uploaded_at: string; can_delete: boolean;
}

export const MAX_MB = 10;
export const ACCEPT = ".pdf,.xlsx,.xls,.jpg,.jpeg,.png";
const BASE = "/api/v1/purchase/documents/";
const csrf = () => document.cookie.split("; ").find((p) => p.startsWith("csrftoken="))?.slice(10) ?? "";

async function send(path: string, init: RequestInit = {}, retry = true): Promise<Response> {
  const headers = new Headers(init.headers);
  if (tokenStore.get()) headers.set("Authorization", `Bearer ${tokenStore.get()}`);
  if (init.method && init.method !== "GET") headers.set("X-CSRFToken", csrf());
  let response: Response;
  try {
    response = await fetch(path, { ...init, headers, credentials: "include", cache: "no-store" });
  } catch {
    throw new ApiError(0, "Can't reach the server. Check your connection and try again.", "network_error");
  }
  if (response.status === 401 && retry) {
    await refresh();
    return send(path, init, false);
  }
  if (!response.ok) {
    const data = await response.json().catch(() => undefined);
    throw new ApiError(response.status, data?.error?.message ?? "Unable to complete this request.", data?.error?.code);
  }
  return response;
}

export const documentsApi = {
  list: async (owner: OwnerType, id: string): Promise<DocumentRow[]> =>
    (await send(`${BASE}?${new URLSearchParams({ owner_type: owner, owner_id: id })}`)).json(),
  upload: async (owner: OwnerType, id: string, file: File): Promise<DocumentRow> => {
    const form = new FormData();
    form.set("owner_type", owner);
    form.set("owner_id", id);
    form.set("file", file);
    return (await send(BASE, { method: "POST", body: form })).json();
  },
  remove: async (id: number) => { await send(`${BASE}${id}/`, { method: "DELETE" }); },
  /** Fetch with the token, then hand the browser a temporary object URL. */
  blob: async (id: number, inline: boolean) => (await send(`${BASE}${id}/download/${inline ? "?inline=1" : ""}`)).blob(),
};

export const viewable = (d: DocumentRow) => d.content_type === "application/pdf" || d.content_type.startsWith("image/");

export async function openDocument(d: DocumentRow) {
  // Opened first so the browser does not treat the later navigation as a pop-up.
  const tab = window.open("", "_blank");
  try {
    const url = URL.createObjectURL(await documentsApi.blob(d.id, true));
    if (tab) tab.location.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (e) {
    tab?.close();
    throw e;
  }
}

export async function saveDocument(d: DocumentRow) {
  const url = URL.createObjectURL(await documentsApi.blob(d.id, false));
  Object.assign(document.createElement("a"), { href: url, download: d.name }).click();
  URL.revokeObjectURL(url);
}

/** Download any authenticated purchase file, e.g. the PO PDF. */
export async function saveFile(path: string, name: string) {
  const url = URL.createObjectURL(await (await send(path)).blob());
  Object.assign(document.createElement("a"), { href: url, download: name }).click();
  URL.revokeObjectURL(url);
}
