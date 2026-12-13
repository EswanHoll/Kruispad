import {
  createContext,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { Session, User } from "@supabase/supabase-js";
import { fetchPendingRegistration, fetchProfile } from "@/lib/api";
import { supabase, supabaseConfigured } from "@/lib/supabase";
import type { Profile } from "@/lib/types";

export type AuthState = {
  loading: boolean;
  session: Session | null;
  user: User | null;
  profile: Profile | null;
  /** True when signed in with no profile but a pending self-registration exists. */
  pendingOnboarding: boolean;
  configured: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
};

// Context object export is required for the hook module.
// eslint-disable-next-line react-refresh/only-export-components -- shared context
export const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [pendingOnboarding, setPendingOnboarding] = useState(false);

  const loadProfile = useCallback(async (user: User | null) => {
    if (!user) {
      setProfile(null);
      setPendingOnboarding(false);
      return;
    }
    const p = await fetchProfile(user.id);
    setProfile(p);
    if (p) {
      setPendingOnboarding(false);
      return;
    }
    const email = user.email?.trim().toLowerCase() ?? "";
    if (!email) {
      setPendingOnboarding(false);
      return;
    }
    try {
      const pending = await fetchPendingRegistration(email);
      setPendingOnboarding(Boolean(pending));
    } catch {
      setPendingOnboarding(false);
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    void (async () => {
      const { data } = await supabase.auth.getSession();
      if (!mounted) return;
      setSession(data.session);
      try {
        await loadProfile(data.session?.user ?? null);
      } finally {
        if (mounted) setLoading(false);
      }
    })();

    const { data: sub } = supabase.auth.onAuthStateChange((event, next) => {
      setSession(next);
      // Skip profile reload flicker on silent token refresh.
      if (event === "TOKEN_REFRESHED") return;
      setLoading(true);
      void loadProfile(next?.user ?? null).finally(() => {
        if (mounted) setLoading(false);
      });
    });

    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
    };
  }, [loadProfile]);

  const value = useMemo<AuthState>(
    () => ({
      loading,
      session,
      user: session?.user ?? null,
      profile,
      pendingOnboarding,
      configured: supabaseConfigured,
      signIn: async (email, password) => {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
      },
      signOut: async () => {
        const { error } = await supabase.auth.signOut();
        if (error) throw error;
      },
      refreshProfile: async () => {
        await loadProfile(session?.user ?? null);
      },
    }),
    [loading, session, profile, pendingOnboarding, loadProfile],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
