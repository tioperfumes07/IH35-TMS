import Fastify from "fastify";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { registerResponseCompression } from "../response-compression.js";

const bigRows = Array.from({ length: 5000 }, (_, i) => ({ id: i, name: `ITEM ${i} EDP 100ML`, cents: i * 7 }));

async function buildApp() {
  const app = Fastify({ logger: false });
  await registerResponseCompression(app);
  app.get("/big", async () => ({ rows: bigRows }));
  app.get("/small", async () => ({ ok: true }));
  app.get("/sse", async (_req, reply) => {
    reply.raw.writeHead(200, { "Content-Type": "text/event-stream" });
    reply.raw.write("data: 1\n\n");
    reply.raw.end();
    return reply;
  });
  await app.ready();
  return app;
}

describe("registerResponseCompression", () => {
  it("brotli-compresses a large JSON body and it decodes back to the exact same JSON", async () => {
    const app = await buildApp();
    const res = await app.inject({ method: "GET", url: "/big", headers: { "accept-encoding": "br, gzip" } });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-encoding"]).toBe("br");
    const raw = JSON.stringify({ rows: bigRows });
    expect(res.rawPayload.length).toBeLessThan(raw.length / 5);
    expect(JSON.parse(brotliDecompressSync(res.rawPayload).toString())).toEqual({ rows: bigRows });
    await app.close();
  });

  it("falls back to gzip when the client offers only gzip (what Cloudflare sends to the origin)", async () => {
    const app = await buildApp();
    const res = await app.inject({ method: "GET", url: "/big", headers: { "accept-encoding": "gzip" } });
    expect(res.headers["content-encoding"]).toBe("gzip");
    expect(JSON.parse(gunzipSync(res.rawPayload).toString())).toEqual({ rows: bigRows });
    await app.close();
  });

  it("sends identity when the client accepts no encoding, and leaves bodies under 1 KB alone", async () => {
    const app = await buildApp();
    const plain = await app.inject({ method: "GET", url: "/big", headers: { "accept-encoding": "identity" } });
    expect(plain.headers["content-encoding"]).toBeUndefined();
    expect(plain.json()).toEqual({ rows: bigRows });
    const small = await app.inject({ method: "GET", url: "/small", headers: { "accept-encoding": "br, gzip" } });
    expect(small.headers["content-encoding"]).toBeUndefined();
    expect(small.json()).toEqual({ ok: true });
    await app.close();
  });

  it("never touches a raw server-sent-event stream", async () => {
    const app = await buildApp();
    const res = await app.inject({ method: "GET", url: "/sse", headers: { "accept-encoding": "br, gzip" } });
    expect(res.headers["content-encoding"]).toBeUndefined();
    expect(res.payload).toBe("data: 1\n\n");
    await app.close();
  });
});
