import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, CalendarClock, ClipboardList, Globe, TriangleAlert, UserPlus, UserRound, Clock, Smartphone, X } from "lucide-react";
import { Button } from "../../components/ui/button";
import { CardSkeleton, DataState } from "../../components/ui/async-state";
import { toast } from "../../components/ui/toast";
import { Field } from "../../components/sales/ui";
import { useMasterList } from "../../hooks/useMasters";
import { useEnquiry, useEnquiryMutations } from "../../hooks/useEnquiries";
import { checkMobile, duplicatesOf, fieldErrors } from "../../api/enquiries";
import { ApiError } from "../../api/http";
import { addDays, dubaiToday } from "../../lib/formatters";
import { go, setLeaveGuard } from "../../lib/route";
import { cn } from "../../lib/utils";
import type { DuplicateEnquiry, Enquiry } from "../../types/enquiry";

const BASE = "crm/client-enquiries";
const DUBAI_OFFSET = "+04:00"; // Dubai has no daylight saving.
const TIME_CHIPS = [["9 am", "09:00"], ["10 am", "10:00"], ["11 am", "11:00"], ["2 pm", "14:00"], ["4 pm", "16:00"], ["6 pm", "18:00"]] as const;
const DEFAULT_TIME = "10:00";

interface FormState {
  name: string; countryId: number | null; mobile: string; email: string;
  sourceId: number | null; requirements: string; date: string; time: string;
}
const group = (digits: string) => digits.replace(/(\d{3})(?=\d)/g, "$1 ");
const chip = (on: boolean, disabled = false) =>
  cn("min-h-11 rounded-full border px-4 text-sm font-medium transition-colors",
    on ? "border-foreground bg-foreground text-background" : "border-border bg-card text-muted-foreground",
    disabled ? "cursor-not-allowed opacity-40" : !on && "hover:text-foreground");

function nextMonday(today: string) {
  const day = new Date(`${today}T00:00:00Z`).getUTCDay();
  return addDays(today, ((8 - day) % 7) || 7);
}
const followUpLabel = (date: string, time: string) =>
  new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Dubai" })
    .format(new Date(`${date}T${time}:00${DUBAI_OFFSET}`));

