import { useState } from "react";

import { requestStudy, type ExamModeApiResponse, type StudyContext } from "@/components/hooks/study-types";

export function useExamMode(context: StudyContext): {
  exam: ExamModeApiResponse | null;
  loading: boolean;
  error: string;
  generate: () => Promise<void>;
} {
  const [exam, setExam] = useState<ExamModeApiResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function generate() {
    if (loading) return;
    setLoading(true);
    setError("");
    try {
      const data = await requestStudy<ExamModeApiResponse>(context, "exam-mode", {
        studyMode: "exam_mode", userIntent: "generate likely exam questions",
      });
      if (!data.likelyQuestions?.length) {
        throw new Error("No exam questions available");
      }
      // The model's estimate is not a quiz attempt.
      setExam(data);
    } catch {
      setError("We couldn’t generate exam questions. Check your sources and try again.");
    } finally {
      setLoading(false);
    }
  }

  return { exam, loading, error, generate };
}
