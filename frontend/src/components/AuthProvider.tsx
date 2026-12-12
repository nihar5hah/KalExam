"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
} from "react";
import { onIdTokenChanged, type User } from "firebase/auth";

import { clearStudyModels } from "@/components/hooks/study-types";
import { getFirebaseAuth } from "@/lib/firebase";

type AuthContextValue = {
  user: User | null;
  loading: boolean;
  unavailable?: boolean;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const [state, setState] = useState<AuthContextValue>({ user: null, loading: true });

  useEffect(() => {
    let uid: string | undefined;
    function unavailable() {
      clearStudyModels();
      setState({ user: null, loading: false, unavailable: true });
    }
    try {
      return onIdTokenChanged(getFirebaseAuth(), (user) => {
        if (!user || user.uid !== uid) clearStudyModels();
        uid = user?.uid;
        setState({ user, loading: false });
      }, unavailable);
    } catch {
      unavailable();
    }
  }, []);

  return <AuthContext.Provider value={state}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within AuthProvider");
  return context;
}
