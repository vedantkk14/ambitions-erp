import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, LogOut, Minus, Pause, Play, Plus, Settings2, SquareCheck, UserPlus, WifiOff } from "lucide-react";
import { Button } from "../../components/ui/button";
import { ApiError } from "../../shared/auth/api";
import { tokenStore } from "../../shared/auth/tokenStore";
import { go, useHashRoute } from "../../lib/route";
import { itemApi } from "../../api/items";
import { engineeringApi } from "./api/engineering";
import { jobCardApi, productionOutputApi } from "./api/jobCards";
import { workOrderApi } from "./api/workOrders";
import { useProductionPermissions } from "./useProductionPermissions";
import { JC_STATUS_TONE } from "./JobCardsPage";
import type { JobCard, ProdWorkOrder, ProductionOutput } from "./types";
import type { ReasonCodeOption } from "./JobCardDialogs";

const STORAGE_KEY = "ambitions-shopfloor-station";
const ACTIVE_STATUSES = new Set(["READY", "RUNNING", "PAUSED"]);
const IDLE_MS = 120_000;

type StationConfig = { mode: "mine" } | { mode: "station"; workCentre: number; machine: number | null };

function loadStation(): StationConfig | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as StationConfig) : null;
  } catch {
    return null;
  }
}
function saveStation(cfg: StationConfig) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    /* Storage may be disabled (private browsing, policy) — the picker just reopens next visit. */
  }
}

function resolveOperation(wo: ProdWorkOrder | undefined, card: JobCard) {
  return wo?.operations.find((op) => Number((op as { id?: number }).id) === card.operation);
}

/** Maps backend error codes to one plain sentence with a clear next step, per the shop-floor UX
 * requirement; falls back to the API's own (already reader-facing) message. */
function friendlyMessage(error: unknown): { text: string; isNetwork: boolean } {
  if (error instanceof ApiError) {
    if (error.status === 0 || error.code === "network_error") {
      return { text: "No connection, not saved. Check Wi-Fi and try again.", isNetwork: true };
    }
    const map: Record<string, string> = {
      machine_unavailable: "Machine is in breakdown. Ask maintenance.",
      machine_busy: "That machine is already running another job. Ask your supervisor.",
      operator_busy: "You're already on another running job. Ask your supervisor.",
      booking_conflict: "This machine's schedule just changed. Ask your supervisor.",
      flow_limit_exceeded: "That's more than allowed right now. Ask your supervisor.",
      invalid_transition: "This job can't do that right now. Reload and try again.",
      version_conflict: "Someone else updated this job. Reload and try again.",
    };
    return { text: map[error.code] ?? error.message, isNetwork: false };
  }
  return { text: error instanceof Error ? error.message : "Something went wrong.", isNetwork: false };
}

/** One in-flight action at a time, keyed by a single Idempotency-Key that survives retries
 * (a network failure must retry the SAME key, never a fresh one, in case the first attempt
 * actually reached the server). The key is only cleared on success or an explicit cancel. */
function useGuardedAction() {
  const keyRef = useRef<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const run = async (fn: (key: string) => Promise<void>) => {
    if (busy) return;
    if (!keyRef.current) keyRef.current = crypto.randomUUID();
    setBusy(true);
    setError(null);
    try {
      await fn(keyRef.current);
      keyRef.current = null;
      setBusy(false);
    } catch (cause) {
      setError(cause as Error);
      setBusy(false);
    }
  };
  const cancel = () => {
    keyRef.current = null;
    setError(null);
  };
  return { run, busy, error, cancel };
}

function useShopFloorReferences() {
  return useQuery({
    queryKey: ["shop-floor", "references"],
    queryFn: async () => {
      const [items, workCentres, machines, operators, shifts, workOrders] = await Promise.all([
        itemApi.list(),
        engineeringApi.list("work-centres"),
        engineeringApi.list("machines"),
        engineeringApi.list("operators"),
        engineeringApi.list("shifts"),
        workOrderApi.list({ page_size: 500 }),
      ]);
      return {
        items, workCentres, machines, operators, shifts,
        workOrdersById: new Map(workOrders.results.map((wo) => [wo.id, wo])),
      };
    },
  });
}

