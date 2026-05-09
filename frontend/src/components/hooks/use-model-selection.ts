import { useCallback, useState } from "react";

import { useAuth } from "@/components/AuthProvider";

import { StudyModelPayload } from "./study-types";

export function useModelSelection() {
  const { user } = useAuth();

  const [modelPayload, setModelPayload] = useState<StudyModelPayload>({ modelType: "gemini" });

  const getAuthHeaders = useCallback(async () => {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };

    if (user) {
      const token = await user.getIdToken();
      headers.Authorization = `Bearer ${token}`;
    }

    return headers;
  }, [user]);

  return { modelPayload, setModelPayload, getAuthHeaders };
}
