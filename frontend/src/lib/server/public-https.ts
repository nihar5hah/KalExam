import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { BlockList } from "node:net";
import { Readable } from "node:stream";

const reserved = new BlockList();
for (const subnet of [
  "0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16",
  "172.16.0.0/12", "192.0.0.0/24", "192.0.2.0/24", "192.88.99.0/24", "192.168.0.0/16",
  "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24", "224.0.0.0/3",
]) {
  const [address, prefix] = subnet.split("/");
  reserved.addSubnet(address, Number(prefix));
}
reserved.addSubnet("2001::", 23, "ipv6");
reserved.addSubnet("2001:db8::", 32, "ipv6");
reserved.addSubnet("2002::", 16, "ipv6");
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");

export async function publicHttps(
  url: URL,
  options: { headers: Record<string, string>; body?: string; signal: AbortSignal },
): Promise<Response> {
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new Error("A public HTTPS address is required.");
  }

  const host = url.hostname.replace(/^\[|\]$/g, "");
  const { address, family } = await lookup(host);
  if (reserved.check(address, family === 6 ? "ipv6" : "ipv4") ||
      (family === 6 && !globalV6.check(address, "ipv6"))) {
    throw new Error("A public HTTPS address is required.");
  }

  return new Promise((resolve, reject) => {
    const req = request(url, {
      method: options.body ? "POST" : "GET",
      headers: options.headers,
      signal: options.signal,
      // Use the checked address for this connection while preserving TLS host verification.
      agent: false,
      family,
      lookup: (_, __, callback) => callback(null, address, family),
    }, (response) => {
      const status = response.statusCode ?? 502;
      if (status < 200 || status >= 300 || status === 204 || status === 205) {
        response.destroy();
        const location = response.headers.location;
        resolve(new Response(null, { status, headers: location ? { location } : {} }));
        return;
      }
      resolve(new Response(Readable.toWeb(response) as ReadableStream<Uint8Array>, { status }));
    });
    req.on("error", reject);
    req.end(options.body);
  });
}

export async function readLimited(response: Response, limit: number): Promise<Buffer> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("No response body.");
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new Error("Source exceeds the size limit.");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks, size);
}
