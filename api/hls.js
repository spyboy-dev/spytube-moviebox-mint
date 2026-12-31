// SPYTube NxSha HLS proxy for Vercel.
//
// NxSha HLS hosts (catflix/loa workers.dev, itsnitrox) require
// Origin/Referer nxsha.space and reject both the spytube.in
// browser origin and Cloudflare Worker subrequests, so the edge
// play-proxy 403s every exact NxSha tap. This function runs on
// non-Cloudflare egress, fetches playlist/variant/audio/segments
// with the nxsha Origin, rewrites playlist URLs back to itself,
// and streams segments to the visitor. Allowlisted hosts only.

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

const ALLOWED_ORIGINS = new Set([
  "https://spytube.in",
  "https://www.spytube.in",
]);

// NxSha server hosts seen in sealed extraction rows.
const ALLOWED_HOST =
  /(^|\.)(alessiorizzo0127\.workers\.dev|itsnitrox\.tech|finepulfe\.xyz|fastcloudora\.online|shedv455ess\.com|luixa456deb\.com|homechefrecipes\.sbs|hdplay4u\.(tv|net)|streamflixserver\.site)$/i;

function corsHeaders(req) {
  const origin = req.headers.get("origin") || "";
  const allow = ALLOWED_ORIGINS.has(origin) ? origin : "https://spytube.in";
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Methods": "GET,HEAD,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type,Range",
    "Access-Control-Expose-Headers":
      "Content-Length,Content-Range,Accept-Ranges,Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

function rewritePlaylist(text, baseUrl, selfBase) {
  const prox = (u) => {
    try {
      return selfBase + encodeURIComponent(new URL(u, baseUrl).href);
    } catch (_) {
      return u;
    }
  };
  return text
    .split(/\r?\n/)
    .map((line) => {
      const t = line.trim();
      if (!t) return line;
      if (t.startsWith("#")) {
        return line.replace(/URI="([^"]+)"/g, (_, u) => `URI="${prox(u)}"`);
      }
      return prox(t);
    })
    .join("\n");
}

async function handle(req) {
  const url = new URL(req.url);
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(req) });
  }
  if (!["GET", "HEAD"].includes(req.method)) {
    return new Response("method not allowed", {
      status: 405,
      headers: corsHeaders(req),
    });
  }
  const target = url.searchParams.get("url") || "";
  let parsed;
  try {
    parsed = new URL(target);
  } catch (_) {
    return new Response(JSON.stringify({ ok: false, error: "bad url" }), {
      status: 400,
      headers: { ...corsHeaders(req), "Content-Type": "application/json" },
    });
  }
  if (!/^https?:$/.test(parsed.protocol) || !ALLOWED_HOST.test(parsed.hostname)) {
    return new Response(JSON.stringify({ ok: false, error: "host not allowed" }), {
      status: 403,
      headers: { ...corsHeaders(req), "Content-Type": "application/json" },
    });
  }

  const headers = {
    "User-Agent": USER_AGENT,
    Origin: "https://nxsha.space",
    Referer: "https://nxsha.space/",
    Accept: "*/*",
  };
  const range = req.headers.get("range");
  if (range) headers.Range = range;

  let upstream;
  try {
    upstream = await fetch(parsed.href, {
      method: req.method,
      headers,
      redirect: "follow",
      signal: AbortSignal.timeout(30000),
    });
  } catch (e) {
    return new Response(
      JSON.stringify({ ok: false, error: "upstream fetch failed", detail: String(e && e.message || e).slice(0, 120) }),
      { status: 502, headers: { ...corsHeaders(req), "Content-Type": "application/json" } },
    );
  }

  const ct = upstream.headers.get("content-type") || "";
  const looksPlaylist =
    /mpegurl/i.test(ct) || /\.m3u8(\?|$)|master\.txt(\?|$)/i.test(parsed.pathname + parsed.search);

  if (looksPlaylist && upstream.ok && req.method === "GET") {
    const text = await upstream.text();
    if (text.startsWith("#EXTM3U")) {
      const selfBase = `${url.origin}/api/hls?url=`;
      return new Response(rewritePlaylist(text, parsed.href, selfBase), {
        status: 200,
        headers: {
          ...corsHeaders(req),
          "Content-Type": "application/vnd.apple.mpegurl",
          "Cache-Control": "no-store",
          "x-spy-relay": "vercel-nxsha-hls",
        },
      });
    }
    return new Response(text, {
      status: upstream.status,
      headers: { ...corsHeaders(req), "Content-Type": ct || "text/plain" },
    });
  }

  const out = { ...corsHeaders(req), "x-spy-relay": "vercel-nxsha-hls" };
  for (const h of ["content-type", "content-length", "content-range", "accept-ranges"]) {
    const v = upstream.headers.get(h);
    if (v) out[h] = v;
  }
  if (!out["content-type"]) out["content-type"] = "video/mp2t";
  return new Response(req.method === "HEAD" ? null : upstream.body, {
    status: upstream.status,
    headers: out,
  });
}

// Vercel Node function adapter (also runnable under plain Node).
export default async function vercelHandler(req, res) {
  const proto = req.headers["x-forwarded-proto"] || "https";
  const host = req.headers.host || "localhost";
  const request = new Request(`${proto}://${host}${req.url}`, {
    method: req.method,
    headers: req.headers,
  });
  const response = await handle(request);
  res.statusCode = response.status;
  response.headers.forEach((v, k) => res.setHeader(k, v));
  if (!response.body) { res.end(); return; }
  const reader = response.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!res.write(Buffer.from(value))) await new Promise((r) => res.once("drain", r));
    }
  } catch (_) { /* client disconnect */ }
  res.end();
}
export { handle };
