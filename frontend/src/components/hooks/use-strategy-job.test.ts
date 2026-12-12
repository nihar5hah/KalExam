import React from "react";
import { renderToString } from "react-dom/server";

import { useStrategyJob } from "@/components/hooks/use-strategy-job";

function reply(value: unknown): Response {
  return { ok: true, json: async () => value } as Response;
}

describe("strategy polling", () => {
  const cleanup: Array<() => void> = [];
  const getIdToken = async () => "test";
  const onComplete = jest.fn();
  const onFailed = jest.fn();
  const complete = {
    id: "job-1", status: "complete", stage: "complete",
    strategy: { chapters: [{ chapterNumber: 1 }], topics: [{ slug: "topic" }] },
  };

  function Probe() {
    useStrategyJob({ jobId: "job-1", getIdToken, onComplete, onFailed });
    return null;
  }

  beforeEach(() => {
    jest.useFakeTimers();
    // Run the hook's effects in the Node test environment without a DOM.
    jest.spyOn(React, "useEffect").mockImplementation((effect) => {
      queueMicrotask(() => {
        const dispose = effect();
        if (dispose) cleanup.push(dispose);
      });
    });
  });

  afterEach(() => {
    cleanup.splice(0).forEach((dispose) => dispose());
    jest.restoreAllMocks();
    jest.clearAllMocks();
    jest.useRealTimers();
  });

  it("stops after the first response if the job has already finished", async () => {
    const fetchStatus = jest.spyOn(global, "fetch").mockImplementation(async () => reply({
      job: complete,
    }));
    renderToString(React.createElement(Probe));
    jest.runAllTicks();
    await jest.advanceTimersByTimeAsync(5_000);
    expect(fetchStatus).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it("does not overlap slow requests or continue after unmount", async () => {
    const fetchStatus = jest.spyOn(global, "fetch").mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 2_000));
      return reply({ job: { id: "job-1", status: "running", stage: "queued", progress: 35 } });
    });
    renderToString(React.createElement(Probe));
    jest.runAllTicks();
    await jest.advanceTimersByTimeAsync(4_500);
    cleanup.splice(0).forEach((dispose) => dispose());
    await jest.advanceTimersByTimeAsync(5_000);
    expect(fetchStatus).toHaveBeenCalledTimes(2);
    expect(onComplete).not.toHaveBeenCalled();
  });

  it("keeps the job after a network failure and retries before giving up", async () => {
    const fetchStatus = jest.spyOn(global, "fetch").mockRejectedValue(new Error("offline"));
    renderToString(React.createElement(Probe));
    jest.runAllTicks();
    await jest.advanceTimersByTimeAsync(30_000);
    expect(fetchStatus).toHaveBeenCalledTimes(5);
    expect(onFailed).toHaveBeenCalledWith(expect.any(String), false);
    expect(onComplete).not.toHaveBeenCalled();
  });

  it("does not save an empty plan or wait for a terminal failure to time out", async () => {
    const fetchStatus = jest.spyOn(global, "fetch").mockResolvedValue(reply({
      job: { ...complete, strategy: { chapters: [], topics: [] } },
    }));
    renderToString(React.createElement(Probe));
    jest.runAllTicks();
    await jest.advanceTimersByTimeAsync(5_000);
    expect(fetchStatus).toHaveBeenCalledTimes(1);
    expect(onFailed).toHaveBeenCalledWith(expect.any(String), true);
    expect(onComplete).not.toHaveBeenCalled();
  });
});
