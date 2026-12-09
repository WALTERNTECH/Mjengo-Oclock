import { Info } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api, errorMessage, fieldErrors, invalidate, useApi } from "../api/client";
import { AddressPicker, type PickedAddress } from "../components/AddressPicker";
import { Button, CategoryIcon, Field, Input, Notice, PageHead, Segmented, Select, Stepper, Textarea } from "../components/ui";
import { Head } from "../console/kit";
import { useConfig } from "../context/AuthContext";
import { estimate, kes, ratePhrase, unitWord } from "../lib/format";
import type { Category } from "../types";
import "../styles/posts.css";

// Post a job to the board: the work, how many workers, when and where. Pay is the platform's
// rate for the work, so the post shows each worker exactly what they'll earn. Nothing is paid
// until the poster hires; then it's held in escrow like any booking.

const MAX_DAYS = 30;
const MPESA_MAX = 250_000;
const byDay = (s: { pricing: string; unit: string }) => s.pricing === "per_unit" && s.unit === "day";
const eatToday = () => new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 10);
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const TIMES = Array.from({ length: 27 }, (_, i) => {
  const m = 6 * 60 + 30 + i * 30;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
});
const label12 = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
};
function kmBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const r = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

type Site = { id: string; name: string; address: string; lat: number; lng: number; notes: string; archived: boolean };

/** A page head that fits the shell: the app's, or the employer console's. */
export function Top({ company, title, sub, back, children }: { company?: boolean; title: string; sub?: ReactNode; back?: string; children?: ReactNode }) {
  if (company) return <Head title={title} sub={sub}>{children}</Head>;
  return (
    <>
      <PageHead title={title} back={back} right={children} />
      {sub && (
        <p className="small muted" style={{ marginTop: -12 }}>
          {sub}
        </p>
      )}
    </>
  );
}

