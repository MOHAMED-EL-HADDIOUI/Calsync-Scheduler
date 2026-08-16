import { trpc } from "@/lib/trpc";
import { useCallback, useMemo, useState } from "react";

export type AuthUser = { id: number; name: string; email: string; avatarUrl?: string | null };

// Explicit local preview identity, only ever used in development builds and
// always labelled as a preview. It never pretends to be a signed-in account.
const previewUser: AuthUser = { id: -1, name: "Preview user", email: "preview@calsync.local", avatarUrl: null };
const PREVIEW_STORAGE_KEY = "calsync:preview-mode";

function readPreviewOptIn(): boolean {
  if (!import.meta.env.DEV) return false;
  try {
    return window.localStorage.getItem(PREVIEW_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function useAuth() {
  const meQuery = trpc.auth.me.useQuery(undefined, { staleTime: 5 * 60_000, retry: false });
  const utils = trpc.useUtils();
  const [previewOptIn, setPreviewOptIn] = useState(readPreviewOptIn);

  const previewMode = import.meta.env.DEV && previewOptIn && !meQuery.data;

  const user = useMemo<AuthUser | null>(() => {
    const remote = meQuery.data;
    if (remote) {
      return {
        id: remote.id,
        name: remote.name?.trim() || "Workspace owner",
        email: remote.email?.trim() || "",
        avatarUrl: null,
      };
    }
    return previewMode ? previewUser : null;
  }, [meQuery.data, previewMode]);

  const login = useCallback(() => {
    // Full-page redirect to the OAuth entry point; the server responds with a
    // real sign-in flow (or an error page if OAuth is not configured).
    window.location.assign("/api/oauth/login");
  }, []);

  const logoutMutation = trpc.auth.logout.useMutation({
    onSuccess: async () => {
      await utils.auth.me.invalidate();
    },
  });

  const logout = useCallback(() => {
    if (import.meta.env.DEV) {
      try {
        window.localStorage.removeItem(PREVIEW_STORAGE_KEY);
      } catch {
        // Storage may be unavailable; preview state still resets in memory.
      }
      setPreviewOptIn(false);
    }
    logoutMutation.mutate();
  }, [logoutMutation]);

  const startPreview = useCallback(() => {
    if (!import.meta.env.DEV) return;
    try {
      window.localStorage.setItem(PREVIEW_STORAGE_KEY, "1");
    } catch {
      // Storage may be unavailable; preview state still applies in memory.
    }
    setPreviewOptIn(true);
  }, []);

  return {
    user,
    loading: meQuery.isLoading,
    // Preview mode shows a labelled local identity but is never treated as a
    // real session, so protected queries and mutations stay gated off.
    isAuthenticated: Boolean(user) && !previewMode,
    isPreviewMode: previewMode,
    login,
    logout,
    startPreview,
  };
}
