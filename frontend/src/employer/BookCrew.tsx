import { CalendarClock, Clock, Info } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { errorMessage, fieldErrors, useApi } from "../api/client";
import { AddressPicker, type PickedAddress } from "../components/AddressPicker";
import { PaymentSheet } from "../components/PaymentSheet";
import { Button, CategoryIcon, Field, Input, Notice, Segmented, Select, Stepper, Textarea } from "../components/ui";
import { Head, Loading } from "../console/kit";
import { useConfig } from "../context/AuthContext";
import { estimate, kes, newKey, ratePhrase, unitWord } from "../lib/format";
import type { Category, Started } from "../types";
import { canBook, emp, useEmp, useMembership, type CrewFull, type Site } from "./api";
import { useCounts } from "./Shell";
import "../styles/posts.css";

// Book a crew: N workers of one trade, at a saved site or an address, now or at a set time,
// priced exactly as single bookings are (rate + 9% fee per worker), and paid with one M-Pesa
// prompt for the lot. Each worker is dispatched separately to the nearest free tradesperson.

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

export function BookCrew() {
  const m = useMembership();
  const nav = useNavigate();
  const counts = useCounts();
  const cfg = useConfig();
  const [params] = useSearchParams();
  const cats = useApi<{ categories: Category[] }>("/catalog", { staleMs: 60_000 });
  const sites = useEmp<{ sites: Site[] }>("/sites");
  const active = useMemo(() => (sites.data?.sites ?? []).filter((s) => !s.archived), [sites.data]);

  const [where, setWhere] = useState<"site" | "address">("site");
  const [siteId, setSiteId] = useState(params.get("site") ?? "");
  const [address, setAddress] = useState<PickedAddress | null>(null);
  const [saveAs, setSaveAs] = useState("");
  const [category, setCategory] = useState(params.get("trade") ?? "");
  const [serviceId, setServiceId] = useState("");
  const [size, setSize] = useState(4);
  const [hours, setHours] = useState(0);
  const [quantity, setQuantity] = useState("");
  const [overtime, setOvertime] = useState(0);
  const [when, setWhen] = useState<"asap" | "later">("later");
  const [date, setDate] = useState(addDays(eatToday(), 1));
  const [time, setTime] = useState("07:30");
  const [notes, setNotes] = useState("");
  const [description, setDescription] = useState("");
  const [po, setPo] = useState("");
  const [key] = useState(newKey);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [crew, setCrew] = useState<CrewFull | null>(null);

  // A company with no saved sites books to an address (and may save it).
  useEffect(() => {
    if (sites.data && !active.length) setWhere("address");
    if (sites.data && active.length && !siteId) setSiteId(active[0].id);
  }, [sites.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const site = active.find((s) => s.id === siteId) ?? null;
  const point = where === "site" ? site : address;
  const radius = cfg?.policy.serviceRadiusKm ?? 40;
  const inNairobi = point && cfg ? kmBetween(point, cfg.centre) <= radius : null;
  const cat = cats.data?.categories.find((c) => c.id === category) ?? null;
  // Site visits are priced by zone; everything else is Nairobi-only.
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
  const pct = cfg?.fees.clientPct ?? 9;
  const each = svc ? estimate(svc, { hours: Math.max(hours, svc.minQty), quantity: Math.max(qty, svc.pricing === "per_unit" ? 0 : 1), overtimeHours: overtime }, pct) : null;
  const total = each ? each.total * size : 0;
  const scheduledFor = when === "later" ? `${date}T${time}:00+03:00` : null;

  if (!canBook(m))
    return (
      <div className="stack g-16">
        <Head title="Book a crew" />
        <Notice>{m.employer.status !== "active" ? "This company account is paused, so new bookings are off." : "Viewers can't book. Ask an owner to make you a manager."}</Notice>
      </div>
    );
  if (!cats.data || !sites.data) return <Loading />;

  const validate = () => {
    const e: Record<string, string> = {};
    if (where === "site" && !site) e.siteId = "Choose a site";
    if (where === "address" && !address) e.address = "Choose the address";
    if (!svc) e.service = inNairobi === false ? "This trade only works in the Nairobi area" : "Choose the work";
    if (svc?.pricing === "per_unit" && (!qty || qty < svc.minQty)) e.quantity = `Enter how many ${unitWord(svc.unit, 2)} (at least ${svc.minQty})`;
    if (description.trim().length < 10) e.description = "Describe the work in a sentence or two";
    if (scheduledFor && Date.parse(scheduledFor) < Date.now() + 30 * 60_000) e.when = "Pick a time at least 30 minutes from now";
    if (total > MPESA_MAX) e.size = `M-Pesa takes up to ${kes(MPESA_MAX)} in one payment. Book fewer workers or days, then book the rest as a second crew.`;
    setErrors(e);
    return !Object.keys(e).length;
  };

  const submit = async () => {
    setError(null);
    if (!validate() || !svc) return;
    setBusy(true);
    try {
      let useSite = where === "site" ? site!.id : null;
      if (where === "address" && saveAs.trim().length >= 2) {
        useSite = (await emp.post<{ id: string }>("/sites", { name: saveAs.trim(), address: address!.label, lat: address!.lat, lng: address!.lng, notes })).id;
        setWhere("site");
        setSiteId(useSite);
        void sites.reload();
      }
      const r = await emp.post<{ crew: CrewFull }>("/crews", {
        serviceId: svc.id,
        size,
        siteId: useSite,
        ...(useSite ? {} : { address: address!.label, lat: address!.lat, lng: address!.lng }),
        addressNotes: notes || undefined,
        hours: svc.pricing === "hourly" ? Math.max(hours, svc.minQty) : undefined,
        quantity: svc.pricing === "per_unit" ? qty : undefined,
        overtimeHours: svc.pricing === "shift" && svc.overtimeRate ? overtime : undefined,
        description,
        scheduledFor,
        poNumber: po,
        clientKey: key,
      });
      setCrew(r.crew);
      void counts.reload();
    } catch (e) {
      setError(errorMessage(e));
      setErrors(fieldErrors(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack g-16">
      <Head title="Book a crew" sub="Several workers of one trade, dispatched together and paid with one M-Pesa prompt." />
      <div className="book-grid">
        <div className="stack g-16">
          <section className="card stack g-12">
            <div className="strong">Where</div>
            {active.length > 0 && (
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
                {site && (
                  <p className="small muted">
                    {site.address}
                    {site.notes ? ` · ${site.notes}` : ""}
                  </p>
                )}
              </>
            ) : (
              <>
                <AddressPicker value={address} onChange={setAddress} scope="kenya" error={errors.address} showMap={false} />
                <Input label="Save it as a site (optional)" value={saveAs} onChange={(e) => setSaveAs(e.target.value)} placeholder="e.g. Ruaka apartments, Block C" hint="So next time you just pick it." />
              </>
            )}
            <Input label="Access notes for the workers" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={300} placeholder={site?.notes || "Gate, floor, who to ask for"} />
          </section>

          <section className="card stack g-12">
            <div className="strong">Trade and rate</div>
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
              <Notice tone="warn">{cat ? `${cat.name} is only booked in the Nairobi area. Choose a site in Nairobi.` : "Choose a trade."}</Notice>
            )}
            {errors.service && <div className="small red strong">{errors.service}</div>}
          </section>

          <section className="card stack g-14">
            <div className="strong">Crew</div>
            <Field label="How many workers?" error={errors.size} hint={`Each is a separate booking with their own invoice. Up to 30 in one crew.`}>
              <Stepper value={size} onChange={setSize} min={1} max={30} format={(v) => `${v} ${v === 1 ? "worker" : "workers"}`} />
            </Field>
            {svc?.pricing === "hourly" && (
              <Field label="Hours each" hint="Extra time needs your approval before it's charged.">
                <Stepper value={Math.max(hours, svc.minQty)} onChange={setHours} min={svc.minQty} max={24} step={svc.minQty % 1 ? 0.5 : 1} format={(v) => `${v} h`} />
              </Field>
            )}
            {svc && byDay(svc) && (
              <Field label="Days each" error={errors.quantity} hint={`${ratePhrase(svc)}. A worker asks you in the app before adding a day.`}>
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
            <div className="strong">When</div>
            <Segmented
              value={when}
              onChange={setWhen}
              options={[
                { value: "later", label: <span className="row g-6" style={{ justifyContent: "center" }}><CalendarClock size={16} /> Schedule</span> },
                { value: "asap", label: <span className="row g-6" style={{ justifyContent: "center" }}><Clock size={16} /> Right away</span> },
              ]}
            />
            {when === "later" && (
              <div className="grid-2">
                <Input type="date" label="Date" value={date} min={eatToday()} max={addDays(eatToday(), 14)} onChange={(e) => setDate(e.target.value)} />
                <Select label="Start time" value={time} onChange={(e) => setTime(e.target.value)}>
                  {TIMES.map((t) => (
                    <option key={t} value={t}>
                      {label12(t)}
                    </option>
                  ))}
                </Select>
              </div>
            )}
            {errors.when && <div className="small red strong">{errors.when}</div>}
          </section>

          <section className="card stack g-12">
            <div className="strong">The work</div>
            <Textarea label="What needs doing" placeholder="e.g. Paint the stairwell and corridors on floors 1 to 3. Paint is on site." value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} error={errors.description} rows={3} />
            <Input label="PO or reference number (optional)" value={po} onChange={(e) => setPo(e.target.value)} maxLength={60} hint="Shown on the statement and CSV." />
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
                <div className="sum-line">
                  <span>Booking fee ({pct}%)</span>
                  <span>{kes(each.fee)}</span>
                </div>
                <div className="sum-line strong">
                  <span>Per worker</span>
                  <span>{kes(each.total)}</span>
                </div>
                <div className="sum-line">
                  <span>× {size} workers</span>
                  <span />
                </div>
                <div className="sum-total">
                  <span>Total</span>
                  <span>{kes(total)}</span>
                </div>
                {total > MPESA_MAX && <Notice tone="warn">Over the {kes(MPESA_MAX)} M-Pesa limit for one payment. Book fewer workers or days.</Notice>}
              </>
            ) : (
              <p className="small muted">Choose the work to see the price.</p>
            )}
            {error && <Notice tone="error">{error}</Notice>}
            <Button variant="primary" size="lg" block loading={busy} disabled={!svc} onClick={() => void submit()}>
              Book and pay {total ? kes(total) : ""}
            </Button>
            <p className="tiny muted">
              <Info size={12} /> Paid upfront and held in escrow; each worker is paid when you approve their work. Cancel free until a worker accepts.{" "}
              <Link to="/legal/policies" className="link" target="_blank">
                Rates, fees and cancellations
              </Link>
            </p>
          </div>
        </aside>
      </div>

      {crew && (
        <PaymentSheet
          open
          onClose={() => nav(`/employer/crews/${crew.id}`)}
          title={`Pay for ${crew.ref}`}
          amount={crew.due}
          summary={
            <p className="small muted">
              {crew.size} × {crew.service}
              {crew.site ? ` at ${crew.site}` : ""}. Held in escrow until you approve the work.
            </p>
          }
          start={(phone) => emp.post<Started>(`/crews/${crew.id}/pay`, { phone })}
          onPaid={() => void counts.reload()}
          doneLabel="See the crew"
        />
      )}
    </div>
  );
}
