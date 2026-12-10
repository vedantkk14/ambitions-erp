import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { CardSkeleton, DataState } from "../../components/ui/async-state";
import { itemApi } from "../../api/items";
import { masterApi } from "../../api/masters";
import { workOrderApi } from "./api/workOrders";
import { materialRequestApi } from "./api/materialRequests";
import { useProductionPermissions } from "./useProductionPermissions";
import { MaterialRequestPanel } from "./MaterialRequestPanel";

function useReferences() {
  return useQuery({
    queryKey: ["material-requests", "detail-references"],
    queryFn: async () => {
      const [items, uoms, locations] = await Promise.all([
        itemApi.list(),
        masterApi.list("uoms"),
        masterApi.list("locations"),
      ]);
      return { items, uoms, locations };
    },
  });
}

export function MaterialRequestDetailPage({ id }: { id: number }) {
  const { can } = useProductionPermissions();
  const client = useQueryClient();
  const refs = useReferences();
  const detail = useQuery({ queryKey: ["material-requests", "detail", id], queryFn: () => materialRequestApi.detail(id) });
  const workOrder = useQuery({
    queryKey: ["material-requests", "work-order", detail.data?.work_order],
    enabled: detail.data !== undefined,
    queryFn: () => workOrderApi.detail(detail.data!.work_order),
  });

  if (detail.isPending) return <CardSkeleton />;
  if (detail.isError) return <DataState error onRetry={() => void detail.refetch()} />;

  const itemLabel = (itemId: number) => refs.data?.items.find((i) => i.id === itemId)?.code ?? `Item ${itemId}`;
  const uomCode = (uomId: number) => refs.data?.uoms.find((u) => u.id === uomId)?.code ?? "";
  const uomDecimals = (uomId: number) => Number(refs.data?.uoms.find((u) => u.id === uomId)?.decimals ?? 4);
  const locations = (refs.data?.locations ?? []).map((l) => ({ id: l.id, name: l.name }));

  return (
    <section className="space-y-5">
      <a href="#production/material-requests" className="inline-flex items-center gap-1 text-sm text-primary hover:underline">
        <ArrowLeft size={14} /> Back to Material Requests
      </a>
      <div className="dashboard-card p-4 sm:p-6">
        <MaterialRequestPanel
          materialRequest={detail.data ?? null}
          workOrderId={detail.data!.work_order}
          workOrderNumber={workOrder.data?.number}
          refs={{ itemLabel, uomCode, uomDecimals, locations }}
          can={can}
          onChanged={() => {
            void client.invalidateQueries({ queryKey: ["material-requests", "detail", id] });
          }}
        />
      </div>
    </section>
  );
}
