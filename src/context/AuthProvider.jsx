import { useState, useEffect, useCallback } from "react";
import { getCurrentUser, getFreshSession, supabase } from "../lib/supabase";
import { AuthContext } from "./AuthContext";

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(true);

  const refreshFullUserData = useCallback(async () => {
    try {
      const fullData = await getCurrentUser();
      if (fullData) {
        setUser(fullData);
        return fullData;
      }
    } catch (err) {
      console.warn("refreshFullUserData error:", err);
    }
    return null;
  }, []);

  useEffect(() => {
    let mounted = true;

    // Safety timeout: Never keep the app in loading state for more than 2.5 seconds
    const timeoutId = setTimeout(() => {
      if (mounted && loading) {
        console.warn("Auth initialization timed out, releasing loading state.");
        setLoading(false);
      }
    }, 2500);

    const initAuth = async () => {
      try {
        const freshSession = await getFreshSession();

        if (freshSession?.user && mounted) {
          setSession(freshSession);
          setUser(freshSession.user);
          refreshFullUserData();
        } else if (mounted) {
          setUser(null);
          setSession(null);
        }
      } catch (err) {
        console.error("initAuth error:", err);
        if (mounted) {
          setUser(null);
          setSession(null);
        }
      } finally {
        if (mounted) {
          clearTimeout(timeoutId);
          setLoading(false);
        }
      }
    };

    initAuth();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(async (event, currentSession) => {
      if (!mounted) return;

      setSession(currentSession);

      if (currentSession?.user) {
        setUser(currentSession.user);
        if (
          event === "SIGNED_IN" ||
          event === "USER_UPDATED" ||
          event === "TOKEN_REFRESHED"
        ) {
          refreshFullUserData();
        }
      } else {
        setUser(null);
        setSession(null);
      }

      setLoading(false);
    });

    return () => {
      mounted = false;
      clearTimeout(timeoutId);
      subscription?.unsubscribe();
    };
  }, [refreshFullUserData]);

  return (
    <AuthContext.Provider
      value={{ user, session, loading, refreshFullUserData }}
    >
      {children}
    </AuthContext.Provider>
  );
};
