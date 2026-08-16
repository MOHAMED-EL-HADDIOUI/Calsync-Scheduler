/* CalSync Quiet Operations desktop workspace: database-backed weekly scheduling with protected mutations, responsive fallback, forest-blue structure, cream surfaces, and coral attention accents. */
import { useAuth } from "@/_core/hooks/useAuth";
import { useTheme } from "@/contexts/ThemeContext";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { trpc } from "@/lib/trpc";
import {
  Bell,
  CalendarDays,
  Check,
  Clipboard,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Cloud,
  Clock3,
  ExternalLink,
  Filter,
  GripVertical,
  LayoutDashboard,
  Link2,
  ListChecks,
  MoreHorizontal,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RefreshCw,
  Repeat2,
  Search,
  Settings2,
  ShieldCheck,
  Sparkles,
  Sun,
  ToggleLeft,
  ToggleRight,
  Users,
  WandSparkles,
  WifiOff,
  X,
} from "lucide-react";
import { CSSProperties, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useLocation } from "wouter";

type CalendarAppointment = {
  id: number;
  title: string;
  startAt: number;
  endAt: number;
  accent: "forest" | "coral" | "sand";
  clientName?: string | null;
  appointmentTypeName?: string | null;
  recurrenceSeriesId?: number | null;
  isRecurrenceException?: boolean;
};

type CalendarProvider = "google" | "outlook" | "icloud";
type CalendarConnection = {
  id: number;
  provider: CalendarProvider;
  status: "setup_required" | "connected" | "attention_required" | "disconnected";
  syncEnabled: boolean;
  accountEmail?: string | null;
  lastSyncedAt?: Date | null;
  webhookExpiresAt?: Date | null;
  lastError?: string | null;
};

type AiSchedulingProposal = {
  summary: string;
  appointmentType: { name: string; durationMinutes: number; bufferMinutes: number; color: "forest" | "coral" | "sand" } | null;
  availability: { timezone: string; windows: Array<{ weekday: number; startMinute: number; endMinute: number }> } | null;
  assumptions: string[];
  needsClarification: boolean;
  clarifyingQuestion: string | null;
};

type CalendarEventProposal = {
  summary: string;
  title: string | null;
  startAt: number | null;
  endAt: number | null;
  accent: "forest" | "coral" | "sand" | null;
  attendees: Array<{ name: string; email: string | null }>;
  assumptions: string[];
  needsClarification: boolean;
  clarifyingQuestion: string | null;
};

const providerDetails: Record<CalendarProvider, { name: string; auth: string; accent: string }> = {
  google: { name: "Google Calendar", auth: "OAuth 2.0 + push notifications", accent: "google" },
  outlook: { name: "Outlook", auth: "Microsoft OAuth + Graph delta sync", accent: "outlook" },
  icloud: { name: "iCloud", auth: "CalDAV + app-specific password", accent: "icloud" },
};

const times = ["8:00", "9:00", "10:00", "11:00", "12:00", "1:00", "2:00", "3:00", "4:00", "5:00", "6:00", "7:00"];
const dayMs = 86_400_000;
const sidebarWidthKey = "calsync:workspace-sidebar-width:v1";
const sidebarCollapsedKey = "calsync:workspace-sidebar-collapsed:v1";

const navItems = [
  { label: "Overview", icon: LayoutDashboard },
  { label: "Calendar", icon: CalendarDays },
  { label: "Appointment types", icon: ListChecks },
  { label: "Clients", icon: Users },
  { label: "Automations", icon: WandSparkles },
];

function getLocalMonday(weekOffset: number) {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  const day = date.getDay();
  date.setDate(date.getDate() - ((day + 6) % 7) + weekOffset * 7);
  return date;
}

function formatTime(timestamp: number) {
  return new Date(timestamp).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(" ", "");
}