function Section({ icon: Icon, title, hint, children }: { icon: typeof Globe; title: string; hint: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-4 border-t border-border py-7 first:border-t-0 first:pt-0 md:grid-cols-[190px_minmax(0,1fr)] md:gap-8">
      <div className="flex items-start gap-3">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-primary/10 text-primary"><Icon size={18} aria-hidden="true" /></span>
        <div><h2 className="text-sm font-semibold">{title}</h2><p className="mt-0.5 text-xs text-muted-foreground">{hint}</p></div>
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

export function EnquiryFormPage({ id }: { id?: number }) {
  const existing = useEnquiry(id);
  if (id !== undefined && existing.isPending) return <CardSkeleton className="!min-h-[420px]" />;
  if (id !== undefined && existing.isError) return <DataState error onRetry={() => existing.refetch()} />;
  return <EnquiryEditor enquiry={existing.data} />;
}

function EnquiryEditor({ enquiry }: { enquiry?: Enquiry }) {
  const countries = useMasterList("countries", { activeOnly: true });
  const sources = useMasterList("enquiry-sources", { activeOnly: true });
  const { save } = useEnquiryMutations();
  const today = dubaiToday();

  const dialCountries = useMemo(() => (countries.data ?? []).filter((c) => String(c.dial_code ?? "").trim()), [countries.data]);
  const defaultCountry = dialCountries.find((c) => c.is_default) ?? dialCountries[0];
  const defaultSource = (sources.data ?? []).find((s) => s.is_default) ?? sources.data?.[0];

  const blank = (): FormState => ({ name: "", countryId: defaultCountry?.id ?? null, mobile: "", email: "", sourceId: defaultSource?.id ?? null, requirements: "", date: "", time: "" });
  const [form, setForm] = useState<FormState>(() =>
    enquiry
      ? {
          name: enquiry.name, countryId: enquiry.mobileCountryId, mobile: group(enquiry.mobileNational), email: enquiry.email,
          sourceId: enquiry.sourceId, requirements: enquiry.requirements,
          date: enquiry.followUpAt?.slice(0, 10) ?? "", time: enquiry.followUpAt?.slice(11, 16) ?? "",
        }
      : blank(),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [dupes, setDupes] = useState<DuplicateEnquiry[]>([]);
  const [dirty, setDirty] = useState(false);
  const submitting = useRef(false);
  const nameInput = useRef<HTMLInputElement>(null);

  // The master lists load after first render: fill in the defaults once they arrive.
  useEffect(() => {
    if (enquiry) return;
    setForm((f) => ({ ...f, countryId: f.countryId ?? defaultCountry?.id ?? null, sourceId: f.sourceId ?? defaultSource?.id ?? null }));
  }, [enquiry, defaultCountry?.id, defaultSource?.id]);
  useEffect(() => {
    setLeaveGuard(dirty ? "Discard this enquiry? What you typed will be lost." : null);
    return () => setLeaveGuard(null);
  }, [dirty]);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => ({ ...e, [key]: "" }));
    setDirty(true);
  };
  const country = dialCountries.find((c) => c.id === form.countryId) ?? (countries.data ?? []).find((c) => c.id === form.countryId);
  const dial = String(country?.dial_code ?? defaultCountry?.dial_code ?? "+971");

  const setFollowUp = (date: string) => {
    setForm((f) => ({ ...f, date, time: date ? f.time || DEFAULT_TIME : "" }));
    setErrors((e) => ({ ...e, followUpAt: "" }));
    setDirty(true);
  };
  const followUpAt = form.date ? `${form.date}T${form.time || DEFAULT_TIME}:00${DUBAI_OFFSET}` : null;

  /** Tidy the number and look for an enquiry that already uses it. */
  const checkNumber = async () => {
    if (!form.mobile.trim()) return;
    try {
      const result = await checkMobile({ mobile: form.mobile, mobileCountryId: form.countryId, excludeId: enquiry?.id });
      setForm((f) => ({ ...f, countryId: result.mobileCountryId, mobile: group(result.mobileNational) }));
      setDupes(result.duplicates);
    } catch (error) {
      setDupes([]);
      const message = fieldErrors(error).mobile ?? (error instanceof Error ? error.message : "");
      if (message) setErrors((e) => ({ ...e, mobile: message }));
    }
  };

  const validate = () => {
    const next: Record<string, string> = {};
    if (!form.name.trim()) next.name = "Enter the client's name.";
    if (!form.mobile.trim()) next.mobile = "Enter a mobile number.";
    if (form.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) next.email = "Enter a valid email or leave it empty.";
    if (!form.sourceId) next.sourceId = "Choose a source.";
    if (followUpAt && followUpAt !== enquiry?.followUpAt && new Date(followUpAt) <= new Date()) next.followUpAt = "Pick a time in the future.";
    setErrors(next);
    if (Object.keys(next).length) requestAnimationFrame(() => document.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
    return Object.keys(next).length === 0;
  };

  const submit = async (another: boolean) => {
    if (submitting.current || !validate()) return;
    submitting.current = true;
    try {
      const saved = await save.mutateAsync({
        id: enquiry?.id, version: enquiry?.version, confirmDuplicate: dupes.length > 0,
        data: {
          name: form.name.trim(), mobile: form.mobile, mobileCountryId: form.countryId, email: form.email.trim(),
          sourceId: form.sourceId!, requirements: form.requirements.trim(), followUpAt,
        },
      });
      setDirty(false);
      setLeaveGuard(null);
      toast({ title: enquiry ? "Enquiry updated" : "Enquiry saved", description: `${saved.number} · ${saved.name}` });
      if (another && !enquiry) {
        setForm(blank());
        setErrors({});
        setDupes([]);
        requestAnimationFrame(() => nameInput.current?.focus());
      } else go(BASE);
    } catch (error) {
      const found = duplicatesOf(error);
      if (found.length) {
        setDupes(found);
        toast({ title: "This number is already saved", description: "Check the enquiry shown, then save anyway if it is a different one." });
      } else if (Object.keys(fieldErrors(error)).length) setErrors(fieldErrors(error));
      else toast({ tone: "error", title: "Couldn’t save the enquiry", description: error instanceof Error ? error.message : undefined });
      if (error instanceof ApiError && error.code === "version_conflict") setErrors({ form: "Someone else changed this enquiry. Go back and reopen it." });
    } finally {
      submitting.current = false;
    }
  };
  const cancel = () => go(BASE);
  const saveLabel = dupes.length ? "Save anyway" : enquiry ? "Save changes" : "Save enquiry";

  return (
    <form
      className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start"
      noValidate
      onSubmit={(event) => { event.preventDefault(); void submit(false); }}
    >
      <div className="min-w-0 space-y-4">
        <button type="button" className="inline-flex min-h-11 items-center gap-2 rounded-full px-3 text-sm font-medium text-muted-foreground hover:text-foreground" onClick={cancel}>
          <ArrowLeft size={16} aria-hidden="true" /> Back to Client Enquiries
        </button>
        <header className="flex items-center gap-4 rounded-3xl bg-gradient-to-br from-[#0b1220] via-[#0f2231] to-[#14566b] px-6 py-5 text-white">
          <span className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-white/10"><UserPlus size={24} aria-hidden="true" /></span>
          <div className="min-w-0">
            <h1 className="text-xl font-semibold">{enquiry ? `Edit ${enquiry.number}` : "New client enquiry"}</h1>
            <p className="text-sm text-white/75">Only name and mobile number are required. The rest can wait.</p>
          </div>
        </header>

        <div className="dashboard-card !p-6 sm:!p-8">
          {errors.form && <p role="alert" className="q-error mb-4">{errors.form}</p>}

          <Section icon={UserRound} title="Contact" hint="Who should we talk to?">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Name" htmlFor="enq-name" error={errors.name}>
                <input ref={nameInput} id="enq-name" className="q-input" autoFocus placeholder="e.g. Rahul Sharma" maxLength={120} value={form.name}
                  aria-invalid={!!errors.name} onChange={(e) => set("name", e.target.value)} />
              </Field>
              <Field label="Mobile number" htmlFor="enq-mobile" error={errors.mobile}>
                <div className="flex gap-2">
                  <select aria-label="Country code" className="q-input !w-[104px] shrink-0 px-2" value={form.countryId ?? ""} onChange={(e) => { set("countryId", Number(e.target.value)); setDupes([]); }}>
                    {dialCountries.length === 0 && <option value="">—</option>}
                    {(country && !dialCountries.includes(country) ? [country, ...dialCountries] : dialCountries).map((c) => <option key={c.id} value={c.id}>{String(c.dial_code)} {c.code}</option>)}
                  </select>
                  <input id="enq-mobile" className="q-input min-w-0 flex-1" inputMode="tel" autoComplete="off" placeholder="50 123 4567" value={form.mobile}
                    aria-invalid={!!errors.mobile} onChange={(e) => { set("mobile", e.target.value); setDupes([]); }} onBlur={() => void checkNumber()} />
                </div>
              </Field>
              <Field label="Email (optional)" htmlFor="enq-email" error={errors.email} className="sm:col-span-2">
                <input id="enq-email" type="email" className="q-input" placeholder="name@company.com" maxLength={254} value={form.email}
                  aria-invalid={!!errors.email} onChange={(e) => set("email", e.target.value)} />
              </Field>
            </div>
            {dupes.length > 0 && (
              <div role="alert" className="q-banner q-banner-warning mt-4 flex gap-3 text-sm">
                <TriangleAlert size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="font-medium">This number already belongs to {dupes.length === 1 ? "an enquiry" : `${dupes.length} enquiries`}.</p>
                  <ul className="mt-1 space-y-0.5">
                    {dupes.map((d) => (
                      <li key={d.id}>
                        <a className="font-medium underline" href={`#${BASE}/${d.id}/edit`} target="_blank" rel="noreferrer">{d.number}</a> · {d.name} · {d.status}
                      </li>
                    ))}
                  </ul>
                  <p className="mt-1 text-xs">If this is a different enquiry from the same person, use “Save anyway”.</p>
                </div>
              </div>
            )}
          </Section>

          <Section icon={Globe} title="Source" hint="Where did this enquiry come from?">
            {sources.isLoading ? <div className="skeleton h-11 w-full" /> : (
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Source">
                {(sources.data ?? []).filter((s) => s.is_active || s.id === form.sourceId).map((s) => (
                  <button key={s.id} type="button" role="radio" aria-checked={form.sourceId === s.id} className={chip(form.sourceId === s.id)} onClick={() => set("sourceId", s.id)}>
                    {s.name}
                  </button>
                ))}
              </div>
            )}
            {errors.sourceId && <p className="q-error mt-2">{errors.sourceId}</p>}
          </Section>

          <Section icon={ClipboardList} title="Requirements" hint="A line or two is enough.">
            <textarea id="enq-requirements" aria-label="Requirements" rows={5} maxLength={500} className="q-input h-auto py-3" placeholder="What does the client need? (optional)" value={form.requirements}
              onChange={(e) => set("requirements", e.target.value)} />
            <p className="mt-1 text-right text-xs text-muted-foreground">{form.requirements.length} / 500</p>
          </Section>

          <Section icon={CalendarClock} title="Follow-up" hint="When to reach out next (optional).">
            <div className="flex flex-wrap gap-2">
              {([["Tomorrow", addDays(today, 1)], ["In 3 days", addDays(today, 3)], ["Next Monday", nextMonday(today)]] as const).map(([label, date]) => (
                <button key={label} type="button" className={chip(form.date === date)} onClick={() => setFollowUp(date)}>{label}</button>
              ))}
            </div>
            <div className="mt-4 grid gap-4 sm:grid-cols-[1.4fr_1fr]">
              <Field label="Date" htmlFor="enq-date" error={errors.followUpAt}>
                <input id="enq-date" type="date" className="q-input" min={today} value={form.date} aria-invalid={!!errors.followUpAt} onChange={(e) => setFollowUp(e.target.value)} />
              </Field>
              <Field label="Time (Dubai)" htmlFor="enq-time">
                <input id="enq-time" type="time" className="q-input" disabled={!form.date} value={form.time} onChange={(e) => set("time", e.target.value)} />
              </Field>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              {TIME_CHIPS.map(([label, value]) => (
                <button key={value} type="button" disabled={!form.date} className={cn(chip(form.time === value, !form.date), "min-h-9 px-3 text-xs")} onClick={() => set("time", value)}>{label}</button>
              ))}
            </div>
            <p className="mt-3 flex items-center gap-2 text-sm text-muted-foreground">
              <Clock size={14} aria-hidden="true" />
              {form.date ? <>Follow-up: <b className="font-medium text-foreground">{followUpLabel(form.date, form.time || DEFAULT_TIME)}</b></> : "No follow-up set"}
              {form.date && <button type="button" className="ml-1 inline-flex items-center gap-1 text-xs underline" onClick={() => setFollowUp("")}><X size={12} /> Clear</button>}
            </p>
          </Section>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-6">
            <Button type="button" variant="ghost" className="h-11" onClick={cancel}><ArrowLeft size={16} /> Back to enquiries</Button>
            <div className="flex flex-wrap gap-2">
              {!enquiry && <Button type="button" variant="outline" className="h-11" disabled={save.isPending} onClick={() => void submit(true)}>{dupes.length ? "Save anyway & add another" : "Save & add another"}</Button>}
              <Button type="submit" className="h-11" disabled={save.isPending}>{save.isPending ? "Saving…" : saveLabel}</Button>
            </div>
          </div>
        </div>
      </div>

      <aside className="dashboard-card lg:sticky lg:top-24" aria-labelledby="enq-tips">
        <h2 id="enq-tips" className="mb-4 text-base font-semibold">Good to know</h2>
        <ul className="space-y-4 text-sm text-muted-foreground">
          <li className="flex gap-3"><Smartphone size={18} className="mt-0.5 shrink-0 text-primary" aria-hidden="true" />Paste a number in any format; we’ll tidy it to {dial}.</li>
          <li className="flex gap-3"><TriangleAlert size={18} className="mt-0.5 shrink-0 text-primary" aria-hidden="true" />You’ll be warned if the number already belongs to an enquiry.</li>
          <li className="flex gap-3"><UserPlus size={18} className="mt-0.5 shrink-0 text-primary" aria-hidden="true" />Assign it to a salesperson later, from the enquiry list.</li>
          <li className="flex gap-3"><Clock size={18} className="mt-0.5 shrink-0 text-primary" aria-hidden="true" />Follow-ups are in Dubai time and show up in Overdue once missed.</li>
        </ul>
      </aside>
    </form>
  );
}
