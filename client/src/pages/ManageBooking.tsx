import { trpc } from "@/lib/trpc";
import { CalendarDays, CheckCircle2, ChevronLeft, Clock3, Loader2, Moon, Sun, XCircle } from "lucide-react";
import { useTheme } from "@/contexts/ThemeContext";
import { useMemo, useState } from "react";
import { Link, useRoute } from "wouter";

function localDateValue(timestamp: number) {
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${`${date.getMonth() + 1}`.padStart(2, "0")}-${`${date.getDate()}`.padStart(2, "0")}`;
}

function toDayStart(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day).getTime();
}

function displayTime(timestamp: number) {
  return new Date(timestamp).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export default function ManageBooking() {
  const [, params] = useRoute("/manage/:token");
  const { theme, toggleTheme, switchable } = useTheme();
  const token = params?.token ?? "";
  const [mode, setMode] = useState<"overview" | "reschedule" | "cancel">("overview");
  const [selectedDate, setSelectedDate] = useState("");
  const [selectedSlot, setSelectedSlot] = useState<number | null>(null);
  const [notice, setNotice] = useState("");
  const utils = trpc.useUtils();
  const bookingQuery = trpc.publicBooking.manage.useQuery({ token }, { enabled: Boolean(token), staleTime: 20_000, retry: false });
  const booking = bookingQuery.data?.booking;
  const initialDate = booking ? localDateValue(booking.appointment.startAt) : localDateValue(Date.now());
  const activeDate = selectedDate || initialDate;
  const dayStart = useMemo(() => toDayStart(activeDate), [activeDate]);
  const slotsQuery = trpc.publicBooking.slots.useQuery(
    { slug: booking?.bookingSlug ?? "", appointmentTypeId: booking?.appointment.appointmentTypeId ?? 0, dayStart },
    { enabled: mode === "reschedule" && Boolean(booking?.bookingSlug && booking.appointment.appointmentTypeId), staleTime: 10_000 },
  );
  const reschedule = trpc.publicBooking.reschedule.useMutation({
    onSuccess: async (result) => {
      setNotice(`Your booking has been moved to ${new Date(result.startAt).toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" })} at ${displayTime(result.startAt)}.`);
      setMode("overview");
      setSelectedSlot(null);
      await utils.publicBooking.manage.invalidate({ token });
    },
  });
  const cancel = trpc.publicBooking.cancel.useMutation({
    onSuccess: async () => {
      setNotice("Your booking has been cancelled. The business has been notified.");
      setMode("overview");
      await utils.publicBooking.manage.invalidate({ token });
    },
  });

  if (bookingQuery.isLoading) return <main className="booking-public"><div className="booking-public-card booking-loading"><Loader2 className="spin" size={20} /> Loading your booking…</div></main>;
  if (!booking) return <main className="booking-public"><div className="booking-public-card booking-missing"><CalendarDays size={27} /><h1>Booking unavailable</h1><p>This management link is invalid or has expired.</p><Link href="/">Return to CalSync</Link></div></main>;

  const appointment = booking.appointment;
  const isCancelled = appointment.status === "cancelled";
  return <main className="booking-public"><section className="booking-public-card booking-manage">
    <header className="booking-public-header"><Link href={`/book/${booking.bookingSlug}`} className="booking-back"><ChevronLeft size={15} /> Booking page</Link><div className="booking-header-actions">{switchable && <button className="booking-theme-toggle" type="button" aria-label={`Switch to ${theme === "light" ? "dark" : "light"} mode`} onClick={toggleTheme}>{theme === "light" ? <Moon size={15} /> : <Sun size={15} />}</button>}<div className="booking-public-mark"><CalendarDays size={19} /></div></div></header>
    <div className="booking-eyebrow">{booking.ownerName || "CalSync"}</div><h1>Manage your booking</h1><p className="booking-intro">Use this private link to reschedule or cancel your appointment. No account is required.</p>
    {notice && <div className="booking-management-notice" role="status"><CheckCircle2 size={16} /><span>{notice}</span></div>}
    <div className="booking-management-summary"><CalendarDays size={18} /><div><strong>{appointment.appointmentTypeName || appointment.title}</strong><span>{new Date(appointment.startAt).toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" })} · {displayTime(appointment.startAt)}–{displayTime(appointment.endAt)}</span></div></div>
    {isCancelled ? <div className="booking-management-notice"><XCircle size={16} /><span>This appointment has been cancelled.</span></div> : mode === "reschedule" ? <section className="booking-management-panel"><h2>Choose a new time</h2><label className="booking-date-row"><CalendarDays size={15} /><span className="sr-only">New date</span><input type="date" min={localDateValue(Date.now())} value={activeDate} onChange={(event) => { setSelectedDate(event.target.value); setSelectedSlot(null); }} /></label>{slotsQuery.isLoading ? <div className="booking-slots-loading"><Loader2 className="spin" size={15} /> Finding available times…</div> : <div className="booking-slot-grid">{(slotsQuery.data?.slots ?? []).map((slot) => <button key={slot} className={selectedSlot === slot ? "selected" : ""} onClick={() => setSelectedSlot(slot)}>{displayTime(slot)}</button>)}{!(slotsQuery.data?.slots ?? []).length && <p className="booking-no-slots">No times are available on this date. Please choose another day.</p>}</div>}<div className="booking-management-actions"><button className="secondary-button" onClick={() => setMode("overview")}>Back</button><button className="booking-submit" disabled={!selectedSlot || reschedule.isPending} onClick={() => selectedSlot && reschedule.mutate({ token, startAt: selectedSlot })}>{reschedule.isPending ? <><Loader2 className="spin" size={15} /> Moving booking…</> : "Confirm new time"}</button></div>{reschedule.error && <p className="booking-form-error">{reschedule.error.message}</p>}</section> : mode === "cancel" ? <section className="booking-management-panel"><h2>Cancel this appointment?</h2><p>This frees the time for another client. This action cannot be undone with this link.</p><div className="booking-management-actions"><button className="secondary-button" onClick={() => setMode("overview")}>Keep appointment</button><button className="booking-cancel-button" disabled={cancel.isPending} onClick={() => cancel.mutate({ token })}>{cancel.isPending ? <><Loader2 className="spin" size={15} /> Cancelling…</> : "Cancel appointment"}</button></div>{cancel.error && <p className="booking-form-error">{cancel.error.message}</p>}</section> : <div className="booking-management-actions"><button className="booking-submit" onClick={() => setMode("reschedule")} disabled={!booking.canReschedule}><Clock3 size={16} /> Reschedule</button><button className="booking-cancel-button" onClick={() => setMode("cancel")} disabled={!booking.canCancel}>Cancel booking</button></div>}
    <footer className="booking-public-footer">This link is private and expires automatically for your security.</footer>
  </section></main>;
}