function toDateTimeLocalValue(timestamp: number) {
  const date = new Date(timestamp);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function fallbackAppointments(weekStart: Date): CalendarAppointment[] {
  const at = (day: number, hour: number, durationMinutes: number) => {
    const start = new Date(weekStart);
    start.setDate(start.getDate() + day);
    start.setHours(hour, 0, 0, 0);
    return { startAt: start.getTime(), endAt: start.getTime() + durationMinutes * 60_000 };
  };
  return [
    { id: -1, title: "New client consult", accent: "forest", ...at(0, 9, 45) },
    { id: -2, title: "Strategy workshop", accent: "coral", ...at(1, 10, 90) },
    { id: -3, title: "Team stand-up", accent: "sand", ...at(2, 8, 30) },
    { id: -4, title: "Maya Patel", accent: "forest", ...at(2, 12, 45) },
    { id: -5, title: "Quarterly review", accent: "forest", ...at(3, 9, 60) },
    { id: -6, title: "Design handoff", accent: "coral", ...at(4, 11, 45) },
  ];
}

export default function Home() {
  const { user, loading: authLoading, isAuthenticated, isPreviewMode } = useAuth();
  const { theme, toggleTheme, switchable } = useTheme();
  const [, setLocation] = useLocation();
  const [activeNav, setActiveNav] = useState("Overview");
  const [dragged, setDragged] = useState<{ id: number; duration: number } | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState("");
  const [weekOffset, setWeekOffset] = useState(0);
  const [showTypes, setShowTypes] = useState(false);
  const [showIntegrations, setShowIntegrations] = useState(false);
  const [aiInstruction, setAiInstruction] = useState("");
  const [aiProposal, setAiProposal] = useState<AiSchedulingProposal | null>(null);
  const [eventInstruction, setEventInstruction] = useState("");
  const [eventProposal, setEventProposal] = useState<CalendarEventProposal | null>(null);
  const [showNotifications, setShowNotifications] = useState(false);
  const [showCreateDialog, setShowCreateDialog] = useState(false);
  const [selectedRecurring, setSelectedRecurring] = useState<CalendarAppointment | null>(null);
  const [pendingCancelScope, setPendingCancelScope] = useState<"instance" | "series" | null>(null);
  const [recurrenceTitle, setRecurrenceTitle] = useState("Weekly check-in");
  const [recurrenceFrequency, setRecurrenceFrequency] = useState<"daily" | "weekly" | "monthly">("weekly");
  const [recurrenceInterval, setRecurrenceInterval] = useState("1");
  const [occurrenceCount, setOccurrenceCount] = useState("8");
  const [instanceStartAt, setInstanceStartAt] = useState("");
  const [instanceEndAt, setInstanceEndAt] = useState("");
  const [isOnline, setIsOnline] = useState(() => typeof navigator === "undefined" || navigator.onLine);
  const [sidebarWidth, setSidebarWidth] = useState(() => Number(window.localStorage.getItem(sidebarWidthKey)) || 248);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => window.localStorage.getItem(sidebarCollapsedKey) === "true");
  const [isSidebarResizing, setIsSidebarResizing] = useState(false);
  const [cachedAppointments, setCachedAppointments] = useState<CalendarAppointment[]>(() => {
    try {
      const cached = window.localStorage.getItem("calsync:last-schedule:v1");
      return cached ? JSON.parse(cached) as CalendarAppointment[] : [];
    } catch {
      return [];
    }
  });
  const seededUser = useRef<number | null>(null);
  const notificationTriggerRef = useRef<HTMLButtonElement | null>(null);
  const notificationPanelRef = useRef<HTMLElement | null>(null);
  const utils = trpc.useUtils();

  const weekStart = useMemo(() => getLocalMonday(weekOffset), [weekOffset]);
  const weekEnd = useMemo(() => new Date(weekStart.getTime() + 7 * dayMs), [weekStart]);
  const scheduleInput = useMemo(() => ({ startAt: weekStart.getTime(), endAt: weekEnd.getTime() }), [weekStart, weekEnd]);
  const scheduleQuery = trpc.schedule.list.useQuery(scheduleInput, { staleTime: 20_000 });
  const connectionQuery = trpc.calendarConnections.list.useQuery(undefined, { staleTime: 20_000, enabled: isAuthenticated });
  const bookingPageQuery = trpc.bookingPage.mine.useQuery(undefined, { staleTime: 60_000, enabled: isAuthenticated });
  const notificationQuery = trpc.notifications.list.useQuery(undefined, { staleTime: 30_000, enabled: isAuthenticated && isOnline });
  const ensureWorkspace = trpc.schedule.ensureWorkspace.useMutation({
    onSuccess: async () => {
      await Promise.all([utils.schedule.list.invalidate(), utils.calendarConnections.list.invalidate()]);
      setToastMessage("Your persistent calendar is ready");
    },
  });
  const createAppointment = trpc.schedule.create.useMutation({
    onSuccess: async () => {
      await utils.schedule.list.invalidate();
      announce("New booking slot saved to your calendar");
    },
  });
  const rescheduleAppointment = trpc.schedule.reschedule.useMutation({
    onSuccess: async () => {
      await utils.schedule.list.invalidate();
      announce("Appointment moved — availability is still aligned");
    },
  });
  const createRecurring = trpc.schedule.createRecurring.useMutation({
    onSuccess: async (result) => {
      await Promise.all([utils.schedule.list.invalidate(), utils.notifications.list.invalidate()]);
      setShowCreateDialog(false);
      announce(`Created ${result.instancesCreated} recurring appointment instances`);
    },
    onError: (error) => announce(error.message || "CalSync could not create the series."),
  });
  const cancelRecurring = trpc.schedule.cancelRecurring.useMutation({
    onSuccess: async (result) => {
      await Promise.all([utils.schedule.list.invalidate(), utils.notifications.list.invalidate()]);
      setSelectedRecurring(null);
      announce(result.scope === "series" ? "Future series instances cancelled" : "This appointment instance was cancelled");
    },
    onError: (error) => announce(error.message || "CalSync could not cancel that appointment."),
  });
  const updateRecurring = trpc.schedule.updateRecurring.useMutation({
    onSuccess: async () => {
      await Promise.all([utils.schedule.list.invalidate(), utils.notifications.list.invalidate()]);
      setSelectedRecurring(null);
      announce("Recurring series updated for future appointments");
    },
    onError: (error) => announce(error.message || "CalSync could not update that series."),
  });
  const editRecurringInstance = trpc.schedule.editRecurringInstance.useMutation({
    onSuccess: async () => {
      await Promise.all([utils.schedule.list.invalidate(), utils.notifications.list.invalidate()]);
      setSelectedRecurring(null);
      announce("This occurrence was updated without changing the rest of the series");
    },
    onError: (error) => announce(error.message || "CalSync could not update this occurrence."),
  });
  const markNotificationsRead = trpc.notifications.markRead.useMutation({
    onSuccess: async () => {
      await utils.notifications.list.invalidate();
      announce("Notifications marked as read");
    },
  });
  const setSyncEnabled = trpc.calendarConnections.setSyncEnabled.useMutation({
    onSuccess: async (result) => {
      await utils.calendarConnections.list.invalidate();
      announce(result.message);
    },
  });
  const refreshConnection = trpc.calendarConnections.refresh.useMutation({
    onSuccess: async (result) => {
      await utils.calendarConnections.list.invalidate();
      announce(result.message);
    },
  });
  const disconnectConnection = trpc.calendarConnections.disconnect.useMutation({
    onSuccess: async () => {
      await utils.calendarConnections.list.invalidate();
      announce("Calendar connection removed from this workspace");
    },
  });
  const draftAiSchedule = trpc.aiScheduling.propose.useMutation({
    onSuccess: ({ proposal }) => {
      setAiProposal(proposal as AiSchedulingProposal);
      announce(proposal.needsClarification ? "A quick clarification will make this schedule precise" : "AI draft ready for your review");
    },
    onError: (error) => announce(error.message || "CalSync could not draft that schedule. Please try again."),
  });
  const applyAiSchedule = trpc.aiScheduling.applyProposal.useMutation({
    onSuccess: async (result) => {
      await utils.schedule.list.invalidate();
      setAiProposal(null);
      setAiInstruction("");
      const updates = [result.appointmentTypeCreated ? "appointment type" : "", result.availabilityWindowsUpdated ? `${result.availabilityWindowsUpdated} availability window${result.availabilityWindowsUpdated === 1 ? "" : "s"}` : ""].filter(Boolean).join(" and ");
      announce(`Saved ${updates} to your workspace`);
    },
    onError: (error) => announce(error.message || "Review the draft before saving changes."),
  });
  const draftCalendarEvent = trpc.aiScheduling.eventPropose.useMutation({
    onSuccess: ({ proposal }) => {
      setEventProposal(proposal as CalendarEventProposal);
      announce(proposal.needsClarification ? "CalSync needs one detail before it can draft the event" : "Calendar event draft ready for review");
    },
    onError: (error) => announce(error.message || "CalSync could not draft that event. Please include a date, start time, and duration."),
  });
  const applyCalendarEvent = trpc.aiScheduling.applyEventProposal.useMutation({
    onSuccess: async () => {
      await Promise.all([utils.schedule.list.invalidate(), utils.notifications.list.invalidate()]);
      setEventProposal(null);
      setEventInstruction("");
      announce("Reviewed calendar event saved to your schedule");
    },
    onError: (error) => announce(error.message || "Review a complete event draft before saving."),
  });

  useEffect(() => {
    if (isAuthenticated && isOnline && user && seededUser.current !== user.id) {
      seededUser.current = user.id;
      ensureWorkspace.mutate();
    }
  }, [ensureWorkspace, isAuthenticated, isOnline, user]);

  useEffect(() => {
    const setOnline = () => setIsOnline(true);
    const setOffline = () => setIsOnline(false);
    window.addEventListener("online", setOnline);
    window.addEventListener("offline", setOffline);
    return () => {
      window.removeEventListener("online", setOnline);
      window.removeEventListener("offline", setOffline);
    };
  }, []);

  useEffect(() => {
    window.localStorage.setItem(sidebarWidthKey, String(sidebarWidth));
  }, [sidebarWidth]);

  useEffect(() => {
    window.localStorage.setItem(sidebarCollapsedKey, String(sidebarCollapsed));
  }, [sidebarCollapsed]);

  useEffect(() => {
    if (!isSidebarResizing || sidebarCollapsed) return;
    const handleMove = (event: MouseEvent) => setSidebarWidth(Math.min(420, Math.max(208, event.clientX)));
    const handleUp = () => setIsSidebarResizing(false);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);
    return () => {
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
    };
  }, [isSidebarResizing, sidebarCollapsed]);

  useEffect(() => {
    const liveAppointments = scheduleQuery.data?.appointments;
    if (!liveAppointments?.length) return;
    const snapshot = liveAppointments.map((appointment) => ({
      id: appointment.id,
      title: appointment.title,
      startAt: appointment.startAt,
      endAt: appointment.endAt,
      accent: appointment.accent,
      clientName: appointment.clientName,
      appointmentTypeName: appointment.appointmentTypeName,
      recurrenceSeriesId: appointment.recurrenceSeriesId,
      isRecurrenceException: appointment.isRecurrenceException,
    }));
    setCachedAppointments(snapshot);
    try {
      window.localStorage.setItem("calsync:last-schedule:v1", JSON.stringify(snapshot));
    } catch {
      // Caching is a progressive enhancement and must not block schedule access.
    }
  }, [scheduleQuery.data?.appointments]);

  const appointments = useMemo<CalendarAppointment[]>(() => {
    const data = !isOnline && cachedAppointments.length > 0 ? cachedAppointments : scheduleQuery.data?.appointments ?? [];
    if (data.length === 0) return fallbackAppointments(weekStart);
    return data.map((appointment) => ({
      id: appointment.id,
      title: appointment.title,
      startAt: appointment.startAt,
      endAt: appointment.endAt,
      accent: appointment.accent,
      clientName: appointment.clientName,
      appointmentTypeName: appointment.appointmentTypeName,
      recurrenceSeriesId: appointment.recurrenceSeriesId,
      isRecurrenceException: appointment.isRecurrenceException,
    }));
  }, [cachedAppointments, isOnline, scheduleQuery.data?.appointments, weekStart]);

  const weekDays = useMemo(() => Array.from({ length: 5 }, (_, index) => {
    const date = new Date(weekStart);
    date.setDate(weekStart.getDate() + index);
    const today = new Date();
    const isToday = date.toDateString() === today.toDateString();
    return { date, short: date.toLocaleDateString("en-US", { weekday: "short" }), label: date.toLocaleDateString("en-US", { day: "numeric" }), today: isToday };
  }), [weekStart]);

  const rangeLabel = `${weekStart.toLocaleDateString("en-US", { month: "short", day: "numeric" })} – ${new Date(weekEnd.getTime() - dayMs).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`;
  const scheduledMinutes = appointments.reduce((total, appointment) => total + Math.round((appointment.endAt - appointment.startAt) / 60_000), 0);
  const upcoming = appointments.slice().sort((a, b) => a.startAt - b.startAt).slice(0, 3);
  const connections = (connectionQuery.data?.connections ?? []) as CalendarConnection[];
  const providerConnections = (Object.keys(providerDetails) as CalendarProvider[]).map((provider) => ({
    ...providerDetails[provider],
    provider,
    connection: connections.find((item) => item.provider === provider),
  }));
  const connectedCount = connections.filter((item) => item.status === "connected").length;
  const notifications = notificationQuery.data?.notifications ?? [];
  const unreadNotifications = notifications.filter((notification) => !notification.readAt).length;
  const bookingSlug = bookingPageQuery.data?.page?.slug;
  const isShowingCachedSchedule = !isOnline && cachedAppointments.length > 0;

  function announce(message: string) {
    setToastMessage(message);
    toast(message);
    window.setTimeout(() => setToastMessage(""), 2600);
  }

  function handleNav(label: string) {
    setActiveNav(label);
  }

  function toggleNotifications() {
    setShowNotifications((value) => !value);
  }

  useEffect(() => {
    if (!showNotifications) return;
    // Move focus into the panel when it opens so keyboard users land inside.
    notificationPanelRef.current?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setShowNotifications(false);
        notificationTriggerRef.current?.focus();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [showNotifications]);

  function calendarTime(dayIndex: number, timeIndex: number) {
    const slot = new Date(weekStart);
    slot.setDate(slot.getDate() + dayIndex);
    slot.setHours(8 + timeIndex, 0, 0, 0);
    return slot.getTime();
  }

  function slotAppointment(dayIndex: number, timeIndex: number) {
    return appointments.find((appointment) => {
      const start = new Date(appointment.startAt);
      const startOfDay = new Date(start);
      startOfDay.setHours(0, 0, 0, 0);
      const relativeDay = Math.round((startOfDay.getTime() - weekStart.getTime()) / dayMs);
      return relativeDay === dayIndex && start.getMinutes() === 0 && start.getHours() === 8 + timeIndex;
    });
  }

  function createSlot(dayIndex: number, timeIndex: number) {
    if (!isAuthenticated) return announce("Sign in to save booking slots to your workspace");
    const startAt = calendarTime(dayIndex, timeIndex);
    createAppointment.mutate({ title: "Open booking slot", accent: "forest", startAt, endAt: startAt + 30 * 60_000 });
  }

  function defaultRecurrenceStart() {
    const start = new Date(weekStart);
    start.setDate(start.getDate() + 1);
    start.setHours(10, 0, 0, 0);
    return start.getTime();
  }

  function createRecurringSeries() {
    if (!isAuthenticated) return announce("Sign in to create a recurring series");
    const startAt = defaultRecurrenceStart();
    createRecurring.mutate({
      title: recurrenceTitle.trim() || "Recurring appointment",
      accent: "forest",
      startAt,
      endAt: startAt + 30 * 60_000,
      frequency: recurrenceFrequency,
      interval: Number(recurrenceInterval),
      occurrenceCount: Number(occurrenceCount),
    });
  }

  async function copyBookingLink() {
    if (!bookingSlug) return announce("Your public booking link is being prepared. Please try again in a moment.");
    const url = `${window.location.origin}/book/${bookingSlug}`;
    try {
      await navigator.clipboard.writeText(url);
      announce("Public booking link copied to your clipboard");
    } catch {
      announce(`Public booking link: ${url}`);
    }
  }

  function openBookingPage() {
    if (!bookingSlug) return announce("Your booking page is being prepared. Please try again in a moment.");
    window.open(`/book/${bookingSlug}`, "_blank", "noopener,noreferrer");
  }

  function handleDrop(dayIndex: number, timeIndex: number) {
    if (!dragged) return;
    setDropTarget(null);
    if (!isAuthenticated || dragged.id < 0) {
      setDragged(null);
      return announce("Sign in to persist an appointment move");
    }
    const startAt = calendarTime(dayIndex, timeIndex);
    rescheduleAppointment.mutate({ id: dragged.id, startAt, endAt: startAt + dragged.duration });
    setDragged(null);
  }

  function statusLabel(connection?: CalendarConnection) {
    if (!connection) return "Sign in to view";
    if (connection.status === "connected") return connection.syncEnabled ? "Syncing" : "Paused";
    if (connection.status === "attention_required") return "Needs attention";
    if (connection.status === "disconnected") return "Disconnected";
    return "Setup required";
  }

  function requestProviderConnection(provider: CalendarProvider) {
    if (!isAuthenticated) return announce("Sign in to securely connect a calendar to your workspace");
    const detail = providerDetails[provider];
    const message = provider === "icloud"
      ? "iCloud CalDAV is intentionally disabled. It activates only after an encryption key, server details, and an app-specific password are supplied."
      : `${detail.name} is intentionally disabled. Authorization begins only after its OAuth application credentials are supplied to CalSync.`;
    announce(message);
  }

  function draftWithAi() {
    if (!isAuthenticated) return announce("Sign in to turn a scheduling note into a reviewed workspace update");
    if (aiInstruction.trim().length < 6) return announce("Describe an appointment type or a specific availability change first");
    draftAiSchedule.mutate({ instruction: aiInstruction.trim() });
  }

  function draftEventWithAi() {
    if (!isAuthenticated) return announce("Sign in to draft a calendar event for review");
    if (eventInstruction.trim().length < 6) return announce("Describe the event, including a date, start time, and duration");
    draftCalendarEvent.mutate({
      instruction: eventInstruction.trim(),
      referenceTime: Date.now(),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    });
  }

  function formatAvailabilityWindow(window: { weekday: number; startMinute: number; endMinute: number }) {
    const day = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][window.weekday] || "Day";
    const format = (minute: number) => {
      const date = new Date(2026, 0, 5, 0, minute);
      return date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(" ", "");
    };
    return `${day} · ${format(window.startMinute)}–${format(window.endMinute)}`;
  }

  return (
    <div className="app-shell" data-sidebar-collapsed={sidebarCollapsed || undefined} style={{ "--calsync-sidebar-width": `${sidebarWidth}px` } as CSSProperties}>
      <aside className={`sidebar ${sidebarCollapsed ? "is-collapsed" : ""}`} aria-label="Workspace navigation">
        <div className="brand"><img src="/manus-storage/calsync-mark_be55b280.png" alt="CalSync mark" /><div className="brand-name">cal<span>sync</span></div><button type="button" className="sidebar-toggle" aria-label={sidebarCollapsed ? "Expand workspace navigation" : "Collapse workspace navigation"} onClick={() => setSidebarCollapsed((value) => !value)}>{sidebarCollapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}</button></div>
        <div className="nav-label eyebrow">Workspace</div>
        <nav className="nav-list" aria-label="Primary navigation">
          {navItems.map(({ label, icon: Icon }) => <button key={label} title={label} className={`nav-item ${activeNav === label ? "active" : ""}`} onClick={() => handleNav(label)}><Icon aria-hidden="true" /><span>{label}</span></button>)}
          <button title="Notifications" className="nav-item" onClick={() => setLocation("/settings/notifications")}><Settings2 aria-hidden="true" /><span>Notifications</span></button>
        </nav>
        <div className="side-spacer" />
        <div className="side-card"><div className="eyebrow">Plan health</div><p>{appointments.length} scheduled blocks are visible this week. Your desktop view keeps capacity in easy reach.</p><div className="progress-track" aria-label="Schedule capacity"><div className="progress-fill" style={{ width: `${Math.min(94, Math.max(18, appointments.length * 11))}%` }} /></div></div>
        <div className="user-box"><span className="avatar">{user?.name?.trim().slice(0, 2).toUpperCase() || "CS"}</span><div><div className="user-name">{user?.name || "Your workspace"}</div><div className="user-role">{isPreviewMode ? "Preview mode — sample data" : isAuthenticated ? "Signed-in workspace" : "Sign in to sync your calendar"}</div></div><MoreHorizontal size={16} color="#9fb9b1" style={{ marginLeft: "auto" }} /></div>
        <button className="sidebar-resize-handle" type="button" aria-label="Resize workspace sidebar" onMouseDown={() => setIsSidebarResizing(true)} />
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="breadcrumb"><strong>Workspace</strong> <span> / </span> Overview <span style={{ marginLeft: 9, color: "var(--forest)", fontSize: 12 }}>{authLoading ? "Loading access…" : isAuthenticated ? "● Live database" : isPreviewMode ? "● Preview mode" : "● Sample preview"}</span></div>
          <div className="top-actions"><button className="top-search" type="button"><Search size={14} /><span>Search workspace</span><kbd>⌘ K</kbd></button>{switchable && <button className="icon-button" aria-label={`Switch to ${theme === "light" ? "dark" : "light"} mode`} title={`Switch to ${theme === "light" ? "dark" : "light"} mode`} onClick={toggleTheme}>{theme === "light" ? <Moon size={16} /> : <Sun size={16} />}</button>}<button ref={notificationTriggerRef} type="button" className="icon-button notification-trigger" aria-label={unreadNotifications > 0 ? `Notifications, ${unreadNotifications} unread` : "Notifications"} aria-haspopup="dialog" aria-controls="notification-panel" aria-expanded={showNotifications} onClick={toggleNotifications}><Bell size={17} />{unreadNotifications > 0 && <span className="notification-count">{unreadNotifications > 9 ? "9+" : unreadNotifications}</span>}</button><button className="secondary-button" onClick={openBookingPage}><ExternalLink size={13} /> Preview page</button><button className="primary-button" onClick={() => setShowCreateDialog(true)}><Repeat2 size={14} /> Recurring</button></div>
        </header>

        {showNotifications && <section ref={notificationPanelRef} id="notification-panel" className="notification-panel" role="dialog" aria-label="In-app notifications" tabIndex={-1}><div className="notification-panel-head"><div><div className="eyebrow" style={{ color: "var(--forest)" }}>In-app reminders</div><strong>{unreadNotifications ? `${unreadNotifications} unread` : "All caught up"}</strong></div>{notifications.length > 0 && <button className="view-link" onClick={() => markNotificationsRead.mutate({})} disabled={markNotificationsRead.isPending}>Mark all read</button>}</div><div className="notification-list">{notifications.length ? notifications.slice(0, 5).map((notification) => <button key={notification.id} className={`notification-item ${notification.readAt ? "is-read" : ""}`} onClick={() => !notification.readAt && markNotificationsRead.mutate({ ids: [notification.id] })}><span className="notification-dot" /><span><strong>{notification.title}</strong><small>{notification.body}</small></span></button>) : <div className="notification-empty"><Bell size={16} /><span>{isAuthenticated ? "No reminders yet. CalSync will surface appointments due in the next 24 hours." : "Sign in to view your appointment reminders."}</span></div>}</div></section>}

        <section className="page-heading"><div><div className="eyebrow" style={{ color: "var(--forest)" }}>{new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" })}</div><h1>Good morning, {user?.name?.split(" ")[0] || "there"}.</h1><p>{isAuthenticated ? "Your calendar is connected to a persistent workspace." : "Browse the desktop workspace, then sign in to save live changes."}</p></div><div className="heading-note">Your week,<br />in view.</div></section>

        {isShowingCachedSchedule && <div className="offline-banner" role="status"><WifiOff size={15} /><span>Offline — showing your last loaded schedule. New bookings and changes will be available once you reconnect.</span></div>}

        <section className="stat-grid" aria-label="Schedule summary">
          <div className="stat-card"><div className="stat-top"><span>Booked this week</span><CalendarDays size={15} /></div><div className="stat-value">{appointments.length} <span className="stat-change">{isPreviewMode ? "preview" : "live"}</span></div><div className="stat-foot">stored schedule blocks</div></div>
          <div className="stat-card"><div className="stat-top"><span>Hours scheduled</span><Clock3 size={15} /></div><div className="stat-value">{(scheduledMinutes / 60).toFixed(1)} <span className="stat-change">this week</span></div><div className="stat-foot">of 45 available hours</div></div>
          <div className="stat-card"><div className="stat-top"><span>Open slots</span><Filter size={15} /></div><div className="stat-value">{Math.max(0, 40 - appointments.length)} <span className="stat-change">capacity</span></div><div className="stat-foot">across the active workweek</div></div>
          <div className="stat-card"><div className="stat-top"><span>Calendar sync</span><ShieldCheck size={15} /></div><div className="stat-value">{isAuthenticated ? `${connectedCount}/3` : "—"} <span className="stat-change">connected</span></div><div className="stat-foot">direct-provider connections</div></div>
        </section>

        <section className="ai-composer" aria-labelledby="ai-composer-title">
          <div className="ai-composer-intro"><div className="ai-kicker"><WandSparkles size={14} /> Scheduling copilot</div><h2 id="ai-composer-title">Turn a note into a schedule update.</h2><p>Describe a new appointment type or availability change in plain language. CalSync drafts the details, then waits for your approval before saving.</p><div className="ai-examples"><button onClick={() => setAiInstruction("Create a 45-minute discovery call with a 15-minute buffer.")}>“Create a 45-minute discovery call”</button><button onClick={() => setAiInstruction("Set Tuesday availability from 10 AM to 4 PM in America/Los_Angeles.")}>“Set Tuesday availability from 10–4”</button></div></div>
          <div className="ai-composer-workspace"><label htmlFor="ai-schedule-input">What would you like to change?</label><textarea id="ai-schedule-input" value={aiInstruction} onChange={(event) => setAiInstruction(event.target.value)} placeholder="e.g. Add a 60-minute leadership coaching session with a 15-minute buffer, and open Thursdays from 9:30 AM to 3 PM." maxLength={1200} /><div className="ai-composer-actions"><span>{aiInstruction.length}/1200</span><button className="primary-button" onClick={draftWithAi} disabled={draftAiSchedule.isPending}>{draftAiSchedule.isPending ? <RefreshCw className="spin" size={14} /> : <WandSparkles size={14} />}{draftAiSchedule.isPending ? "Drafting…" : "Draft with AI"}</button></div></div>
          {aiProposal && <div className="ai-proposal" aria-live="polite"><div className="ai-proposal-head"><div><div className="eyebrow" style={{ color: "var(--forest)" }}>Review before saving</div><h3>{aiProposal.needsClarification ? "One detail to confirm" : "Proposed scheduling update"}</h3><p>{aiProposal.summary}</p></div><button className="icon-button" aria-label="Discard AI draft" onClick={() => setAiProposal(null)}><X size={16} /></button></div>{aiProposal.needsClarification ? <div className="ai-question"><CircleHelp size={15} /><span>{aiProposal.clarifyingQuestion}</span></div> : <><div className="proposal-grid">{aiProposal.appointmentType && <div className="proposal-item"><span>Appointment type</span><strong>{aiProposal.appointmentType.name}</strong><p>{aiProposal.appointmentType.durationMinutes} min · {aiProposal.appointmentType.bufferMinutes} min buffer · {aiProposal.appointmentType.color}</p></div>}{aiProposal.availability && <div className="proposal-item"><span>Availability updates</span><strong>{aiProposal.availability.windows.length} reviewed window{aiProposal.availability.windows.length === 1 ? "" : "s"}</strong><p>{aiProposal.availability.windows.map(formatAvailabilityWindow).join(" · ")} · {aiProposal.availability.timezone}</p></div>}</div>{aiProposal.assumptions.length > 0 && <div className="proposal-assumptions"><span>Assumptions</span>{aiProposal.assumptions.map((assumption) => <em key={assumption}>{assumption}</em>)}</div>}<div className="proposal-actions"><button className="secondary-button" onClick={() => setAiProposal(null)}>Discard draft</button><button className="primary-button" onClick={() => applyAiSchedule.mutate({ appointmentType: aiProposal.appointmentType, availability: aiProposal.availability, needsClarification: aiProposal.needsClarification })} disabled={applyAiSchedule.isPending}>{applyAiSchedule.isPending ? <RefreshCw className="spin" size={14} /> : <Check size={14} />}{applyAiSchedule.isPending ? "Saving…" : "Apply reviewed updates"}</button></div></>}</div>}
        </section>

        <section className="event-composer" aria-labelledby="event-composer-title">
          <div className="event-composer-copy"><div className="ai-kicker"><CalendarDays size={14} /> Event quick-add</div><h2 id="event-composer-title">Type an event in your own words.</h2><p>Include the date, start time, and duration. CalSync turns it into a calendar draft and waits for your explicit approval.</p><div className="ai-examples"><button onClick={() => setEventInstruction("Schedule a 45-minute project kickoff tomorrow at 10 AM.")}>“Project kickoff tomorrow at 10”</button><button onClick={() => setEventInstruction("Create a 30-minute team stand-up next Monday at 9:30 AM.")}>“Team stand-up next Monday at 9:30”</button></div></div>
          <div className="event-composer-workspace"><label htmlFor="event-natural-language-input">What should be on the calendar?</label><textarea id="event-natural-language-input" value={eventInstruction} onChange={(event) => setEventInstruction(event.target.value)} placeholder="e.g. Book a 45-minute project kickoff tomorrow at 10 AM." maxLength={1200} /><div className="ai-composer-actions"><span>{eventInstruction.length}/1200</span><button className="primary-button" onClick={draftEventWithAi} disabled={draftCalendarEvent.isPending}>{draftCalendarEvent.isPending ? <RefreshCw className="spin" size={14} /> : <Sparkles size={14} />}{draftCalendarEvent.isPending ? "Drafting…" : "Create event draft"}</button></div></div>
          {eventProposal && <div className="event-proposal" aria-live="polite"><div className="ai-proposal-head"><div><div className="eyebrow" style={{ color: "var(--forest)" }}>Review before saving</div><h3>{eventProposal.needsClarification ? "One detail to confirm" : "Proposed calendar event"}</h3><p>{eventProposal.summary}</p></div><button className="icon-button" aria-label="Discard event draft" onClick={() => setEventProposal(null)}><X size={16} /></button></div>{eventProposal.needsClarification ? <div className="ai-question"><CircleHelp size={15} /><span>{eventProposal.clarifyingQuestion}</span></div> : <><div className="event-proposal-detail"><CalendarDays size={16} /><div><strong>{eventProposal.title}</strong><span>{eventProposal.startAt && eventProposal.endAt ? `${new Date(eventProposal.startAt).toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" })} · ${formatTime(eventProposal.startAt)}–${formatTime(eventProposal.endAt)}` : "Time unavailable"}</span></div><em className={`event-accent ${eventProposal.accent}`}>{eventProposal.accent}</em></div>{eventProposal.attendees.length > 0 && <div className="event-attendees"><span>Suggested attendees — no invitations will be sent</span><div>{eventProposal.attendees.map((attendee) => <em key={`${attendee.name}-${attendee.email ?? ""}`}>{attendee.name}{attendee.email ? ` · ${attendee.email}` : ""}</em>)}</div></div>}{eventProposal.assumptions.length > 0 && <div className="proposal-assumptions"><span>Assumptions</span>{eventProposal.assumptions.map((assumption) => <em key={assumption}>{assumption}</em>)}</div>}<div className="proposal-actions"><button className="secondary-button" onClick={() => setEventProposal(null)}>Discard draft</button><button className="primary-button" onClick={() => applyCalendarEvent.mutate(eventProposal)} disabled={applyCalendarEvent.isPending}>{applyCalendarEvent.isPending ? <RefreshCw className="spin" size={14} /> : <Check size={14} />}{applyCalendarEvent.isPending ? "Saving…" : "Add reviewed event"}</button></div></>}</div>}
        </section>

        <section className="workbench">
          <div className="panel calendar-panel">
            <div className="panel-header"><div><div className="panel-title">Weekly availability</div><div className="panel-subtitle">Drag an appointment to reschedule · click an open slot to add</div></div><div className="calendar-actions"><button className="secondary-button" onClick={() => setShowTypes((value) => !value)}><Settings2 size={13} /> <span className="hide-mobile">Configure</span></button><div className="week-switcher"><button aria-label="Previous week" onClick={() => setWeekOffset((value) => value - 1)}><ChevronLeft size={14} /></button><span className="week-label">{rangeLabel}</span><button aria-label="Next week" onClick={() => setWeekOffset((value) => value + 1)}><ChevronRight size={14} /></button></div></div></div>
            {showTypes && <div style={{ margin: "13px 18px -1px", padding: "11px 12px", borderRadius: 7, background: "var(--forest-soft)", color: "var(--forest-deep)", fontSize: 12, fontWeight: 700 }}><Sparkles size={13} style={{ verticalAlign: "-3px", marginRight: 6 }} />Appointment types persist with duration, buffer, and booking rules in your workspace.</div>}
            <div className="calendar-scroll"><div className="calendar-grid"><div className="time-head" />
              {weekDays.map((day) => <div className={`day-head ${day.today ? "today" : ""}`} key={day.date.toISOString()}><div className="day-name">{day.short}</div><div className="day-date">{day.label}{day.today && <span className="today-dot" />}</div></div>)}
              {times.map((time, timeIndex) => <div key={time} style={{ display: "contents" }}><div className="time-label">{time} {timeIndex < 4 ? "AM" : "PM"}</div>{weekDays.map((_, dayIndex) => {
                const slotKey = `${dayIndex}-${timeIndex}`;
                const appointment = slotAppointment(dayIndex, timeIndex);
                const duration = appointment ? appointment.endAt - appointment.startAt : 0;
                return <div key={slotKey} className={`slot ${dropTarget === slotKey ? "is-drop-target" : ""}`} onClick={() => !appointment && createSlot(dayIndex, timeIndex)} onDragOver={(event) => { event.preventDefault(); setDropTarget(slotKey); }} onDragLeave={() => setDropTarget(null)} onDrop={() => handleDrop(dayIndex, timeIndex)}>{appointment && <div className={`appointment ${appointment.accent === "coral" ? "coral" : appointment.accent === "sand" ? "sand" : ""}`} draggable onDragStart={() => setDragged({ id: appointment.id, duration })} onDragEnd={() => { setDragged(null); setDropTarget(null); }} style={{ minHeight: `${Math.max(42, Math.round(duration / 60_000 * (64 / 60)) - 8)}px` }}><div style={{ display: "flex", gap: 4, alignItems: "start" }}><GripVertical size={11} style={{ opacity: .5, marginTop: 1, flex: "0 0 auto" }} /><div style={{ minWidth: 0 }}><div className="appointment-title">{appointment.title}</div><div className="appointment-meta">{appointment.recurrenceSeriesId && <Repeat2 size={10} aria-label="Recurring appointment" />} {formatTime(appointment.startAt)} · {Math.round(duration / 60_000)} min</div></div>{appointment.recurrenceSeriesId && <button className="appointment-series-button" aria-label={`Manage recurring series for ${appointment.title}`} onClick={(event) => { event.stopPropagation(); setSelectedRecurring(appointment); setPendingCancelScope(null); setInstanceStartAt(toDateTimeLocalValue(appointment.startAt)); setInstanceEndAt(toDateTimeLocalValue(appointment.endAt)); }} onPointerDown={(event) => event.stopPropagation()}><MoreHorizontal size={13} /></button>}</div></div>}</div>;
              })}</div>)}
            </div></div>
            <div className="calendar-note"><Clock3 size={14} /> <span>{isAuthenticated ? "Changes are stored in your managed workspace database." : "Preview data is local to this view — sign in to persist changes."}</span><Link2 size={13} style={{ marginLeft: "auto" }} /></div>
          </div>

          <div className="right-rail">
            <div className="panel booking-card"><div className="panel-header"><div><div className="panel-title">Client booking page</div><div className="panel-subtitle">Live preview · public link</div></div><ExternalLink size={15} color="#acd0c4" /></div><div className="booking-body"><div className="booking-kicker">CalSync Studio</div><h3>Make space for the work that matters.</h3><p>Clients can choose a time, answer a few questions, and receive a reminder automatically.</p><div className="booking-link-actions"><button className="booking-link" onClick={copyBookingLink} disabled={!isAuthenticated || bookingPageQuery.isLoading}>Copy public link <Clipboard size={13} /></button><button className="booking-preview-mini" aria-label="Open public booking page" onClick={openBookingPage} disabled={!isAuthenticated || !bookingSlug}><ExternalLink size={13} /></button></div></div></div>
            <div className="panel upcoming-panel"><div className="panel-header"><div><div className="panel-title">Up next</div><div className="panel-subtitle">Reminders are on</div></div><button className="view-link" type="button">View all</button></div><div className="upcoming-list">{upcoming.map((item) => { const date = new Date(item.startAt); return <div className="upcoming-item" key={item.id}><div className="date-tile"><strong>{date.getDate()}</strong><span>{date.toLocaleDateString("en-US", { month: "short" })}</span></div><div className="upcoming-main"><div className="upcoming-name">{item.clientName || item.title}</div><div className="upcoming-type">{item.appointmentTypeName || item.title}</div></div><div className="reminder"><Bell size={10} /> {formatTime(item.startAt)}</div></div>; })}</div></div>
          </div>
        </section>

        {showIntegrations && <section className="integration-console" aria-labelledby="integration-console-title"><div className="integration-console-head"><div><div className="eyebrow" style={{ color: "var(--forest)" }}>Connection center</div><h2 id="integration-console-title">Calendar connections</h2><p>Direct provider access stays scoped to your workspace. Until a provider is explicitly configured, CalSync does not open authorization screens or read external calendar data.</p><div className="connection-safety"><ShieldCheck size={14} /><span>Safe by default: activation requires provider configuration and encrypted credential storage.</span></div></div><button className="icon-button" aria-label="Close calendar connections" onClick={() => setShowIntegrations(false)}><X size={17} /></button></div><div className="provider-grid">{providerConnections.map(({ provider, name, auth, accent, connection }) => <article className="provider-card" key={provider}><div className="provider-card-top"><div className={`provider-mark ${accent}`}><Cloud size={15} /></div><div><h3>{name}</h3><p>{auth}</p></div><span className={`connection-status ${connection?.status || "setup_required"}`}>{statusLabel(connection)}</span></div><div className="provider-meta"><span>{connection?.accountEmail || "No calendar account authorized"}</span><span>{connection?.lastSyncedAt ? `Last synced ${new Date(connection.lastSyncedAt).toLocaleString()}` : "No sync has run"}</span></div>{connection?.lastError && <div className="provider-note"><CircleHelp size={12} />{connection.lastError}</div>}<div className="provider-actions"><button className="secondary-button" onClick={() => requestProviderConnection(provider)}>{connection?.status === "connected" ? <Check size={13} /> : <Link2 size={13} />}{connection?.status === "connected" ? "Connected" : "Setup guide"}</button><button className="icon-button" aria-label={`Refresh ${name} connection`} onClick={() => refreshConnection.mutate({ provider })} disabled={refreshConnection.isPending}><RefreshCw size={15} /></button><button className="icon-button" aria-label={`Toggle ${name} sync`} onClick={() => setSyncEnabled.mutate({ provider, syncEnabled: !(connection?.syncEnabled) })} disabled={setSyncEnabled.isPending}>{connection?.syncEnabled ? <ToggleRight size={20} /> : <ToggleLeft size={20} />}</button>{connection?.status === "connected" && <button className="icon-button danger" aria-label={`Disconnect ${name}`} onClick={() => disconnectConnection.mutate({ provider })} disabled={disconnectConnection.isPending}><X size={16} /></button>}</div></article>)}</div></section>}
        <section className="integration-strip"><div className="integration-copy"><strong>Every calendar, one source of truth.</strong><span>{isAuthenticated ? `${connectedCount} of 3 direct provider connections are active.` : "Sign in to manage your personal and team calendar connections."}</span></div><div className="integration-list">{providerConnections.map(({ provider, name, accent, connection }) => <button className={`integration-chip ${accent} ${connection?.status === "connected" ? "is-connected" : ""}`} key={provider} onClick={() => setShowIntegrations(true)}><span /> {name}<em>{statusLabel(connection)}</em></button>)}<button className="manage-integrations" onClick={() => setShowIntegrations((value) => !value)}>{showIntegrations ? "Close" : "Manage"}</button></div></section>

        <Dialog open={showCreateDialog} onOpenChange={setShowCreateDialog}>
          <DialogContent className="recurrence-dialog">
            <DialogHeader><div className="dialog-kicker"><Repeat2 size={14} /> Recurring appointment</div><DialogTitle>Build a dependable rhythm.</DialogTitle><DialogDescription>CalSync will create the selected instances now. You can still cancel one occurrence or the whole future series later.</DialogDescription></DialogHeader>
            <div className="recurrence-form"><label>Series name<input value={recurrenceTitle} onChange={(event) => setRecurrenceTitle(event.target.value)} maxLength={160} /></label><div className="recurrence-grid"><label>Frequency<Select value={recurrenceFrequency} onValueChange={(value) => setRecurrenceFrequency(value as "daily" | "weekly" | "monthly")}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="daily">Daily</SelectItem><SelectItem value="weekly">Weekly</SelectItem><SelectItem value="monthly">Monthly</SelectItem></SelectContent></Select></label><label>Every<input type="number" min="1" max="12" value={recurrenceInterval} onChange={(event) => setRecurrenceInterval(event.target.value)} /></label><label>Occurrences<input type="number" min="2" max="52" value={occurrenceCount} onChange={(event) => setOccurrenceCount(event.target.value)} /></label></div><p>The first 30-minute session starts next Tuesday at 10:00 AM in your local time.</p></div>
            <DialogFooter><button className="secondary-button" onClick={() => setShowCreateDialog(false)}>Cancel</button><button className="primary-button" onClick={createRecurringSeries} disabled={createRecurring.isPending}>{createRecurring.isPending ? <RefreshCw className="spin" size={14} /> : <Repeat2 size={14} />}{createRecurring.isPending ? "Creating…" : "Create series"}</button></DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={Boolean(selectedRecurring)} onOpenChange={(open) => { if (!open) { setSelectedRecurring(null); setPendingCancelScope(null); } }}>
          <DialogContent className="recurrence-dialog">
            <DialogHeader><div className="dialog-kicker"><Repeat2 size={14} /> Series controls</div><DialogTitle>{selectedRecurring?.title || "Recurring appointment"}</DialogTitle><DialogDescription>Choose whether your change applies to this occurrence or every future appointment in this series.</DialogDescription></DialogHeader>
            <div className="series-edit"><span>Edit this occurrence only</span><div className="recurrence-grid"><label>Starts<input type="datetime-local" value={instanceStartAt} onChange={(event) => setInstanceStartAt(event.target.value)} /></label><label>Ends<input type="datetime-local" value={instanceEndAt} onChange={(event) => setInstanceEndAt(event.target.value)} /></label></div><button className="secondary-button" onClick={() => selectedRecurring && editRecurringInstance.mutate({ appointmentId: selectedRecurring.id, startAt: new Date(instanceStartAt).getTime(), endAt: new Date(instanceEndAt).getTime() })} disabled={editRecurringInstance.isPending || !instanceStartAt || !instanceEndAt}>{editRecurringInstance.isPending ? "Saving…" : "Save this occurrence"}</button></div>
            <div className="series-action-list">{pendingCancelScope === "instance" ? <div className="series-confirm"><span>Cancelling this occurrence only. Other appointments in the series will stay on the calendar. Are you sure?</span><div className="series-confirm-actions"><button className="danger-action" onClick={() => selectedRecurring && cancelRecurring.mutate({ appointmentId: selectedRecurring.id, scope: "instance" })} disabled={cancelRecurring.isPending}><span><strong>{cancelRecurring.isPending ? "Cancelling…" : "Yes, cancel this occurrence"}</strong><small>This cannot be undone.</small></span><X size={15} /></button><button className="secondary-button" onClick={() => setPendingCancelScope(null)}>Keep this occurrence</button></div></div> : <button onClick={() => setPendingCancelScope("instance")}><span><strong>Cancel this instance</strong><small>Keep all other appointments in the series.</small></span><X size={15} /></button>}{pendingCancelScope === "series" ? <div className="series-confirm"><span>Cancelling every future occurrence. Past appointments are preserved. Are you sure?</span><div className="series-confirm-actions"><button className="danger-action" onClick={() => selectedRecurring && cancelRecurring.mutate({ appointmentId: selectedRecurring.id, scope: "series" })} disabled={cancelRecurring.isPending}><span><strong>{cancelRecurring.isPending ? "Cancelling…" : "Yes, cancel future series"}</strong><small>Remaining occurrences will be removed.</small></span><X size={15} /></button><button className="secondary-button" onClick={() => setPendingCancelScope(null)}>Keep the series</button></div></div> : <button className="danger-action" onClick={() => setPendingCancelScope("series")}><span><strong>Cancel future series</strong><small>Preserve past history and cancel remaining occurrences.</small></span><X size={15} /></button>}</div>
            <div className="series-edit"><span>Update future cadence</span><div className="recurrence-grid"><label>Frequency<Select value={recurrenceFrequency} onValueChange={(value) => setRecurrenceFrequency(value as "daily" | "weekly" | "monthly")}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="daily">Daily</SelectItem><SelectItem value="weekly">Weekly</SelectItem><SelectItem value="monthly">Monthly</SelectItem></SelectContent></Select></label><label>Every<input type="number" min="1" max="12" value={recurrenceInterval} onChange={(event) => setRecurrenceInterval(event.target.value)} /></label></div><button className="secondary-button" onClick={() => selectedRecurring?.recurrenceSeriesId && updateRecurring.mutate({ seriesId: selectedRecurring.recurrenceSeriesId, title: selectedRecurring.title, frequency: recurrenceFrequency, interval: Number(recurrenceInterval) })} disabled={updateRecurring.isPending}>{updateRecurring.isPending ? "Updating…" : "Update future appointments"}</button></div>
          </DialogContent>
        </Dialog>
        {toastMessage && <div className="status-toast" role="status" aria-live="polite"><ShieldCheck size={15} /> {toastMessage}</div>}
      </main>
    </div>
  );
}

