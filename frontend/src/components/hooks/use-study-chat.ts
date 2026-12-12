import { useEffect, useRef, useState } from "react";

import {
  STUDY_CACHE_SCHEMA_VERSION,
  recordStudyCacheHit,
  requestStudy,
  type ChatMessage,
  type QuickActionKey,
  type StudyContext,
  type TopicAskApiResponse,
} from "@/components/hooks/study-types";
import { getChatCacheFromSession, saveChatCacheToSession } from "@/lib/firestore/study-sessions";

export function useStudyChat(context: StudyContext, signature: string): {
  messages: ChatMessage[];
  asking: boolean;
  error: string;
  ask: (question: string, action?: QuickActionKey) => Promise<boolean>;
} {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  async function ask(input: string, action?: QuickActionKey) {
    const question = input.trim();
    if (!question || pending.current) return false;
    const { uid, strategyId, hasSession, topic } = context;
    const controller = new AbortController();
    const { signal } = controller;
    pending.current = controller;
    const history = messages.slice(-6).map(({ role, content }) => ({ role, content }));
    const user: ChatMessage = { id: crypto.randomUUID(), role: "user", content: question };
    const assistant: ChatMessage = { id: crypto.randomUUID(), role: "assistant", content: "" };
    const turns = [...messages, user];
    setAsking(true);
    setError("");
    setMessages(turns);

    try {
      const key = JSON.stringify([topic, action, history, question]);
      let cached = null;
      if (hasSession) {
        try {
          cached = await getChatCacheFromSession(uid, strategyId, key, signature, STUDY_CACHE_SCHEMA_VERSION);
        } catch {
          // A cache miss or read failure can still be answered by the tutor.
        }
      }
      if (signal.aborted) return false;
      if (cached) {
        setMessages([...turns, {
          ...assistant, content: cached.answer, confidence: cached.confidence,
          citations: cached.citations as ChatMessage["citations"], usedVideoContext: cached.usedVideoContext,
        }]);
        recordStudyCacheHit(context, "chat_follow_up", cached.model);
        return true;
      }
      let text = "";
      const data = await requestStudy<TopicAskApiResponse>(context, "ask", {
        question, history, studyMode: action ? "quick_action" : "chat", userIntent: action ?? question,
      }, signal, (chunk) => {
        text += chunk;
        setMessages([...turns, { ...assistant, content: text }]);
      });
      if (!data.answer?.trim()) throw new Error("Missing answer");
      setMessages([...turns, {
        ...assistant, content: data.answer, confidence: data.confidence,
        citations: data.citations, usedVideoContext: data.usedVideoContext,
      }]);
      if (hasSession && !data.routingMeta?.fallbackTriggered) {
        void saveChatCacheToSession(uid, strategyId, key, {
          signature, schemaVersion: STUDY_CACHE_SCHEMA_VERSION,
          model: data.routingMeta?.modelUsed ?? context.model.modelType,
          answer: data.answer, confidence: data.confidence, usedVideoContext: data.usedVideoContext,
          citations: data.citations ?? [],
        });
      }
      return true;
    } catch {
      setMessages(messages);
      setError("We couldn’t get an answer. Send your question again.");
      return false;
    } finally {
      pending.current = null;
      setAsking(false);
    }
  }

  return { messages, asking, error, ask };
}
