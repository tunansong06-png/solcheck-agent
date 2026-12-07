/**
 * SolCheck Agent — Open Agentic Web Browser Runtime (MVP Profile 0.3)
 * Loads ./agent-manifest.json and ./solcheck_agent.network.json in the browser,
 * routes natural-language queries across specialist agents, optionally calls a
 * visitor-configured BYOK OpenAI-compatible LLM router (stored strictly in
 * sessionStorage; never sent to any site backend), and supports cross-origin
 * peer manifest discovery.
 */

(() => {
  const SESSION_KEY = "solcheck_oaw_byok_v1";

  function loadByokConfig() {
    try {
      const raw = sessionStorage.getItem(SESSION_KEY);
      if (raw) return JSON.parse(raw);
    } catch {}
    return { baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini", apiKey: "" };
  }

  function saveByokConfig(cfg) {
    try {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(cfg));
    } catch {}
  }

  async function loadSpec() {
    const [manifestRes, networkRes] = await Promise.all([
      fetch("./agent-manifest.json"),
      fetch("./solcheck_agent.network.json")
    ]);
    if (!manifestRes.ok || !networkRes.ok) {
      throw new Error("Could not load Open Agentic Web manifest or network JSON.");
    }
    return {
      manifest: await manifestRes.json(),
      network: await networkRes.json()
    };
  }

  function routeQuery(query) {
    const q = String(query || "").trim();
    const low = q.toLowerCase();
    if (/new\s*pool|scout|launch|fresh|screen|rug/i.test(low)) {
      return { agent: "new_pool_scout_agent", mode: "scout", token: null };
    }
    if (/why|move|pump|dump|catalyst|trending|mover/i.test(low)) {
      const ticker = q.match(/\b(JUP|BONK|RAY|WIF|JTO|PYTH|USDC)\b/i)?.[1]?.toUpperCase() || "top_mover";
      return { agent: "catalyst_attribution_agent", mode: "mover", token: ticker };
    }
    const mint = q.match(/\b[1-9A-HJ-NP-Za-km-z]{32,44}\b/)?.[0];
    const ticker = q.match(/\b(JUP|BONK|RAY|WIF|JTO|PYTH|USDC)\b/i)?.[1]?.toUpperCase();
    return { agent: "due_diligence_agent", mode: "dd", token: mint || ticker || "JUP" };
  }

  async function synthesizeWithByok(query, groundedContext, cfg) {
    if (!cfg || !cfg.apiKey || !cfg.baseUrl) return null;
    const endpoint = `${cfg.baseUrl.replace(/\/+$/, "")}/chat/completions`;
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cfg.apiKey}`
      },
      body: JSON.stringify({
        model: cfg.model || "gpt-4o-mini",
        temperature: 0.1,
        messages: [
          {
            role: "system",
            content:
              "You are solcheck_coordinator running in the visitor's browser under the Open Agentic Web specification. Answer concisely using ONLY the grounded CoinGecko & Solana RPC facts provided below. Preserve every [N] citation and never invent figures."
          },
          {
            role: "user",
            content: `User query: ${query}\n\nGrounded agent report:\n${groundedContext}`
          }
        ]
      })
    });
    if (!res.ok) {
      throw new Error(`BYOK LLM router returned HTTP ${res.status}`);
    }
    const data = await res.json();
    return data?.choices?.[0]?.message?.content || null;
  }

  async function inspectPeerManifest(peerUrl) {
    const clean = String(peerUrl || "").trim();
    if (!/^https:\/\//i.test(clean)) {
      throw new Error("Peer manifest URL must use https://");
    }
    const res = await fetch(clean, { mode: "cors" });
    if (!res.ok) throw new Error(`Peer returned HTTP ${res.status}`);
    const json = await res.json();
    const nets = Array.isArray(json.networks) ? json.networks : [];
    return {
      url: clean,
      brand: json.brand || json.metadata?.name || "Peer Agentic Site",
      networkCount: nets.length,
      networks: nets.map((n) => ({
        name: n.name,
        front_man: n.front_man,
        hocon: n.hocon,
        description: n.description
      })),
      allowed_peers: json.allowed_peers || []
    };
  }

  window.AgenticWebRuntime = {
    version: "0.3",
    loadSpec,
    routeQuery,
    loadByokConfig,
    saveByokConfig,
    synthesizeWithByok,
    inspectPeerManifest
  };
})();
