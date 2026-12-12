export function streamStudyResponse(
  generate: (send: (chunk: string) => void) => Promise<unknown>,
): Response {
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    cancel() {
      cancelled = true;
    },
    async start(controller) {
      const encoder = new TextEncoder();
      function emit(event: object) {
        if (!cancelled) controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      }

      try {
        emit({ type: "started" });
        const payload = await generate((chunk) => emit({ type: "delta", chunk }));
        emit({ type: "done", payload });
      } catch {
        emit({ type: "error", message: "Unable to generate a response right now." });
      } finally {
        if (!cancelled) controller.close();
      }
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
