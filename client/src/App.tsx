/* CalSync Quiet Operations shell: persistent navigation, cream workspace, forest-blue action hierarchy, slate reading color. */
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/NotFound";
import { Route, Switch } from "wouter";
import ErrorBoundary from "./components/ErrorBoundary";
import { ThemeProvider } from "./contexts/ThemeContext";
import Booking from "./pages/Booking";
import Home from "./pages/Home";
import ManageBooking from "./pages/ManageBooking";
import NotificationSettings from "./pages/NotificationSettings";
import Workspace from "./pages/Workspace";
import { useEffect } from "react";

function PushServiceWorkerRegistrar() {
  useEffect(() => {
    if (window.location.protocol === "file:") return;
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/push-sw.js").catch((error) => {
      console.warn("[CalSync] Browser push service worker registration failed.", error);
    });
  }, []);
  return null;
}

function Router() {
  // make sure to consider if you need authentication for certain routes
  return (
    <Switch>
      <Route path="/" component={Home} />
      <Route path="/book/:slug" component={Booking} />
      <Route path="/manage/:token" component={ManageBooking} />
      <Route path="/settings/notifications" component={NotificationSettings} />
      <Route path="/404" component={NotFound} />
      <Route component={NotFound} />
    </Switch>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
    <ThemeProvider defaultTheme="light" switchable>
        <TooltipProvider>
          <Toaster />
          <PushServiceWorkerRegistrar />
          <Router />
        </TooltipProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}


