import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { Readable } from "node:stream";

import { generateWithCustomProviderStream } from "@/lib/ai/providers/custom";
import { publicHttps, readLimited } from "@/lib/server/public-https";

jest.mock("node:dns/promises");
jest.mock("node:https");

it("rejects private DNS answers before opening a connection", async () => {
  jest.mocked(lookup).mockResolvedValueOnce({ address: "10.0.0.1", family: 4 });
  await expect(publicHttps(new URL("https://example.test"), {
    signal: AbortSignal.timeout(1_000), headers: {},
  })).rejects.toThrow("public HTTPS");
  expect(request).not.toHaveBeenCalled();
});

it("bounds the downloaded bytes even without a content-length header", async () => {
  await expect(readLimited(new Response("abcd"), 3)).rejects.toThrow("size limit");
  expect((await readLimited(new Response("abcd"), 4)).toString()).toBe("abcd");
});

it("streams a custom answer through the checked address including its last unterminated event", async () => {
  const address = { address: "8.8.8.8", family: 4 };
  jest.mocked(lookup).mockResolvedValueOnce(address);
  const req = { on: jest.fn(), end: jest.fn() };
  const pinned = jest.fn();
  jest.mocked(request).mockImplementationOnce((url, options, receive) => {
    expect(url.toString()).toBe("https://example.test/v1/chat/completions");
    options.lookup?.("example.test", { family: 4 }, pinned);
    const body = Readable.from([
      Buffer.from('data: {"choices":[{"delta":{"content":"a"}}]}\n'),
      Buffer.from('data: {"choices":[{"delta":{"content":"b"}}]}'),
    ]);
    receive?.(Object.assign(body, { statusCode: 200 }) as import("node:http").IncomingMessage);
    return req as unknown as import("node:http").ClientRequest;
  });
  const chunks: string[] = [];
  const result = await generateWithCustomProviderStream("question", {
    modelName: "test", baseUrl: "https://example.test/v1/", apiKey: "test-only",
  }, (value) => chunks.push(value));
  expect(pinned).toHaveBeenCalledWith(null, address.address, address.family);
  expect(result).toBe("ab");
  expect(chunks).toEqual(["a", "b"]);
});