function currentShiftLabel(shifts: { start_time?: unknown; end_time?: unknown; name?: unknown; is_active?: unknown }[], now: number): string {
  const hhmm = new Date(now).toLocaleTimeString("en-GB", { timeZone: "Asia/Dubai", hour: "2-digit", minute: "2-digit" });
  for (const s of shifts) {
    if (!s.is_active) continue;
    const start = String(s.start_time ?? "").slice(0, 5);
    const end = String(s.end_time ?? "").slice(0, 5);
    if (!start || !end) continue;
    const inWindow = start <= end ? hhmm >= start && hhmm <= end : hhmm >= start || hhmm <= end;
    if (inWindow) return String(s.name ?? "Shift");
  }
  return "—";
}

function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function ShopFloorPage() {
  const { can } = useProductionPermissions();
  const authUser = useSyncExternalStore(tokenStore.subscribe, tokenStore.user);
  const refs = useShopFloorReferences();
  const { query } = useHashRoute();
  const deepLinkJob = query.get("job") ? Number(query.get("job")) : null;
  const now = useNowTicker(1000);

  const [station, setStation] = useState<StationConfig | null>(() => loadStation());
  const [pickerOpen, setPickerOpen] = useState(false);
  const [jobId, setJobId] = useState<number | null>(deepLinkJob);

  const myOperator = useMemo(
    () => refs.data?.operators.find((o) => (o.user as number | null) === (authUser?.id ?? -1)) ?? null,
    [refs.data, authUser],
  );

  // First visit: no saved station. Default to "My jobs" if this user is a linked operator,
  // otherwise force the picker open (nothing to show until a work centre is chosen).
  useEffect(() => {
    if (station || !refs.data) return;
    if (myOperator) {
      const cfg: StationConfig = { mode: "mine" };
      saveStation(cfg);
      setStation(cfg);
    } else {
      setPickerOpen(true);
    }
  }, [station, refs.data, myOperator]);

  // Idle: after 2 minutes without a touch, drop back to the job list (never signs out).
  useEffect(() => {
    let timer: number;
    const reset = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setJobId(null), IDLE_MS);
    };
    const events: (keyof WindowEventMap)[] = ["pointerdown", "touchstart", "keydown"];
    events.forEach((e) => window.addEventListener(e, reset, { passive: true }));
    reset();
    return () => {
      window.clearTimeout(timer);
      events.forEach((e) => window.removeEventListener(e, reset));
    };
  }, []);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prevOverflow; };
  }, []);

  const stationLabel = !station
    ? "Choose a station"
    : station.mode === "mine"
      ? "My jobs"
      : refs.data?.workCentres.find((w) => w.id === station.workCentre)?.name
        ? `${refs.data.workCentres.find((w) => w.id === station.workCentre)?.name}${station.machine ? ` · ${refs.data.machines.find((m) => m.id === station.machine)?.name ?? ""}` : ""}`
        : "Station";

  return createPortal(
    <div className="fixed inset-0 z-[200] flex flex-col overflow-hidden bg-background text-[18px]" role="application" aria-label="Shop floor">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-muted/40 px-4 py-3">
        <div className="flex items-center gap-3">
          <span className="text-xl font-bold tracking-tight">Ambitions</span>
          <span className="rounded-full border border-border px-3 py-1 text-base font-medium">{stationLabel}</span>
          <Button size="sm" variant="outline" className="min-h-[48px]" onClick={() => setPickerOpen(true)}>
            <Settings2 size={18} className="mr-1" /> Change station
          </Button>
        </div>
        <div className="flex items-center gap-4">
          <span className="text-base font-medium">{currentShiftLabel(refs.data?.shifts ?? [], now)} shift</span>
          <span className="font-mono text-2xl font-semibold tabular-nums">
            {new Date(now).toLocaleTimeString("en-GB", { timeZone: "Asia/Dubai" })}
          </span>
          <Button size="sm" variant="outline" className="min-h-[48px]" onClick={() => go("production/dashboard")}>
            <LogOut size={18} className="mr-1" /> Exit
          </Button>
        </div>
      </header>

      <main className="flex-1 overflow-y-auto p-4">
        {refs.isPending ? (
          <p className="p-6 text-xl">Loading…</p>
        ) : refs.isError ? (
          <div className="p-6 text-xl">
            <p>Couldn't load the shop-floor view.</p>
            <Button className="mt-3 min-h-[64px]" onClick={() => void refs.refetch()}>Retry</Button>
          </div>
        ) : pickerOpen || !station ? (
          <StationPicker
            refs={refs.data!}
            myOperator={myOperator}
            current={station}
            onPick={(cfg) => { saveStation(cfg); setStation(cfg); setPickerOpen(false); }}
          />
        ) : jobId !== null ? (
          <JobScreen
            id={jobId}
            refs={refs.data!}
            myOperator={myOperator}
            can={can}
            now={now}
            onBack={() => setJobId(null)}
          />
        ) : (
          <JobListScreen station={station} refs={refs.data!} myOperator={myOperator} now={now} onOpen={setJobId} />
        )}
      </main>
    </div>,
    document.body,
  );
}