export default function PostForm({ company = false }: { company?: boolean }) {
  const nav = useNavigate();
  const cfg = useConfig();
  const [params] = useSearchParams();
  const base = company ? "/employer/posts" : "/posts";
  const cats = useApi<{ categories: Category[] }>("/catalog", { staleMs: 60_000 });
  const sites = useApi<{ sites: Site[] }>(company ? "/employer/sites" : null);
  const active = useMemo(() => (sites.data?.sites ?? []).filter((s) => !s.archived), [sites.data]);

  const [title, setTitle] = useState("");
  const [where, setWhere] = useState<"site" | "address">(company ? "site" : "address");
  const [siteId, setSiteId] = useState(params.get("site") ?? "");
  const [address, setAddress] = useState<PickedAddress | null>(null);
  const [category, setCategory] = useState(params.get("trade") ?? "");
  const [serviceId, setServiceId] = useState("");
  const [workers, setWorkers] = useState(1);
  const [hours, setHours] = useState(0);
  const [quantity, setQuantity] = useState("");
  const [overtime, setOvertime] = useState(0);
  const [date, setDate] = useState(addDays(eatToday(), 2));
  const [time, setTime] = useState("07:30");
  const [notes, setNotes] = useState("");
  const [description, setDescription] = useState("");
  const [po, setPo] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!company || !sites.data) return;
    if (!active.length) setWhere("address");
    else if (!siteId) setSiteId(active[0].id);
  }, [sites.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const site = active.find((s) => s.id === siteId) ?? null;
  const point = where === "site" ? site : address;
  const radius = cfg?.policy.serviceRadiusKm ?? 40;
  const inNairobi = point && cfg ? kmBetween(point, cfg.centre) <= radius : null;
  const cat = cats.data?.categories.find((c) => c.id === category) ?? null;
  const zone = inNairobi === false ? "outside" : "nairobi";
  const services = useMemo(() => (cat?.services ?? []).filter((s) => s.zone === zone), [cat, zone]);
  const svc = services.find((s) => s.id === serviceId) ?? null;

  useEffect(() => {
    if (cats.data && !category) setCategory(cats.data.categories[0]?.id ?? "");
  }, [cats.data]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!svc && services.length) setServiceId(services[0].id);
  }, [services]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!svc) return;
    if (svc.pricing === "hourly" && hours < svc.minQty) setHours(svc.minQty);
    if (!svc.overtimeRate) setOvertime(0);
    if (byDay(svc) && !(Number(quantity) >= svc.minQty && Number(quantity) <= MAX_DAYS)) setQuantity(String(svc.minQty));
    if (svc.pricing === "per_unit" && !byDay(svc)) setQuantity("");
  }, [svc?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const qty = Number(quantity) || 0;
  const clientPct = cfg?.fees.clientPct ?? 9;
  const workerPct = cfg?.fees.workerPct ?? 9;
  const each = svc ? estimate(svc, { hours: Math.max(hours, svc.minQty), quantity: Math.max(qty, svc.pricing === "per_unit" ? 0 : 1), overtimeHours: overtime }, clientPct) : null;
  const earn = each ? each.base - Math.round((each.base * workerPct) / 100) : 0;
  const all = each ? each.total * workers : 0;
  const startAt = `${date}T${time}:00+03:00`;

  const validate = () => {
    const e: Record<string, string> = {};
    if (title.trim().length < 6) e.title = "Give the post a short title";
    if (where === "site" && !site) e.siteId = "Choose a site";
    if (where === "address" && !address) e.address = "Choose where the work is";
    if (!svc) e.service = inNairobi === false ? "This trade only works in the Nairobi area" : "Choose the work";
    if (svc?.pricing === "per_unit" && (!qty || qty < svc.minQty)) e.quantity = `Enter how many ${unitWord(svc.unit, 2)} (at least ${svc.minQty})`;
    if (description.trim().length < 20) e.description = "Describe the work in a few sentences";
    if (Date.parse(startAt) < Date.now() + 2 * 3_600_000) e.scheduledFor = "Set a start at least 2 hours away, so workers have time to apply";
    if (all > MPESA_MAX) e.workers = `Hiring all of them would be over the ${kes(MPESA_MAX)} M-Pesa limit for one payment. Ask for fewer workers or days.`;
    setErrors(e);
    return !Object.keys(e).length;
  };

  const submit = async () => {
    setError(null);
    if (!validate() || !svc) return;
    setBusy(true);
    try {
      const useSite = company && where === "site" ? site!.id : null;
      const r = await api.post<{ id: string }>("/posts", {
        forCompany: company || undefined,
        siteId: useSite,
        ...(useSite ? {} : { address: address!.label, lat: address!.lat, lng: address!.lng }),
        addressNotes: notes || undefined,
        serviceId: svc.id,
        title: title.trim(),
        description: description.trim(),
        workers,
        hours: svc.pricing === "hourly" ? Math.max(hours, svc.minQty) : undefined,
        quantity: svc.pricing === "per_unit" ? qty : undefined,
        overtimeHours: svc.pricing === "shift" && svc.overtimeRate ? overtime : undefined,
        scheduledFor: startAt,
        poNumber: company ? po || null : undefined,
      });
      void invalidate("/posts");
      nav(`${base}/${r.data.id}`, { replace: true });
    } catch (e) {
      setError(errorMessage(e));
      setErrors(fieldErrors(e));
    } finally {
      setBusy(false);
    }
  };

  if (!cats.data || (company && !sites.data)) return <div className="card" style={{ height: 240 }} />;

  return (
    <div className="stack g-16 post-wrap">
      <Top company={company} title="Post a job" back={base} sub="Workers of the trade see it on the job board and apply. You choose who to hire, and pay into escrow only then." />
      <div className="book-grid">
        <div className="stack g-16">
          <section className="card stack g-12">
            <div className="strong">The job</div>
            <Input label="Title" placeholder="e.g. Paint a 3-bedroom house in Kilimani" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} error={errors.title} />
            <div className="trade-pick" role="group" aria-label="Trade">
              {cats.data.categories.map((c) => (
                <button key={c.id} type="button" aria-pressed={c.id === category} onClick={() => setCategory(c.id)}>
                  <CategoryIcon id={c.id} size={18} />
                  <span>{c.name}</span>
                </button>
              ))}
            </div>
            {services.length ? (
              services.map((s) => (
                <button key={s.id} type="button" className="svc" aria-pressed={s.id === serviceId} onClick={() => setServiceId(s.id)}>
                  <span className="radio-dot" />
                  <span className="grow stack g-4">
                    <span className="strong">{s.name}</span>
                    <span className="small muted">{s.description}</span>
                  </span>
                  <span className="stack" style={{ alignItems: "flex-end" }}>
                    <span className="price">{kes(s.rate)}</span>
                    <span className="per">{s.unitPhrase}</span>
                  </span>
                </button>
              ))
            ) : (
              <Notice tone="warn">{cat ? `${cat.name} is only booked in the Nairobi area.` : "Choose a trade."}</Notice>
            )}
            {errors.service && <div className="small red strong">{errors.service}</div>}
            <Textarea
              label="What needs doing"
              placeholder="e.g. Two coats on all inside walls of a 3-bedroom house, about 300 square metres. Paint and rollers are on site."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={1500}
              rows={4}
              error={errors.description}
              hint="Shown on the board. Phone numbers and emails are removed: you talk to the workers you hire through the booking."
            />
          </section>

          <section className="card stack g-14">
            <div className="strong">Workers</div>
            <Field label="How many workers?" error={errors.workers} hint="You can hire fewer than this. Each hire is its own booking.">
              <Stepper value={workers} onChange={setWorkers} min={1} max={30} format={(v) => `${v} ${v === 1 ? "worker" : "workers"}`} />
            </Field>
            {svc?.pricing === "hourly" && (
              <Field label="Hours each">
                <Stepper value={Math.max(hours, svc.minQty)} onChange={setHours} min={svc.minQty} max={24} step={svc.minQty % 1 ? 0.5 : 1} format={(v) => `${v} h`} />
              </Field>
            )}
            {svc && byDay(svc) && (
              <Field label="Days each" error={errors.quantity} hint={ratePhrase(svc)}>
                <Stepper value={Math.max(qty, svc.minQty)} onChange={(v) => setQuantity(String(v))} min={svc.minQty} max={MAX_DAYS} format={(v) => `${v} ${unitWord("day", v)}`} />
              </Field>
            )}
            {svc?.pricing === "per_unit" && !byDay(svc) && (
              <Input
                label={`${unitWord(svc.unit, 2)[0].toUpperCase()}${unitWord(svc.unit, 2).slice(1)} each`}
                inputMode="numeric"
                placeholder="e.g. 50"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value.replace(/[^\d.]/g, "").slice(0, 7))}
                error={errors.quantity}
                hint={ratePhrase(svc)}
              />
            )}
            {svc?.pricing === "shift" &&
              (svc.overtimeRate ? (
                <Field label={`Hours beyond the ${svc.shiftHours}-hour shift, each`} hint={`Billed at ${kes(svc.overtimeRate)} per hour.`}>
                  <Stepper value={overtime} onChange={setOvertime} min={0} max={8} format={(v) => (v ? `+${v} h` : "None")} />
                </Field>
              ) : (
                <p className="small muted">A standard {svc.shiftHours}-hour shift each.</p>
              ))}
          </section>

          <section className="card stack g-12">
            <div className="strong">When and where</div>
            <div className="pair">
              <Input type="date" label="Start date" value={date} min={eatToday()} max={addDays(eatToday(), 14)} onChange={(e) => setDate(e.target.value)} />
              <Select label="Start time" value={time} onChange={(e) => setTime(e.target.value)}>
                {TIMES.map((t) => (
                  <option key={t} value={t}>
                    {label12(t)}
                  </option>
                ))}
              </Select>
            </div>
            {errors.scheduledFor && <div className="small red strong">{errors.scheduledFor}</div>}
            {company && active.length > 0 && (
              <Segmented
                value={where}
                onChange={setWhere}
                options={[
                  { value: "site", label: "A saved site" },
                  { value: "address", label: "Another address" },
                ]}
              />
            )}
            {where === "site" ? (
              <>
                <Select label="Site" value={siteId} onChange={(e) => setSiteId(e.target.value)} error={errors.siteId}>
                  {active.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </Select>
                {site && <p className="small muted">{site.address}</p>}
              </>
            ) : (
              <AddressPicker value={address} onChange={setAddress} scope="kenya" error={errors.address} />
            )}
            <Input
              label="Access notes (private)"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={300}
              placeholder={site?.notes || "Gate, floor, who to ask for"}
              hint="Only the workers you hire see the address and these notes. The board shows the area."
            />
            {company && <Input label="PO or reference number (optional)" value={po} onChange={(e) => setPo(e.target.value)} maxLength={60} hint="Goes on each hire's booking and the statement." />}
          </section>
        </div>

        <aside className="book-sum">
          <div className="card stack g-12">
            <div className="strong">Summary</div>
            {svc && each ? (
              <>
                <div className="sum-line">
                  <span>{svc.name}</span>
                  <span>{kes(each.base)}</span>
                </div>
                <div className="tiny muted">{each.detail}</div>
                <div className="sum-line strong">
                  <span>Each worker earns</span>
                  <span>{kes(earn)}</span>
                </div>
                <div className="tiny muted">Shown on the board, after our {workerPct}% fee.</div>
                <div className="sum-line">
                  <span>You pay per hire</span>
                  <span>{kes(each.total)}</span>
                </div>
                <div className="tiny muted">The rate plus our {clientPct}% booking fee.</div>
                <div className="sum-total">
                  <span>All {workers}</span>
                  <span>{kes(all)}</span>
                </div>
                {all > MPESA_MAX && <Notice tone="warn">Over the {kes(MPESA_MAX)} M-Pesa limit for one payment. Ask for fewer workers or days.</Notice>}
              </>
            ) : (
              <p className="small muted">Choose the work to see the pay.</p>
            )}
            {error && <Notice tone="error">{error}</Notice>}
            <Button variant="primary" size="lg" block loading={busy} disabled={!svc} onClick={() => void submit()}>
              Post the job
            </Button>
            <p className="tiny muted">
              <Info size={12} /> Posting is free. You pay only for the workers you hire, into escrow, and they're paid when you approve the work.{" "}
              <Link to="/legal/policies" className="link" target="_blank">
                Rates, fees and cancellations
              </Link>
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}
