"use client";

import { ArrowUp, LoaderCircle, MessagesSquare, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { MarkdownRenderer } from "@/components/MarkdownRenderer";
import type { QuickActionKey, StudyContext } from "@/components/hooks/study-types";
import { useAutoResizeTextarea } from "@/components/hooks/use-auto-resize-textarea";
import { quickActions } from "@/components/hooks/use-quick-actions";
import { useStudyChat } from "@/components/hooks/use-study-chat";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function StudyChatPanel({ context, signature, open }: {
  context: StudyContext;
  signature: string;
  open: boolean;
}): React.JSX.Element {
  const { messages, asking, error, ask } = useStudyChat(context, signature);
  const [draft, setDraft] = useState("");
  const { textareaRef, adjustHeight } = useAutoResizeTextarea({ minHeight: 44, maxHeight: 148 });
  const list = useRef<HTMLDivElement>(null);
  const follow = useRef(true);

  useEffect(() => {
    const node = list.current;
    if (node && follow.current) node.scrollTop = node.scrollHeight;
  }, [messages, asking, open]);

  async function send(action?: QuickActionKey) {
    const question = action ? quickActions[action].prompt : draft.trim();
    if (!question || asking) return;
    if (!action) {
      setDraft("");
      adjustHeight(true);
    }
    follow.current = true;
    textareaRef.current?.focus({ preventScroll: true });
    const success = await ask(question, action);
    if (!success) setDraft((current) => current || question);
  }

  return (
    <aside className={cn(
      "min-h-0 min-w-0 flex-1 flex-col border-white/10 lg:flex lg:w-[34%] lg:max-w-[420px] lg:flex-none lg:rounded-2xl lg:border lg:bg-[#141414]",
      open ? "flex" : "hidden",
    )} aria-label="Study assistant">
      <h2 className="hidden items-center gap-2 border-b border-white/10 p-5 text-base font-semibold lg:flex">
        <MessagesSquare className="size-5 text-orange-400" /> Study assistant
      </h2>
      <div ref={list} role="log" aria-label="Conversation" aria-busy={asking}
        onScroll={(event) => {
          const { scrollTop, clientHeight, scrollHeight } = event.currentTarget;
          follow.current = scrollHeight - clientHeight - scrollTop < 64;
        }}
        className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain p-4 text-sm leading-6 lg:p-5">
        {!messages.length && (
          <div className="pt-2">
            <Sparkles className="mb-3 size-6 text-orange-400" />
            <p className="text-lg font-semibold tracking-tight">What’s unclear?</p>
            <p className="mt-1 text-neutral-400">Ask about {context.topic} or try a prompt using your active sources.</p>
            <div className="mt-5 flex flex-wrap gap-2">
              {(Object.keys(quickActions) as QuickActionKey[]).map((key) => (
                <button key={key} type="button" onClick={() => void send(key)} disabled={asking}
                  className="rounded-full border border-white/15 px-3 py-1.5 text-sm text-neutral-200 hover:border-orange-400/60 hover:bg-orange-400/5">
                  {quickActions[key].title}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((message) => message.role === "user" ? (
          <p key={message.id} className="ml-auto w-fit max-w-[90%] rounded-2xl rounded-br-sm bg-white/10 px-4 py-2.5 whitespace-pre-wrap">
            {message.content}
          </p>
        ) : (
          <div key={message.id}>
            <MarkdownRenderer content={message.content} />
            {message.citations?.length ? (
              <details className="mt-2 text-xs leading-5 text-neutral-400">
                <summary className="cursor-pointer hover:text-white">Sources ({message.citations.length})</summary>
                {message.citations.map((item, i) => (
                  <p key={i}>{item.sourceType} · {item.sourceName} {item.sourceYear}</p>
                ))}
              </details>
            ) : null}
            {message.usedVideoContext && <p className="text-xs text-orange-300">Includes video context</p>}
          </div>
        ))}
        {asking && messages.at(-1)?.role !== "assistant" && (
          <p className="flex items-center gap-2 text-neutral-400" role="status">
            <LoaderCircle className="size-4 animate-spin" /> Reading your sources…
          </p>
        )}
      </div>
      <form className="space-y-2 p-3 pt-0 lg:p-4 lg:pt-0" onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}>
        {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
        {messages.length > 0 && (
          <details className="text-xs text-neutral-400">
            <summary className="cursor-pointer hover:text-white">Quick prompts</summary>
            <div className="flex flex-wrap gap-x-4 gap-y-2 pt-2">
              {(Object.keys(quickActions) as QuickActionKey[]).map((key) => (
                <button key={key} type="button" disabled={asking} onClick={() => void send(key)}
                  className="text-orange-300 hover:underline">{quickActions[key].title}</button>
              ))}
            </div>
          </details>
        )}
        <div className="flex items-end gap-1 rounded-2xl border border-white/15 bg-[#090909] p-1 focus-within:border-orange-400">
          <textarea ref={textareaRef} rows={1} aria-label="Ask about this topic" placeholder="Ask about this topic…"
            className="min-h-11 min-w-0 flex-1 resize-none px-3 py-2.5 text-base leading-6 outline-none placeholder:text-neutral-500 lg:text-sm"
            value={draft} onChange={(event) => { setDraft(event.target.value); adjustHeight(); }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void send();
              }
            }}
          />
          <Button type="submit" size="icon" disabled={asking || !draft.trim()} aria-label="Send question"
            className="m-1 rounded-xl bg-orange-400 text-black hover:bg-orange-300">
            {asking ? <LoaderCircle className="animate-spin" /> : <ArrowUp />}
          </Button>
        </div>
      </form>
    </aside>
  );
}