function useNowTicker(intervalMs: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

function StationPicker({
  refs, myOperator, current, onPick,
}: {
  refs: NonNullable<ReturnType<typeof useShopFloorReferences>["data"]>;
  myOperator: { id: number } | null;
  current: StationConfig | null;
  onPick: (cfg: StationConfig) => void;
}) {
  const [workCentre, setWorkCentre] = useState<number | "">(current?.mode === "station" ? current.workCentre : "");
  const [machine, setMachine] = useState<number | "">(current?.mode === "station" ? current.machine ?? "" : "");
  const machineOptions = refs.machines.filter((m) => m.is_active && m.work_centre === workCentre);

  return (
    <div className="mx-auto max-w-xl space-y-6 py-6">
      <h1 className="text-2xl font-bold">Choose a station</h1>
      {myOperator && (
        <button
          type="button"
          onClick={() => onPick({ mode: "mine" })}
          className="w-full min-h-[88px] rounded-2xl border-2 border-primary bg-primary/10 p-4 text-left text-xl font-semibold"
        >
          My jobs
          <p className="text-base font-normal text-muted-foreground">Jobs assigned to me, from any station.</p>
        </button>
      )}
      <div className="rounded-2xl border border-border p-4 space-y-4">
        <p className="text-xl font-semibold">Or pick a work centre</p>
        <select
          className="q-input w-full min-h-[56px] text-lg"
          value={workCentre}
          onChange={(e) => { setWorkCentre(e.target.value ? Number(e.target.value) : ""); setMachine(""); }}
        >
          <option value="">Select a work centre…</option>
          {refs.workCentres.filter((w) => w.is_active).map((w) => (
            <option key={w.id} value={w.id}>{String(w.code ?? "")} · {String(w.name ?? "")}</option>
          ))}
        </select>
        {workCentre !== "" && (
          <select className="q-input w-full min-h-[56px] text-lg" value={machine} onChange={(e) => setMachine(e.target.value ? Number(e.target.value) : "")}>
            <option value="">All machines at this work centre</option>
            {machineOptions.map((m) => (
              <option key={m.id} value={m.id}>{String(m.code ?? "")} · {String(m.name ?? "")}</option>
            ))}
          </select>
        )}
        <Button
          className="min-h-[64px] w-full text-lg"
          disabled={workCentre === ""}
          onClick={() => workCentre !== "" && onPick({ mode: "station", workCentre, machine: machine === "" ? null : machine })}
        >
          Use this station
        </Button>
      </div>
    </div>
  );
}

function useJobCardRows(station: StationConfig) {
  return useQuery({
    queryKey: ["shop-floor", "job-cards", station],
    queryFn: async () => {
      const machine = station.mode === "station" ? station.machine ?? undefined : undefined;
      const matches: JobCard[] = [];
      for (let page = 1; matches.length < 500; page += 1) {
        const batch = await jobCardApi.list({ machine, page, page_size: 100 });
        matches.push(...batch.results);
        if (!batch.next) break;
      }
      return matches;
    },
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });
}

/** Totals per job card from its own output history — the list endpoint doesn't embed outputs, so
 * this fetches them per card; bounded because a single station's active job list is always small. */
function useGoodTotals(ids: number[]) {
  return useQuery({
    queryKey: ["shop-floor", "output-totals", ids],
    enabled: ids.length > 0,
    queryFn: async () => {
      const entries = await Promise.all(ids.map(async (id) => {
        const rows = await productionOutputApi.listForJobCard(id);
        return [id, rows.reduce((sum, r) => sum + Number(r.good_base), 0)] as const;
      }));
      return new Map(entries);
    },
  });
}

function JobListScreen({
  station, refs, myOperator, now, onOpen,
}: {
  station: StationConfig;
  refs: NonNullable<ReturnType<typeof useShopFloorReferences>["data"]>;
  myOperator: { id: number } | null;
  now: number;
  onOpen: (id: number) => void;
}) {
  const list = useJobCardRows(station);
  const rows = list.data ?? [];

  const filtered = useMemo(() => {
    return rows.filter((card) => {
      if (!ACTIVE_STATUSES.has(String(card.status))) return false;
      if (station.mode === "mine") return myOperator && card.operators.includes(myOperator.id);
      const wo = refs.workOrdersById.get(card.work_order);
      const op = resolveOperation(wo, card);
      if (station.workCentre && op?.work_centre !== station.workCentre) return false;
      return true;
    });
  }, [rows, station, myOperator, refs]);

  const sorted = useMemo(() => {
    return [...filtered].sort((a, b) => {
      if (a.status === "RUNNING" && b.status !== "RUNNING") return -1;
      if (b.status === "RUNNING" && a.status !== "RUNNING") return 1;
      return (a.planned_start ?? "").localeCompare(b.planned_start ?? "");
    });
  }, [filtered]);

  const totals = useGoodTotals(sorted.map((c) => c.id));

  if (list.isPending) return <p className="p-6 text-xl">Loading jobs…</p>;
  if (list.isError) {
    return (
      <div className="p-6 text-xl">
        <p>Couldn't load jobs. {friendlyMessage(list.error).text}</p>
        <Button className="mt-3 min-h-[64px]" onClick={() => void list.refetch()}>Retry</Button>
      </div>
    );
  }
  if (!sorted.length) {
    return <p className="p-6 text-center text-xl text-muted-foreground">Nothing here right now.</p>;
  }

  return (
    <div className="space-y-3">
      {sorted.map((card) => {
        const wo = refs.workOrdersById.get(card.work_order);
        const op = resolveOperation(wo, card);
        const item = wo ? refs.items.find((i) => i.id === wo.item) : undefined;
        const machine = refs.machines.find((m) => m.id === card.machine);
        const good = totals.data?.get(card.id) ?? 0;
        const planned = Number(card.planned_qty_base) || 1;
        const pct = Math.min(100, Math.round((good / planned) * 100));
        return (
          <button
            key={card.id}
            type="button"
            onClick={() => onOpen(card.id)}
            className="flex min-h-[88px] w-full flex-col justify-center gap-1 rounded-2xl border border-border p-4 text-left active:bg-muted/60"
          >
            <div className="flex items-center justify-between gap-3">
              <span className="text-xl font-semibold">
                Op {op?.sequence ?? "—"} · {op?.name ?? "—"}
                {card.is_rework && <span className="ml-2 rounded bg-purple-100 px-2 py-0.5 text-sm font-semibold text-purple-800">Rework</span>}
              </span>
              <StatusPill status={String(card.status)} />
            </div>
            <p className="text-base text-muted-foreground">{item?.code ?? "Item"} · {wo?.number ?? `WO #${card.work_order}`} · {machine ? String(machine.name ?? "") : "No machine"}</p>
            <div className="mt-1 h-4 w-full overflow-hidden rounded-full bg-muted">
              <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
            </div>
            <p className="text-base">{good} / {card.planned_qty_base} done</p>
            {card.status === "RUNNING" && card.actual_start && (
              <p className="font-mono text-lg font-semibold text-primary">{formatElapsed(now - new Date(card.actual_start).getTime())}</p>
            )}
          </button>
        );
      })}
    </div>
  );
}

function StatusPill({ status }: { status: string }) {
  const tone = JC_STATUS_TONE[status] ?? "muted";
  const toneClass: Record<string, string> = {
    blue: "bg-blue-100 text-blue-900", green: "bg-green-100 text-green-900",
    amber: "bg-amber-100 text-amber-900", red: "bg-red-100 text-red-900",
    muted: "bg-muted text-muted-foreground", outline: "border border-border",
  };
  return <span className={`rounded-full px-3 py-1 text-base font-semibold ${toneClass[tone] ?? toneClass.muted}`}>{status}</span>;
}

function JobScreen({
  id, refs, myOperator, can, now, onBack,
}: {
  id: number;
  refs: NonNullable<ReturnType<typeof useShopFloorReferences>["data"]>;
  myOperator: { id: number } | null;
  can: (code: string) => boolean;
  now: number;
  onBack: () => void;
}) {
  const client = useQueryClient();
  const [screen, setScreen] = useState<"main" | "pause" | "output" | "confirm">("main");
  const detail = useQuery({ queryKey: ["shop-floor", "job-card", id], queryFn: () => jobCardApi.detail(id), refetchInterval: 15_000, refetchIntervalInBackground: false });
  const outputs = useQuery({ queryKey: ["shop-floor", "outputs", id], queryFn: () => productionOutputApi.listForJobCard(id) });
  const pauseReasons = useQuery({
    queryKey: ["shop-floor", "reasons", "pause"],
    queryFn: async () => {
      const [downtime, hold] = await Promise.all([
        engineeringApi.list("reason-codes", { category: "DOWNTIME" }),
        engineeringApi.list("reason-codes", { category: "HOLD" }),
      ]);
      return [...downtime, ...hold] as unknown as ReasonCodeOption[];
    },
  });
  const rejectionReasons = useQuery({ queryKey: ["shop-floor", "reasons", "REJECTION"], queryFn: () => engineeringApi.list("reason-codes", { category: "REJECTION" }) as unknown as Promise<ReasonCodeOption[]> });
  const scrapReasons = useQuery({ queryKey: ["shop-floor", "reasons", "SCRAP"], queryFn: () => engineeringApi.list("reason-codes", { category: "SCRAP" }) as unknown as Promise<ReasonCodeOption[]> });

  const main = useGuardedAction();
  const pause = useGuardedAction();
  const record = useGuardedAction();
  const assign = useGuardedAction();

  const [good, setGood] = useState(0);
  const [rejected, setRejected] = useState(0);
  const [scrap, setScrap] = useState(0);
  const [activeField, setActiveField] = useState<"good" | "rejected" | "scrap">("good");
  const [rejectedReason, setRejectedReason] = useState<number | "">("");
  const [scrapReason, setScrapReason] = useState<number | "">("");
  const [pauseReason, setPauseReason] = useState<number | "">("");

  const invalidate = () => {
    void client.invalidateQueries({ queryKey: ["shop-floor"] });
    void client.invalidateQueries({ queryKey: ["job-cards"] });
    void client.invalidateQueries({ queryKey: ["work-orders"] });
  };

  if (detail.isPending) return <p className="p-6 text-xl">Loading…</p>;
  if (detail.isError) {
    return (
      <div className="p-6 text-xl">
        <BackLink onBack={onBack} />
        <p className="mt-4">Couldn't load this job. {friendlyMessage(detail.error).text}</p>
        <Button className="mt-3 min-h-[64px]" onClick={() => void detail.refetch()}>Retry</Button>
      </div>
    );
  }
  const card = detail.data!;
  const wo = refs.workOrdersById.get(card.work_order);
  const op = resolveOperation(wo, card);
  const item = wo ? refs.items.find((i) => i.id === wo.item) : undefined;

  const canExecute = can("job_card.execute");
  const canRecord = can("output.record");
  const canStart = ["READY", "PAUSED"].includes(String(card.status)) && canExecute;
  const canPause = card.status === "RUNNING" && canExecute;
  const canFinish = ["RUNNING", "PAUSED"].includes(String(card.status)) && canExecute;
  const amAssigned = myOperator ? card.operators.includes(myOperator.id) : false;

  const isFirstOp = op && wo && op.sequence === Math.min(...wo.operations.map((o) => o.sequence));
  const alreadyRecorded = (outputs.data ?? []).reduce((s, o) => s + Number(o.good_base) + Number(o.rejected_base) + Number(o.scrap_base), 0);
  // PRODUCTION_OVERRUN_PCT (default 2%) isn't exposed by any endpoint — hint only, backend is authoritative.
  const max = isFirstOp && wo ? Math.max(0, Number(wo.qty_base) * 1.02 - alreadyRecorded) : null;

  const refetchAll = () => { invalidate(); void detail.refetch(); void outputs.refetch(); };

  const doStart = () => void main.run(async (key) => { await jobCardApi.start(card.id, { version: card.version }, key); refetchAll(); });
  const doResume = () => void main.run(async (key) => { await jobCardApi.resume(card.id, { version: card.version }, key); refetchAll(); });
  const doFinish = () => {
    if (!window.confirm("Finish this job card?")) return;
    void main.run(async (key) => { await jobCardApi.complete(card.id, { version: card.version }, key); refetchAll(); onBack(); });
  };
  const doAssignMe = () => {
    if (!myOperator) return;
    void assign.run(async (key) => {
      await jobCardApi.assign(card.id, { version: card.version, operators: [...card.operators, myOperator.id] }, key);
      refetchAll();
    });
  };
  const doPause = () => {
    if (!pauseReason) return;
    void pause.run(async (key) => {
      await jobCardApi.pause(card.id, { version: card.version, reason_code: Number(pauseReason) }, key);
      refetchAll();
      setScreen("main");
      setPauseReason("");
    });
  };
  const doRecord = () => {
    void record.run(async (key) => {
      await jobCardApi.recordOutput(card.id, {
        version: card.version,
        good: String(good), rejected: String(rejected), scrap: String(scrap),
        rejected_reason: rejectedReason ? Number(rejectedReason) : undefined,
        scrap_reason: scrapReason ? Number(scrapReason) : undefined,
      }, key);
      refetchAll();
      setScreen("main");
      setGood(0); setRejected(0); setScrap(0); setRejectedReason(""); setScrapReason("");
    });
  };

  const selectedPauseReason = pauseReasons.data?.find((r) => r.id === pauseReason);
  const total = good + rejected + scrap;
  const needsRejectedReason = rejected > 0 && !rejectedReason;
  const needsScrapReason = scrap > 0 && !scrapReason;
  const overMax = max !== null && total > max;
  const recordValid = total > 0 && !needsRejectedReason && !needsScrapReason && !overMax;

  const recent = [...(outputs.data ?? [])].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 3);

  return (
    <div className="mx-auto max-w-2xl space-y-5 pb-10">
      <BackLink onBack={onBack} />

      <div className="rounded-2xl border border-border p-4">
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-2xl font-bold">
            {card.number}
            {card.is_rework && <span className="ml-2 rounded bg-purple-100 px-2 py-0.5 text-base font-semibold text-purple-800">Rework</span>}
          </h1>
          <StatusPill status={String(card.status)} />
        </div>
        <p className="mt-1 text-lg">{item?.code ?? "Item"} · {wo?.number ?? `WO #${card.work_order}`}</p>
        <p className="text-base text-muted-foreground">Op {op?.sequence ?? "—"} · {op?.name ?? "—"}</p>
        {card.status === "RUNNING" && card.actual_start && (
          <p className="mt-2 font-mono text-3xl font-bold text-primary">{formatElapsed(now - new Date(card.actual_start).getTime())}</p>
        )}
        {card.status === "PAUSED" && card.hold_reason && (
          <p className="mt-2 rounded-lg bg-amber-100 p-2 text-base text-amber-900">On hold: {card.hold_reason}</p>
        )}
      </div>

      {!amAssigned && (
        <div className="rounded-2xl border border-dashed border-border p-4 text-center">
          <p className="mb-2 text-lg">No operator assigned yet.</p>
          {myOperator && canExecute ? (
            <Button className="min-h-[64px] w-full text-lg" disabled={assign.busy} onClick={doAssignMe}>
              <UserPlus size={20} className="mr-2" /> {assign.busy ? "Assigning…" : "Assign me"}
            </Button>
          ) : (
            <p className="text-base text-muted-foreground">Ask your supervisor to assign this job.</p>
          )}
          {assign.error && <ErrorPanel error={assign.error} onRetry={doAssignMe} onDismiss={assign.cancel} />}
        </div>
      )}

      {screen === "main" && (
        <>
          {main.error && <ErrorPanel error={main.error} onRetry={card.status === "PAUSED" ? doResume : doStart} onDismiss={main.cancel} />}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {canStart && (
              <Button className="min-h-[64px] w-full text-xl" disabled={main.busy} onClick={card.status === "PAUSED" ? doResume : doStart}>
                <Play size={22} className="mr-2" /> {card.status === "PAUSED" ? "RESUME" : "START"}
              </Button>
            )}
            {canPause && (
              <Button variant="outline" className="min-h-[64px] w-full text-xl" onClick={() => setScreen("pause")}>
                <Pause size={22} className="mr-2" /> PAUSE
              </Button>
            )}
            {canRecord && ["RUNNING", "PAUSED"].includes(String(card.status)) && (
              <Button variant="outline" className="min-h-[64px] w-full text-xl" onClick={() => setScreen("output")}>
                Record output
              </Button>
            )}
            {canFinish && (
              <Button variant="outline" className="min-h-[64px] w-full text-xl" disabled={main.busy} onClick={doFinish}>
                <SquareCheck size={22} className="mr-2" /> FINISH
              </Button>
            )}
          </div>
          {max !== null && <p className="text-lg">Max you can record now: <strong>{max.toFixed(2)}</strong></p>}

          <div className="space-y-2">
            <h2 className="text-xl font-semibold">Last output</h2>
            {outputs.isPending ? (
              <p className="text-base text-muted-foreground">Loading…</p>
            ) : !recent.length ? (
              <p className="text-base text-muted-foreground">No output recorded yet.</p>
            ) : (
              recent.map((o) => <OutputRow key={o.id} output={o} />)
            )}
          </div>
        </>
      )}

      {screen === "pause" && (
        <div className="space-y-4">
          <h2 className="text-xl font-semibold">Why are you pausing?</h2>
          {pause.error && <ErrorPanel error={pause.error} onRetry={doPause} onDismiss={pause.cancel} />}
          <div className="grid grid-cols-2 gap-3">
            {(pauseReasons.data ?? []).map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => setPauseReason(r.id)}
                className={`min-h-[64px] rounded-xl border-2 p-3 text-left text-lg font-medium ${pauseReason === r.id ? "border-primary bg-primary/10" : "border-border"}`}
              >
                {r.name}
              </button>
            ))}
          </div>
          {selectedPauseReason?.category === "DOWNTIME" && (
            <p className="rounded-lg bg-amber-100 p-3 text-lg text-amber-900">This will mark the machine as Breakdown.</p>
          )}
          <div className="flex gap-3">
            <Button variant="outline" className="min-h-[64px] flex-1 text-lg" onClick={() => { setScreen("main"); pause.cancel(); setPauseReason(""); }} disabled={pause.busy}>
              Cancel
            </Button>
            <Button className="min-h-[64px] flex-1 text-lg" disabled={pause.busy || !pauseReason} onClick={doPause}>
              {pause.busy ? "Pausing…" : "Confirm pause"}
            </Button>
          </div>
        </div>
      )}

      {screen === "output" && (
        <div className="space-y-4">
          <h2 className="text-xl font-semibold">Record output</h2>
          {max !== null && <p className="text-lg">Max: <strong>{max.toFixed(2)}</strong></p>}
          <div className="space-y-3">
            <OutputField label="Good" value={good} active={activeField === "good"} onFocus={() => setActiveField("good")} onChange={setGood} />
            <OutputField label="Rejected" value={rejected} active={activeField === "rejected"} onFocus={() => setActiveField("rejected")} onChange={setRejected} />
            <OutputField label="Scrap" value={scrap} active={activeField === "scrap"} onFocus={() => setActiveField("scrap")} onChange={setScrap} />
          </div>
          <Keypad
            value={{ good, rejected, scrap }[activeField]}
            onChange={(v) => { if (activeField === "good") setGood(v); else if (activeField === "rejected") setRejected(v); else setScrap(v); }}
          />
          {overMax && <p className="text-lg font-semibold text-red-700">That's more than the max allowed right now.</p>}
          {rejected > 0 && (
            <div>
              <p className="mb-2 text-lg font-medium">Rejection reason *</p>
              <div className="grid grid-cols-2 gap-2">
                {(rejectionReasons.data ?? []).map((r) => (
                  <button key={r.id} type="button" onClick={() => setRejectedReason(r.id)} className={`min-h-[56px] rounded-xl border-2 p-2 text-base font-medium ${rejectedReason === r.id ? "border-primary bg-primary/10" : "border-border"}`}>
                    {r.name}
                  </button>
                ))}
              </div>
            </div>
          )}
          {scrap > 0 && (
            <div>
              <p className="mb-2 text-lg font-medium">Scrap reason *</p>
              <div className="grid grid-cols-2 gap-2">
                {(scrapReasons.data ?? []).map((r) => (
                  <button key={r.id} type="button" onClick={() => setScrapReason(r.id)} className={`min-h-[56px] rounded-xl border-2 p-2 text-base font-medium ${scrapReason === r.id ? "border-primary bg-primary/10" : "border-border"}`}>
                    {r.name}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="flex gap-3">
            <Button variant="outline" className="min-h-[64px] flex-1 text-lg" onClick={() => { setScreen("main"); setGood(0); setRejected(0); setScrap(0); setRejectedReason(""); setScrapReason(""); }}>
              Cancel
            </Button>
            <Button className="min-h-[64px] flex-1 text-lg" disabled={!recordValid} onClick={() => setScreen("confirm")}>
              Next
            </Button>
          </div>
        </div>
      )}

      {screen === "confirm" && (
        <div className="space-y-4">
          <h2 className="text-xl font-semibold">Confirm entry</h2>
          {record.error && <ErrorPanel error={record.error} onRetry={doRecord} onDismiss={() => { record.cancel(); setScreen("output"); }} />}
          <p className="rounded-2xl border border-border p-4 text-xl">
            Save {good} good
            {rejected > 0 && `, ${rejected} rejected (${rejectionReasons.data?.find((r) => r.id === rejectedReason)?.name ?? ""})`}
            {scrap > 0 && `, ${scrap} scrap (${scrapReasons.data?.find((r) => r.id === scrapReason)?.name ?? ""})`}
            ?
          </p>
          <div className="flex gap-3">
            <Button variant="outline" className="min-h-[64px] flex-1 text-lg" disabled={record.busy} onClick={() => setScreen("output")}>
              Back
            </Button>
            <Button className="min-h-[64px] flex-1 text-lg" disabled={record.busy} onClick={doRecord}>
              {record.busy ? "Saving…" : "Save"}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function BackLink({ onBack }: { onBack: () => void }) {
  return (
    <button type="button" onClick={onBack} className="inline-flex min-h-[48px] items-center gap-1 text-lg text-primary">
      <ArrowLeft size={20} /> Job list
    </button>
  );
}

function OutputRow({ output }: { output: ProductionOutput }) {
  return (
    <div className="rounded-xl border border-border p-3 text-base">
      <span>{new Date(output.at).toLocaleTimeString("en-GB", { timeZone: "Asia/Dubai" })}</span>
      {" · "}Good {output.good_base}
      {Number(output.rejected_base) !== 0 && ` · Rejected ${output.rejected_base}`}
      {Number(output.scrap_base) !== 0 && ` · Scrap ${output.scrap_base}`}
      {output.is_correction && " (correction)"}
    </div>
  );
}

function OutputField({ label, value, active, onFocus, onChange }: {
  label: string; value: number; active: boolean; onFocus: () => void; onChange: (v: number) => void;
}) {
  return (
    <div className={`flex items-center justify-between rounded-2xl border-2 p-3 ${active ? "border-primary" : "border-border"}`} onClick={onFocus}>
      <span className="text-lg font-medium">{label}</span>
      <div className="flex items-center gap-3">
        <button type="button" aria-label={`Decrease ${label}`} onClick={(e) => { e.stopPropagation(); onFocus(); onChange(Math.max(0, value - 1)); }} className="flex h-12 w-12 items-center justify-center rounded-full border border-border">
          <Minus size={20} />
        </button>
        <span className="w-16 text-center text-2xl font-bold tabular-nums">{value}</span>
        <button type="button" aria-label={`Increase ${label}`} onClick={(e) => { e.stopPropagation(); onFocus(); onChange(value + 1); }} className="flex h-12 w-12 items-center justify-center rounded-full border border-border">
          <Plus size={20} />
        </button>
      </div>
    </div>
  );
}

function Keypad({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const digit = (d: number) => onChange(Number(`${value}${d}`.replace(/^0+(?=\d)/, "")));
  const backspace = () => onChange(Math.floor(value / 10));
  const clear = () => onChange(0);
  return (
    <div className="grid grid-cols-3 gap-2">
      {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => (
        <button key={d} type="button" onClick={() => digit(d)} className="min-h-[56px] rounded-xl border border-border text-2xl font-semibold active:bg-muted">
          {d}
        </button>
      ))}
      <button type="button" onClick={clear} className="min-h-[56px] rounded-xl border border-border text-lg font-semibold active:bg-muted">C</button>
      <button type="button" onClick={() => digit(0)} className="min-h-[56px] rounded-xl border border-border text-2xl font-semibold active:bg-muted">0</button>
      <button type="button" onClick={backspace} className="min-h-[56px] rounded-xl border border-border text-lg font-semibold active:bg-muted">⌫</button>
    </div>
  );
}

function ErrorPanel({ error, onRetry, onDismiss }: { error: Error; onRetry: () => void; onDismiss: () => void }) {
  const { text, isNetwork } = friendlyMessage(error);
  return (
    <div role="alert" className="space-y-2 rounded-2xl border-2 border-red-300 bg-red-50 p-4 text-lg text-red-900">
      <p className="flex items-center gap-2">{isNetwork && <WifiOff size={20} />} {text}</p>
      <div className="flex gap-2">
        <Button className="min-h-[56px] flex-1 text-lg" onClick={onRetry}>Retry</Button>
        <Button variant="outline" className="min-h-[56px] flex-1 text-lg" onClick={onDismiss}>Dismiss</Button>
      </div>
    </div>
  );
}
