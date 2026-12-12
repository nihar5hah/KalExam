import { useCallback } from "react";

import { useAuth } from "@/components/AuthProvider";
import { getSessionModel, type StudyModelPayload } from "@/components/hooks/study-types";

const defaultModel: StudyModelPayload = { modelType: "gemini" };

export function useModelSelection(strategyId: string): {
  modelPayload: StudyModelPayload;
  getAuthHeaders: () => Promise<Record<string, string>>;
} {
  const { user } = useAuth();
  const getAuthHeaders = useCallback(async () => {
    if (!user) throw new Error("Sign in to continue studying.");
    return {
      "Content-Type": "application/json",
      Authorization: `Bearer ${await user.getIdToken()}`,
    };
  }, [user]);
  return { modelPayload: getSessionModel(strategyId) ?? defaultModel, getAuthHeaders };
}
