import { useAuth } from "@/_core/hooks/useAuth";
import { startLogin } from "@/const";
import { useTheme } from "@/contexts/ThemeContext";
import { trpc } from "@/lib/trpc";
import { BellRing, CalendarDays, Check, ChevronLeft, Loader2, Mail, MessageSquare, Moon, ShieldCheck, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "wouter";

const placeholders = ["{{clientName}}", "{{appointmentType}}", "{{appointmentTime}}", "{{manageUrl}}"]; 

function urlBase64ToUint8Array(value: string) {
  const padded = value + "=".repeat((4 - value.length % 4) % 4);
  const base64 = padded.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
}

export default function NotificationSettings() {
  const { isAuthenticated, loading, user } = useAuth();
  const { theme, toggleTheme, switchable } = useTheme();
  const [emailSubject, setEmailSubject] = useState("");
  const [emailBody, setEmailBody] = useState("");
  const [smsBody, setSmsBody] = useState("");
  const [saved, setSaved] = useState(false);
  const [pushMessage, setPushMessage] = useState("");
  const [pushPermission, setPushPermission] = useState<NotificationPermission | "unsupported">(() => typeof Notification === "undefined" ? "unsupported" : Notification.permission);
  const templateQuery = trpc.notificationSettings.get.useQuery(undefined, { enabled: isAuthenticated, staleTime: 30_000 });
  const pushStatusQuery = trpc.push.status.useQuery(undefined, { enabled: isAuthenticated, staleTime: 30_000 });
  const saveTemplate = trpc.notificationSettings.save.useMutation({ onSuccess: () => setSaved(true) });
  const savePushSubscription = trpc.push.subscribe.useMutation({ onSuccess: () => pushStatusQuery.refetch() });
  const removePushSubscription = trpc.push.unsubscribe.useMutation({ onSuccess: () => pushStatusQuery.refetch() });

  useEffect(() => {
    const template = templateQuery.data?.template;
    if (!template) return;
    setEmailSubject(template.emailSubject);
    setEmailBody(template.emailBody);
    setSmsBody(template.smsBody);
  }, [templateQuery.data?.template]);

  async function enableBrowserPush() {
    setPushMessage("");
    const publicKey = pushStatusQuery.data?.publicKey;
    if (!pushStatusQuery.data?.configured || !publicKey) {
      setPushMessage("Browser push is waiting for the workspace VAPID keys. No permission request was made.");
      return;
    }
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || typeof Notification === "undefined") {
      setPushPermission("unsupported");
      setPushMessage("This browser does not support web push notifications.");
      return;
    }
    const permission = await Notification.requestPermission();
    setPushPermission(permission);
    if (permission !== "granted") {
      setPushMessage(permission === "denied" ? "Notifications are blocked in this browser. Enable them in the browser site settings to continue." : "Notification permission was not granted.");
      return;
    }
    try {
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription() ?? await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
      const json = subscription.toJSON();
      const p256dh = json.keys?.p256dh;
      const auth = json.keys?.auth;
      if (!p256dh || !auth) throw new Error("The browser did not provide a complete push subscription.");
      await savePushSubscription.mutateAsync({ endpoint: subscription.endpoint, p256dh, auth });
      setPushMessage("Browser push alerts are enabled for this device.");
    } catch (error) {
      setPushMessage(error instanceof Error ? error.message : "CalSync could not enable browser push on this device.");
    }
  }

  async function disableBrowserPush() {
    setPushMessage("");
    if (window.location.protocol === "file:") return;
    if (window.location.protocol === "file:") return;
    if (!("serviceWorker" in navigator)) return;
    try {
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        setPushMessage("This browser does not have an active CalSync push subscription.");
        return;
      }
      await removePushSubscription.mutateAsync({ endpoint: subscription.endpoint });
      await subscription.unsubscribe();
      setPushMessage("Browser push alerts are disabled for this device.");
    } catch (error) {
      setPushMessage(error instanceof Error ? error.message : "CalSync could not disable browser push on this device.");
    }
  }

  if (loading) return <main className="settings-page"><div className="settings-card settings-loading"><Loader2 className="spin" size={20} /> Loading settings…</div></main>;
  if (!isAuthenticated) return <main className="settings-page"><section className="settings-card settings-empty"><CalendarDays size={28} /><h1>Notification templates belong to your workspace</h1><p>Sign in to customize confirmation copy before it is sent by your configured email and SMS providers.</p><button className="booking-submit" onClick={() => startLogin()}>Sign in to continue</button><Link href="/">Return to CalSync</Link></section></main>;

  const saving = saveTemplate.isPending;
  return <main className="settings-page"><section className="settings-card">
    <header className="booking-public-header"><Link href="/" className="booking-back"><ChevronLeft size={15} /> Workspace</Link><div className="booking-header-actions">{switchable && <button className="booking-theme-toggle" type="button" aria-label={`Switch to ${theme === "light" ? "dark" : "light"} mode`} onClick={toggleTheme}>{theme === "light" ? <Moon size={15} /> : <Sun size={15} />}</button>}<div className="booking-public-mark"><CalendarDays size={19} /></div></div></header>
    <div className="booking-eyebrow">Workspace settings</div><h1>Confirmation templates</h1><p className="booking-intro">Customize the messages clients receive after booking. CalSync always includes a private reschedule and cancellation link.</p>
    <div className="settings-owner"><ShieldCheck size={16} /><span>Editing as <strong>{user?.name || "workspace owner"}</strong></span></div>
    <form className="settings-template-form" onSubmit={(event) => { event.preventDefault(); setSaved(false); saveTemplate.mutate({ emailSubject, emailBody, smsBody }); }}>
      <section className="settings-template-section"><div className="settings-template-heading"><Mail size={17} /><div><h2>Email confirmation</h2><p>Sent to every client booking with a valid email address once your email provider is configured.</p></div></div><label><span>Subject</span><input value={emailSubject} onChange={(event) => setEmailSubject(event.target.value)} minLength={4} maxLength={240} required /></label><label><span>Message</span><textarea value={emailBody} onChange={(event) => setEmailBody(event.target.value)} minLength={12} maxLength={5000} required /></label></section>
      <section className="settings-template-section"><div className="settings-template-heading"><MessageSquare size={17} /><div><h2>SMS confirmation</h2><p>Sent only to clients who explicitly opt in and provide a mobile number.</p></div></div><label><span>Message</span><textarea value={smsBody} onChange={(event) => setSmsBody(event.target.value)} minLength={12} maxLength={480} required /></label></section>
      <section className="settings-template-section push-settings"><div className="settings-template-heading"><BellRing size={17} /><div><h2>Browser push alerts</h2><p>Receive an immediate alert on this device when a client makes a new booking or cancels a booking.</p></div></div><div className={`push-status ${pushStatusQuery.data?.configured ? "ready" : "pending"}`}><strong>{pushStatusQuery.data?.configured ? "VAPID delivery ready" : "VAPID configuration pending"}</strong><span>{pushStatusQuery.data?.configured ? `${pushStatusQuery.data.subscriptionCount} device${pushStatusQuery.data.subscriptionCount === 1 ? "" : "s"} currently subscribed in this workspace.` : "Add VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, and VAPID_SUBJECT to activate real browser push delivery. Your browser will not be asked for permission until then."}</span></div><div className="push-actions"><button type="button" className="booking-submit" disabled={!pushStatusQuery.data?.configured || pushPermission === "unsupported" || savePushSubscription.isPending} onClick={enableBrowserPush}>{savePushSubscription.isPending ? <><Loader2 className="spin" size={16} /> Enabling alerts…</> : pushPermission === "denied" ? "Alerts blocked by browser" : "Enable browser push alerts"}</button><button type="button" className="booking-cancel-button" disabled={removePushSubscription.isPending || pushPermission === "unsupported"} onClick={disableBrowserPush}>Disable on this device</button></div>{pushMessage && <p className="push-message" role="status">{pushMessage}</p>}</section>
      <section className="settings-placeholders"><strong>Approved placeholders</strong><p>Use these exact tokens; they are replaced safely at send time.</p><div>{placeholders.map((placeholder) => <code key={placeholder}>{placeholder}</code>)}</div></section>
      {saveTemplate.error && <p className="booking-form-error">{saveTemplate.error.message}</p>}
      {saved && <p className="settings-saved"><Check size={15} /> Templates saved. New confirmations will use this copy.</p>}
      <button className="booking-submit" type="submit" disabled={saving || templateQuery.isLoading}>{saving ? <><Loader2 className="spin" size={16} /> Saving templates…</> : "Save templates"}</button>
    </form>
    <footer className="booking-public-footer">Provider credentials remain required before any email or SMS is sent.</footer>
  </section></main>;
}
