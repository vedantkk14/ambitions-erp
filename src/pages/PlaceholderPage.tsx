import { Construction } from "lucide-react";

export function PlaceholderPage({ title }: { title: string }) {
  return (
    <section className="dashboard-card flex min-h-56 flex-col items-center justify-center gap-3 text-center">
      <span className="card-icon !h-11 !w-11"><Construction size={20} /></span>
      <h2 className="text-base font-semibold">{title}</h2>
      <p className="text-sm text-muted-foreground">This page is ready for future setup.</p>
    </section>
  );
}
