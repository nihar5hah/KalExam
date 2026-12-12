import type { QuickActionKey } from "@/components/hooks/study-types";

export const quickActions: Record<QuickActionKey, { title: string; prompt: string }> = {
  explainSimply: { title: "Explain simply", prompt: "Explain this topic in simple revision notes." },
  example: { title: "Give an example", prompt: "Show me a short worked example for this topic." },
  difference: { title: "Compare concepts", prompt: "What is the most important difference between the key concepts in this topic?" },
  examQuestion: { title: "Exam question", prompt: "Give me a likely exam question with an ideal answer outline." },
};
