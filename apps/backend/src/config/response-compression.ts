import compress from "@fastify/compress";
import type { FastifyInstance } from "fastify";
import { constants as zlib } from "node:zlib";

/**
 * Every API response used to leave the server uncompressed: October's Render invoice billed 210 GB of
 * backend egress ($28.20) for what is almost entirely JSON, which shrinks ~8-10x under gzip/brotli
 * (perfume inventory home ≈ 3.2 MB, contacts view ≈ 1.8 MB raw per load).
 *
 * Brotli at quality 4 and gzip at level 6 are the speed/size sweet spot: a few ms per MB of JSON, so
 * the owner's "never slow" rule holds while the bytes on the wire drop. Responses under 1 KB are sent
 * as-is (compressing them costs more than it saves). Server-sent-event routes write straight to
 * reply.raw and never pass through this hook, so live streams keep flushing line by line; the
 * plugin's default type filter also skips text/event-stream and already-compressed types (PDF, images).
 */
export const RESPONSE_COMPRESSION_OPTIONS = {
  global: true,
  threshold: 1024,
  encodings: ["br", "gzip"] as ("br" | "gzip")[],
  brotliOptions: { params: { [zlib.BROTLI_PARAM_QUALITY]: 4 } },
  zlibOptions: { level: 6 },
};

export async function registerResponseCompression(app: FastifyInstance): Promise<void> {
  await app.register(compress, RESPONSE_COMPRESSION_OPTIONS);
}
