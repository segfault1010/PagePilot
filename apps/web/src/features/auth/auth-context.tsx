import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  useRef,
  useMemo,
  type ReactNode,
} from "react";
import type { Session, SupabaseClient, User } from "@supabase/supabase-js";
import type { WorkspaceContext } from "@pagepilot/contracts";
import { getSupabaseClient, isSupabaseConfigured } from "./supabase-client";

export interface AuthContextValue {
  user: User | null;
  session: Session | null;
  workspace: WorkspaceContext | null;
  isLoading: boolean;
  isConfigured: boolean;
  signIn: (email: string, password: string) => Promise<{ error?: string }>;
  signUp: (email: string, password: string, fullName?: string) => Promise<{ error?: string; confirmationRequired?: boolean }>;
  signOut: () => Promise<void>;
  refreshWorkspace: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export interface AuthProviderProps {
  children: ReactNode;
  client?: SupabaseClient | null;
}

export function AuthProvider({ children, client: injectedClient }: AuthProviderProps) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [workspace, setWorkspace] = useState<WorkspaceContext | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const supabase = useMemo(
    () => injectedClient !== undefined ? injectedClient : getSupabaseClient(),
    [injectedClient],
  );
  const pending = useRef<AbortController | null>(null);
  const isConfigured = Boolean(supabase) || isSupabaseConfigured();

  const fetchWorkspace = useCallback(async (token: string) => {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setIsLoading(true);
    const timeout = setTimeout(() => controller.abort(), 20_000);
    try {
      const res = await fetch("/api/workspace/me", {
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (res.ok) {
        const data = await res.json();
        if (!controller.signal.aborted && data?.workspace) {
          setWorkspace(data.workspace);
        }
      }
    } catch {
      // The workspace gate offers retry without discarding a valid session.
    } finally {
      clearTimeout(timeout);
      if (pending.current === controller) setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!supabase) {
      setIsLoading(false);
      return;
    }

    let isMounted = true;

    let receivedEvent = false;
    let current: Session | null | undefined;
    function applySession(next: Session | null) {
      if (!isMounted || (current !== undefined && current?.access_token === next?.access_token)) return;
      if (current?.user.id !== next?.user.id) setWorkspace(null);
      current = next;
      setSession(next);
      setUser(next?.user ?? null);
      pending.current?.abort();
      if (next) {
        void fetchWorkspace(next.access_token);
      } else {
        setIsLoading(false);
      }
    }

    // The initial auth event and getSession may both describe the same
    // session. Never let a late initial read overwrite a newer auth event.
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, next) => {
      receivedEvent = true;
      applySession(next);
    });
    void supabase.auth.getSession().then(({ data }) => {
      if (!receivedEvent) applySession(data.session);
    }).catch(() => {
      if (!receivedEvent) applySession(null);
    });

    return () => {
      isMounted = false;
      pending.current?.abort();
      pending.current = null;
      subscription.unsubscribe();
    };
  }, [supabase, fetchWorkspace]);

  const signIn = useCallback(
    async (email: string, password: string): Promise<{ error?: string }> => {
      if (!supabase) {
        return { error: "Authentication is not configured." };
      }
      try {
        const { error } = await supabase.auth.signInWithPassword({
          email,
          password,
        });
        if (error) return { error: error.message };
        return {};
      } catch (err: any) {
        return { error: err.message || "Failed to sign in." };
      }
    },
    [supabase],
  );

  const signUp = useCallback(
    async (
      email: string,
      password: string,
      fullName?: string,
    ): Promise<{ error?: string; confirmationRequired?: boolean }> => {
      if (!supabase) {
        return { error: "Authentication is not configured." };
      }
      try {
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: {
            emailRedirectTo: window.location.origin + "/",
            data: fullName ? { full_name: fullName.trim() } : undefined,
          },
        });
        if (error) return { error: error.message };
        return { confirmationRequired: !data.session };
      } catch (err: any) {
        return { error: err.message || "Failed to sign up." };
      }
    },
    [supabase],
  );

  const signOut = useCallback(async () => {
    if (!supabase) return;
    try {
      await supabase.auth.signOut({ scope: "local" });
    } finally {
      pending.current?.abort();
      sessionStorage.removeItem("pagepilot_selected_project_id");
      sessionStorage.removeItem("pagepilot_selected_page_id");
      setUser(null);
      setSession(null);
      setWorkspace(null);
    }
  }, [supabase]);

  const refreshWorkspace = useCallback(async () => {
    if (session?.access_token) {
      await fetchWorkspace(session.access_token);
    }
  }, [session, fetchWorkspace]);

  const value: AuthContextValue = {
    user,
    session,
    workspace,
    isLoading,
    isConfigured,
    signIn,
    signUp,
    signOut,
    refreshWorkspace,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
