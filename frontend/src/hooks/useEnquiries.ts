import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as api from "../api/enquiries";
import type { EnquiryListParams } from "../types/enquiry";

const key = ["enquiries"] as const;

export const useEnquiryList = (params: EnquiryListParams) =>
  useQuery({ queryKey: [...key, "list", params], queryFn: () => api.listEnquiries(params), placeholderData: keepPreviousData });
export const useEnquiryDashboard = () =>
  useQuery({ queryKey: [...key, "dashboard"], queryFn: api.getEnquiryDashboard, placeholderData: keepPreviousData });
export const useEnquiry = (id: number | undefined) =>
  useQuery({ queryKey: [...key, "detail", id], queryFn: () => api.getEnquiry(id!), enabled: id !== undefined });
export const useEnquiryOptions = () =>
  useQuery({ queryKey: [...key, "options"], queryFn: api.enquiryOptions, staleTime: 0 });
export const useEnquiryLookups = () =>
  useQuery({ queryKey: [...key, "lookups"], queryFn: api.getEnquiryLookups, staleTime: 5 * 60_000 });

export function useEnquiryMutations() {
  const queryClient = useQueryClient();
  const onSuccess = () => queryClient.invalidateQueries({ queryKey: key });
  return {
    save: useMutation({ mutationFn: api.saveEnquiry, onSuccess }),
    status: useMutation({ mutationFn: ({ id, statusId }: { id: number; statusId: number }) => api.setEnquiryStatus(id, statusId), onSuccess }),
    assign: useMutation({ mutationFn: ({ id, userId }: { id: number; userId: string | null }) => api.assignEnquiry(id, userId), onSuccess }),
    convert: useMutation({
      mutationFn: api.convertEnquiry,
      onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ["quotation-lookups"] }); return onSuccess(); },
    }),
    remove: useMutation({ mutationFn: api.deleteEnquiry, onSuccess }),
    import: useMutation({ mutationFn: api.importEnquiries, onSuccess }),
  };
}
