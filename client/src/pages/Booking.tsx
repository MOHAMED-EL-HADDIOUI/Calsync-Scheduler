import { trpc } from "@/lib/trpc";
import { CalendarDays, CheckCircle2, ChevronLeft, Clock3, Loader2, Mail, MessageSquare, Moon, Phone, ShieldCheck, Sun, UserRound } from "lucide-react";
import { useTheme } from "@/contexts/ThemeContext";
import { useEffect, useMemo, useState } from "react";
import { Link, useRoute } from "wouter";

function localDateValue(date: Date) {
  const year = date.getFullYear();
  const month = `${date.getMonth() + 1}`.padStart(2, "0");
  const day = `${date.getDate()}`.padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function toDayStart(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day).getTime();
}

function displayTime(timestamp: number) {
  return new Date(timestamp).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

type ConfirmationStatus = "pending_configuration" | "sent" | "failed" | "not_requested";
type ConfirmationChannels = { email: ConfirmationStatus; sms: ConfirmationStatus };

// E.164: a leading "+", a non-zero country-code digit, then 6-14 further digits.
const E164_PHONE = /^\+[1-9]\d{6,14}$/;

function validatePhone(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null; // The mobile number is optional; an empty value is valid.
  return E164_PHONE.test(trimmed)
    ? null
    : "Please enter your phone number in international format, e.g. +14155551234.";
}

export default function Booking() {
  const [, params] = useRoute("/book/:slug");
  const { theme, toggleTheme, switchable } = useTheme();
  const slug = params?.slug ?? "";
  const [selectedTypeId, setSelectedTypeId] = useState<number | null>(null);
  const [selectedDate, setSelectedDate] = useState(() => localDateValue(new Date()));
  const [selectedSlot, setSelectedSlot] = useState<number | null>(null);
  const [clientName, setClientName] = useState("");
  const [clientEmail, setClientEmail] = useState("");
  const [clientPhone, setClientPhone] = useState("");
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [smsConsent, setSmsConsent] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [confirmationChannels, setConfirmationChannels] = useState<ConfirmationChannels | null>(null);

  const pageQuery = trpc.publicBooking.page.useQuery({ slug }, { enabled: Boolean(slug), staleTime: 60_000 });
  const page = pageQuery.data?.page;
  const selectedType = page?.types.find((type) => type.id === selectedTypeId) ?? null;
  const dayStart = useMemo(() => toDayStart(selectedDate), [selectedDate]);
  const slotsQuery = trpc.publicBooking.slots.useQuery(
    { slug, appointmentTypeId: selectedTypeId ?? 0, dayStart },
    { enabled: Boolean(slug && selectedTypeId), staleTime: 15_000 }
  );
  const createBooking = trpc.publicBooking.create.useMutation({
    onSuccess: (result) => {
      setConfirmationChannels(result.confirmations);
      setConfirmed(true);
    },
  });

  useEffect(() => {
    if (!selectedTypeId && page?.types.length) setSelectedTypeId(page.types[0].id);
  }, [page?.types, selectedTypeId]);

  useEffect(() => {
    setSelectedSlot(null);
  }, [selectedTypeId, selectedDate]);

  const title = page?.title || `${page?.ownerName || "CalSync"} booking`;
  const dateLabel = new Date(dayStart).toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" });

  function submitBooking(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedTypeId || !selectedSlot) return;
    const phoneValidationError = validatePhone(clientPhone);
    if (phoneValidationError) {
      setPhoneError(phoneValidationError);
      return;
    }
    createBooking.mutate({ slug, appointmentTypeId: selectedTypeId, startAt: selectedSlot, clientName: clientName.trim(), clientEmail: clientEmail.trim(), clientPhone: clientPhone.trim() || null, smsConsent });
  }

  if (pageQuery.isLoading) {
    return <main className="booking-public"><div className="booking-public-card booking-loading"><Loader2 className="spin" size={20} /> Loading booking page…</div></main>;
  }

  if (!page) {
    return <main className="booking-public"><div className="booking-public-card booking-missing"><CalendarDays size={27} /><h1>Booking page unavailable</h1><p>This booking link is no longer active or may have been moved.</p><Link href="/">Return to CalSync</Link></div></main>;
  }

  if (confirmed && selectedType && selectedSlot) {
    const smsPending = confirmationChannels?.sms === "pending_configuration";
    const emailSent = confirmationChannels?.email === "sent";
    const emailFailed = confirmationChannels?.email === "failed";
    const smsSent = confirmationChannels?.sms === "sent";
    const smsFailed = confirmationChannels?.sms === "failed";
    return <main className="booking-public"><section className="booking-public-card booking-confirmed" aria-live="polite"><div className="booking-public-mark"><CheckCircle2 size={28} /></div><div className="booking-eyebrow">Booking confirmed</div><h1>It’s on the calendar.</h1><p>{clientName}, your <strong>{selectedType.name}</strong> with {page.ownerName || "the CalSync team"} is confirmed for {new Date(selectedSlot).toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" })} at {displayTime(selectedSlot)}.</p><div className="booking-confirmation-detail"><CalendarDays size={16} /><span>{selectedType.durationMinutes} minutes · local time</span></div><div className="booking-delivery-status"><Mail size={16} /><div><strong>{emailSent ? "Email confirmation sent" : emailFailed ? "Email confirmation unavailable" : "Email confirmation reserved"}</strong><span>{emailSent ? "A confirmation was sent to your email address." : emailFailed ? "Your booking is confirmed; the business can follow up if needed." : "Your appointment is confirmed. Email delivery will activate once this business completes notification setup."}</span></div></div>{(smsPending || smsSent || smsFailed) && <div className="booking-delivery-status"><MessageSquare size={16} /><div><strong>{smsSent ? "SMS confirmation sent" : smsFailed ? "SMS confirmation unavailable" : "SMS confirmation reserved"}</strong><span>{smsSent ? "A confirmation was sent to your opted-in mobile number." : smsFailed ? "Your booking is confirmed; the business can follow up if needed." : "Your opted-in mobile number is saved for the same confirmation once messaging is enabled."}</span></div></div>}<p className="booking-fine-print">Your booking is secure. You can close this page safely.</p></section></main>;
  }

  return <main className="booking-public">
    <section className="booking-public-card">
      <header className="booking-public-header"><Link href="/" className="booking-back"><ChevronLeft size={15} /> CalSync</Link><div className="booking-header-actions">{switchable && <button className="booking-theme-toggle" type="button" aria-label={`Switch to ${theme === "light" ? "dark" : "light"} mode`} onClick={toggleTheme}>{theme === "light" ? <Moon size={15} /> : <Sun size={15} />}</button>}<div className="booking-public-mark"><CalendarDays size={19} /></div></div></header>
      <div className="booking-eyebrow">{page.ownerName || "CalSync"}</div><h1>{title}</h1><p className="booking-intro">Choose a service and a time that works for you. No account is required.</p>

      <div className="booking-step"><div className="booking-step-label"><span>1</span><div><strong>Choose a service</strong><small>Meeting length and buffer are shown before you book.</small></div></div><div className="booking-type-list">{page.types.length ? page.types.map((type) => <button key={type.id} className={`booking-type ${selectedTypeId === type.id ? "selected" : ""}`} onClick={() => setSelectedTypeId(type.id)}><span className={`booking-type-dot ${type.color}`} /><span><strong>{type.name}</strong><small>{type.durationMinutes} minutes{type.bufferMinutes ? ` · ${type.bufferMinutes} minute buffer` : ""}</small></span><span className="booking-select-indicator">{selectedTypeId === type.id && <CheckCircle2 size={16} />}</span></button>) : <p className="booking-no-types">There are no bookable services available right now.</p>}</div></div>

      <div className="booking-step"><div className="booking-step-label"><span>2</span><div><strong>Pick a time</strong><small>All availability is displayed in your local timezone.</small></div></div><div className="booking-date-row"><label><CalendarDays size={15} /><span className="sr-only">Date</span><input type="date" min={localDateValue(new Date())} value={selectedDate} onChange={(event) => setSelectedDate(event.target.value)} /></label><strong>{dateLabel}</strong></div>{slotsQuery.isLoading ? <div className="booking-slots-loading"><Loader2 className="spin" size={15} /> Finding open times…</div> : <div className="booking-slot-grid">{(slotsQuery.data?.slots ?? []).map((slot) => <button key={slot} className={selectedSlot === slot ? "selected" : ""} onClick={() => setSelectedSlot(slot)}>{displayTime(slot)}</button>)}{selectedType && !(slotsQuery.data?.slots ?? []).length && <p className="booking-no-slots">No open times remain on this day. Try another date.</p>}</div>}</div>

      <form className="booking-step booking-details" onSubmit={submitBooking} aria-busy={createBooking.isPending}><div className="booking-step-label"><span>3</span><div><strong>Your details</strong><small>Used only to confirm and prepare your appointment.</small></div></div><label><span><UserRound size={14} /> Name</span><input required minLength={2} maxLength={160} value={clientName} onChange={(event) => setClientName(event.target.value)} placeholder="Your name" /></label><label><span><Mail size={14} /> Email</span><input required type="email" maxLength={320} value={clientEmail} onChange={(event) => setClientEmail(event.target.value)} placeholder="you@example.com" /></label><label><span><Phone size={14} /> Mobile number <em>optional</em></span><input type="tel" inputMode="tel" maxLength={32} value={clientPhone} onChange={(event) => { const next = event.target.value; setClientPhone(next); setPhoneError((current) => (current ? validatePhone(next) : null)); }} onBlur={() => setPhoneError(validatePhone(clientPhone))} placeholder="+14155551234" aria-invalid={Boolean(phoneError)} aria-describedby={phoneError ? "phone-error" : undefined} /></label>{phoneError && <p className="booking-form-error" id="phone-error" role="alert">{phoneError}</p>}<label className="booking-consent"><input type="checkbox" checked={smsConsent} onChange={(event) => setSmsConsent(event.target.checked)} /><span>Send me an SMS confirmation at this number. Message and data rates may apply.</span></label>{createBooking.error && <p className="booking-form-error">{createBooking.error.message}</p>}<button className="booking-submit" type="submit" disabled={!selectedType || !selectedSlot || createBooking.isPending}>{createBooking.isPending ? <><Loader2 className="spin" size={16} /> <span>Securing your appointment…</span></> : `Confirm ${selectedType?.name || "booking"}`}</button>{createBooking.isPending && <div className="booking-progress" role="status"><span className="booking-progress-orbit" /><span>Checking the time and finalizing your booking.</span></div>}</form>

      <footer className="booking-public-footer"><ShieldCheck size={14} /> Your booking details stay within this business’s CalSync workspace.</footer>
    </section>
  </main>;
}
