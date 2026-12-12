"use client";

import { FileText, Globe, LoaderCircle, Plus, Trash2, Youtube } from "lucide-react";
import { useState } from "react";

import type { StudySources } from "@/components/hooks/use-study-sources";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function StudySourcesCard({ state }: { state: StudySources }): React.JSX.Element {
  const [input, setInput] = useState("");
  const [removing, setRemoving] = useState<string | null>(null);
  const { sources, busy, error, retry, add, remove, toggle } = state;

  return (
    <section className="space-y-5">
      <div>
        <h2 className="text-lg font-semibold tracking-tight">Study sources</h2>
        <p className="mt-1 text-sm leading-6 text-neutral-400">
          Changes apply to every topic in this plan. Updating sources refreshes these notes and clears the current chat.
        </p>
      </div>
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      {retry ? (
        <Button type="button" onClick={retry} disabled={busy} variant="outline">
          {busy ? "Indexing files…" : "Retry indexing"}
        </Button>
      ) : (
        <form onSubmit={async (event) => {
          event.preventDefault();
          if (await add(input)) setInput("");
        }} className="flex flex-col items-start gap-2 sm:flex-row">
          <textarea className="min-h-11 w-full min-w-0 flex-1 resize-y rounded-xl border border-white/15 bg-[#141414] px-3 py-2 text-base leading-6 placeholder:text-neutral-500 sm:text-sm"
            value={input} onChange={(event) => setInput(event.target.value)} aria-label="Website, YouTube link or text note"
            placeholder="Paste a website, YouTube link or text note" rows={1} disabled={busy} required />
          <Button disabled={busy || !input.trim()} type="submit" className="h-11 rounded-xl bg-orange-400 text-black hover:bg-orange-300">
            {busy ? <LoaderCircle className="animate-spin" /> : <Plus />} Add source
          </Button>
        </form>
      )}
      {!!sources.length && (
        <ul className="divide-y divide-white/10 rounded-2xl border border-white/10 bg-[#141414]">
          {sources.map((source) => {
            const Icon = source.type === "youtube" ? Youtube : source.type === "url" ? Globe : FileText;
            return (
              <li className="px-4 py-4 sm:px-5" key={source.id}>
                <div className="flex items-center gap-3">
                  <Icon className="hidden size-5 shrink-0 text-neutral-400 sm:block" />
                  <div className="min-w-0 flex-1">
                    <h3 className="text-sm font-medium">{source.title}</h3>
                    <p className="mt-1 text-xs leading-5 text-neutral-400">
                      {source.type.toUpperCase()} · {source.status === "error" ? "Failed to index" :
                        source.status === "processing" ? "Indexing" : source.enabled ? "Active" : "Off"}
                      {source.type === "youtube" && source.status === "indexed" &&
                        (source.aiGeneratedTranscript || source.transcriptSource === "ai-reconstructed"
                          ? " · AI notes from metadata" : " · Captions")}
                      {source.translatedToEnglish && " · Translated to English"}
                    </p>
                  </div>
                  <button role="switch" type="button" aria-checked={source.enabled} aria-label={`Use ${source.title}`}
                    disabled={busy || source.status !== "indexed"} onClick={() => void toggle(source)}
                    className="group flex min-h-11 items-center disabled:opacity-50">
                    <span className={cn("flex h-6 w-10 items-center rounded-full p-1", source.enabled ? "bg-orange-400" : "bg-neutral-600")}>
                      <span className={cn("size-4 rounded-full bg-white transition-transform", source.enabled && "translate-x-4 bg-black")} />
                    </span>
                  </button>
                  <Button type="button" variant="ghost" size="icon" aria-label={`Remove ${source.title}`} disabled={busy}
                    className="text-neutral-400 hover:text-red-300" onClick={() => setRemoving(source.id)}>
                    <Trash2 />
                  </Button>
                </div>
                {removing === source.id && (
                  <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-red-400/5 px-3 py-2">
                    <p className="mr-auto text-sm text-red-200">Remove this source from the entire plan?</p>
                    <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => setRemoving(null)}>Cancel</Button>
                    <Button type="button" size="sm" className="bg-red-300 text-black hover:bg-red-200" disabled={busy}
                      onClick={async () => { await remove(source); setRemoving(null); }}>Remove</Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {!retry && !sources.length && <p className="text-sm text-neutral-400">Add a source above to start studying.</p>}
    </section>
  );
}
