import { Readable } from "node:stream";
import JSZip from "jszip";

import { readLimited } from "@/lib/server/public-https";

function decodeXmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

export async function parsePptx(buffer: Buffer): Promise<string> {
  const zip = await JSZip.loadAsync(buffer);
  const slideFiles = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  const slidesText: string[] = [];
  let remainingBytes = 64 * 1024 * 1024;
  for (const name of slideFiles) {
    const slide = zip.file(name);
    if (!slide) continue;
    const stream = new Readable().wrap(slide.nodeStream());
    const data = await readLimited(new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>), remainingBytes);
    remainingBytes -= data.byteLength;
    const textParts = Array.from(data.toString("utf8").matchAll(/<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/g))
      .map((match) => decodeXmlEntities(match[1]).trim());
    slidesText.push(textParts.filter(Boolean).join(" "));
  }
  return slidesText.filter(Boolean).join("\n");
}
