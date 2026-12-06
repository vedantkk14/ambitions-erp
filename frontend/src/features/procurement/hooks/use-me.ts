import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { meApi } from "../api";
import type { Permission, Role } from "../types";

export function useMe() {
  const query = useQuery({ queryKey: ["procurement", "me"], queryFn: meApi.get, staleTime: Infinity });
  const me = query.data;
  return {
    me,
    isPending: query.isPending,
    can: (p: Permission) => !!me?.permissions.includes(p),
  };
}

export function useSwitchRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (role: Role) => meApi.setRole(role),
    // Permissions shape every response (hidden prices, bank), so refetch everything.
    onSuccess: (me) => {
      qc.setQueryData(["procurement", "me"], me);
      return qc.invalidateQueries({ predicate: (q) => !(q.queryKey[0] === "procurement" && q.queryKey[1] === "me") });
    },
  });
}
