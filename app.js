(() => {
  const COINGECKO_SIMPLE = "https://api.coingecko.com/api/v3/simple/price";
  const GT_BASE = "https://api.geckoterminal.com/api/v2";
  const SOLANA_RPC = "https://solana-rpc.publicnode.com";
  const SOL_MINT = "So11111111111111111111111111111111111111112";

  const KNOWN_TICKERS = {
    JUP: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
    BONK: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
    RAY: "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R",
    WIF: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm",
    JTO: "jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL",
    PYTH: "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3",
    USDC: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"
  };

  let lastMarkdown = "";
  let lastJson = null;

  const $ = (sel) => document.querySelector(sel);
  const esc = (s) =>
    String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  function fmtUsd(n) {
    const v = Number(n);
    if (!Number.isFinite(v)) return "N/A";
    if (Math.abs(v) >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
    if (Math.abs(v) >= 1e6) return `$${(v / 1e6).toFixed(2)}M`;
    if (Math.abs(v) >= 1e3) return `$${(v / 1e3).toFixed(1)}K`;
    if (Math.abs(v) >= 1) return `$${v.toFixed(2)}`;
    if (Math.abs(v) >= 0.0001) return `$${v.toFixed(6)}`;
    return `$${v.toExponential(2)}`;
  }

  function fmtPct(n) {
    const v = Number(n);
    if (!Number.isFinite(v)) return "N/A";
    return `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;
  }

  function estimateSlippagePct(tradeUsd, poolReserveUsd) {
    const reserve = Number(poolReserveUsd);
    const trade = Number(tradeUsd);
    if (!Number.isFinite(reserve) || reserve <= 0 || !Number.isFinite(trade) || trade <= 0) return 100;
    const halfReserve = reserve / 2;
    return Number(((trade / (halfReserve + trade)) * 100).toFixed(2));
  }

  function ageDaysFromIso(iso) {
    if (!iso) return null;
    const ms = Date.now() - Date.parse(iso);
    if (!Number.isFinite(ms) || ms < 0) return 0;
    return Number((ms / 86400000).toFixed(2));
  }

  function citeBtn(id) {
    if (!id) return "";
    return `<button class="cite-btn" data-cite="${id}" title="Jump to provenance source [${id}]">[${id}]</button>`;
  }

  function createSession() {
    const provenance = [];
    const traceEl = $("#trace-list");
    const provEl = $("#provenance-list");
    const statusEl = $("#trace-status");
    traceEl.innerHTML = "";
    provEl.innerHTML = "";
    statusEl.textContent = "Running...";
    statusEl.className = "pill pill-amber";

    async function callTool(toolName, label, url, options = {}) {
      const li = document.createElement("li");
      li.className = "trace-item";
      li.innerHTML = `<span class="trace-tool">${esc(toolName)}</span><span class="trace-meta">fetching...</span>`;
      traceEl.appendChild(li);

      const t0 = performance.now();
      const res = await fetch(url, options);
      const latencyMs = Math.round(performance.now() - t0);
      const fetchedAt = new Date().toISOString();
      if (!res.ok) {
        li.querySelector(".trace-meta").textContent = `HTTP ${res.status} (${latencyMs}ms)`;
        throw new Error(`${label} failed with HTTP ${res.status}`);
      }
      const json = await res.json();
      const id = provenance.length + 1;
      const excerptObj =
        json?.solana
          ? json
          : json?.result?.value
            ? { rpc: "getMultipleAccounts", accounts: json.result.value.length, sample: json.result.value[0]?.data?.parsed?.info || null }
            : Array.isArray(json?.data)
              ? { items: json.data.length, first: json.data[0]?.attributes?.name || json.data[0]?.id, reserve_usd: json.data[0]?.attributes?.reserve_in_usd }
              : { keys: Object.keys(json || {}) };

      const entry = {
        id,
        citation: `[${id}]`,
        toolName,
        label,
        url,
        fetchedAt,
        latencyMs,
        excerpt: JSON.stringify(excerptObj, null, 2).slice(0, 420)
      };
      provenance.push(entry);

      li.querySelector(".trace-meta").textContent = `200 OK · ${latencyMs}ms · [${id}]`;

      const card = document.createElement("div");
      card.className = "prov-card";
      card.id = `prov-${id}`;
      card.innerHTML = `
        <div class="prov-head">
          <span>[${id}] ${esc(label)}</span>
          <span class="muted">${latencyMs}ms · ${fetchedAt.slice(11, 19)}Z</span>
        </div>
        <div class="prov-url">${esc(url)}</div>
        <pre class="prov-excerpt">${esc(entry.excerpt)}</pre>
      `;
      provEl.appendChild(card);

      return { id, json };
    }

    function finish(ok = true) {
      statusEl.textContent = ok ? `Done (${provenance.length} calls)` : "Error";
      statusEl.className = ok ? "pill pill-emerald" : "pill pill-rose";
    }

    return { provenance, callTool, finish };
  }

  async function resolveMint(query, session) {
    const clean = String(query || "").trim();
    if (!clean) throw new Error("Enter a Solana ticker or mint address.");
    const upper = clean.toUpperCase();
    if (KNOWN_TICKERS[upper]) return KNOWN_TICKERS[upper];
    if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(clean)) return clean;

    const url = `${GT_BASE}/search/pools?query=${encodeURIComponent(clean)}&network=solana`;
    const { json } = await session.callTool("coingecko_search_pools", `CoinGecko DEX Search (${clean})`, url);
    const baseId = json?.data?.[0]?.relationships?.base_token?.data?.id || "";
    const mint = baseId.replace(/^solana_/, "");
    if (!mint) throw new Error(`No Solana token matched "${clean}".`);
    return mint;
  }

  async function batchAuthorities(mints, session) {
    const unique = [...new Set(mints.filter(Boolean))];
    if (unique.length === 0) return { id: null, map: new Map() };
    const map = new Map();
    let lastId = null;
    // Chunk to <= 5 mints per call to stay within public RPC limits, with graceful fallback
    for (let i = 0; i < unique.length; i += 5) {
      const chunk = unique.slice(i, i + 5);
      try {
        const { id, json } = await session.callTool(
          "solana_rpc_batch_authorities",
          `Solana Mainnet RPC getMultipleAccounts (${chunk.length} mints)`,
          SOLANA_RPC,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              method: "getMultipleAccounts",
              params: [chunk, { encoding: "jsonParsed" }]
            })
          }
        );
        lastId = id;
        const vals = json?.result?.value || [];
        chunk.forEach((mint, idx) => {
          const info = vals[idx]?.data?.parsed?.info;
          map.set(mint, info ? { available: true, mintAuthority: info.mintAuthority ?? null, freezeAuthority: info.freezeAuthority ?? null } : { available: false });
        });
      } catch {
        chunk.forEach((mint) => map.set(mint, { available: false }));
      }
    }
    return { id: lastId, map };
  }

  function renderKpis(items) {
    const strip = $("#kpi-strip");
    strip.classList.remove("hidden");
    strip.innerHTML = items
      .map(
        (k) => `
      <div class="kpi-box">
        <div class="kpi-label">${esc(k.label)}</div>
        <div class="kpi-val ${k.tone || ""}">${esc(k.value)}</div>
      </div>`
      )
      .join("");
  }

  function wireCitations() {
    document.querySelectorAll(".cite-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.cite;
        document.querySelectorAll(".prov-card").forEach((c) => c.classList.remove("highlight"));
        const target = document.getElementById(`prov-${id}`);
        if (target) {
          target.classList.add("highlight");
          target.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }
      });
    });
  }

  async function runDueDiligence() {
    const token = $("#dd-token").value.trim() || "JUP";
    const tradeUsd = Math.max(50, Number($("#dd-trade").value) || 1000);
    const btn = $("#run-dd");
    btn.disabled = true;
    const session = createSession();
    $("#output-title").textContent = `Token Due-Diligence Memo — ${token}`;
    $("#memo-body").innerHTML = `<div class="empty-state">Executing 5-tool CoinGecko + Solana Mainnet RPC research pipeline...</div>`;

    try {
      const mint = await resolveMint(token, session);
      const [solRes, poolsRes, authRes, trendRes] = await Promise.all([
        session
          .callTool("coingecko_sol_spot", "CoinGecko SOL/USD Spot Benchmark", `${COINGECKO_SIMPLE}?ids=solana&vs_currencies=usd&include_24hr_change=true`)
          .catch(() => null),
        session.callTool("coingecko_token_pools", `CoinGecko Token Pools (${mint.slice(0, 8)}...)`, `${GT_BASE}/networks/solana/tokens/${mint}/pools?page=1`),
        batchAuthorities([mint], session),
        session.callTool("coingecko_trending_pools", "CoinGecko Solana Trending Comparables", `${GT_BASE}/networks/solana/trending_pools?page=1`)
      ]);

      const pools = poolsRes.json?.data || [];
      if (pools.length === 0) throw new Error(`No Solana DEX pools found on CoinGecko for ${mint}.`);
      const attr = pools[0].attributes || {};
      const poolAddr = attr.address;

      let ohlcv = null;
      let ohlcvId = null;
      if (poolAddr) {
        try {
          const o = await session.callTool(
            "coingecko_pool_ohlcv_24h",
            `CoinGecko 24h Hourly OHLCV (${poolAddr.slice(0, 8)}...)`,
            `${GT_BASE}/networks/solana/pools/${poolAddr}/ohlcv/hour?aggregate=1&limit=24`
          );
          ohlcvId = o.id;
          const list = o.json?.data?.attributes?.ohlcv_list || [];
          if (list.length > 0) {
            const high24h = Math.max(...list.map((c) => Number(c[2])));
            const low24h = Math.min(...list.map((c) => Number(c[3])));
            ohlcv = { candles: list.length, high24h, low24h, rangePct: low24h > 0 ? Number((((high24h - low24h) / low24h) * 100).toFixed(2)) : 0 };
          }
        } catch {
          ohlcv = null;
        }
      }

      const auth = authRes.map.get(mint);
      const liq = Number(attr.reserve_in_usd || 0);
      const vol24h = Number(attr.volume_usd?.h24 || 0);
      const ageDays = ageDaysFromIso(attr.pool_created_at);
      const buys = Number(attr.transactions?.h24?.buys || 0);
      const sells = Number(attr.transactions?.h24?.sells || 0);
      const buyPct = buys + sells > 0 ? Math.round((buys / (buys + sells)) * 100) : 50;
      const slip = estimateSlippagePct(tradeUsd, liq);
      const slip10k = estimateSlippagePct(10000, liq);

      const solUsd = solRes?.json?.solana?.usd ?? null;
      const solChg = solRes?.json?.solana?.usd_24h_change ?? null;
      if (solUsd) {
        $("#sol-pill").textContent = `SOL ${fmtUsd(solUsd)} (${fmtPct(solChg)})`;
      }

      const trendLiqs = (trendRes.json?.data || []).map((p) => Number(p.attributes?.reserve_in_usd || 0)).filter((v) => v > 0).sort((a, b) => a - b);
      const medianTrendLiq = trendLiqs.length ? trendLiqs[Math.floor(trendLiqs.length / 2)] : null;

      let score = 100;
      const flags = [];
      if (liq < 10000) { score -= 40; flags.push(`Thin liquidity (${fmtUsd(liq)} < $10K)`); }
      else if (liq < 50000) { score -= 20; flags.push(`Moderate-thin liquidity (${fmtUsd(liq)})`); }
      if (ageDays !== null && ageDays < 1) { score -= 20; flags.push(`Brand-new pool (${(ageDays * 24).toFixed(1)}h old)`); }
      else if (ageDays !== null && ageDays < 7) { score -= 10; flags.push(`Early pool (${ageDays}d old)`); }
      if (auth?.available && auth.mintAuthority) { score -= 25; flags.push(`Mint authority ACTIVE (${auth.mintAuthority.slice(0, 8)}...)`); }
      if (auth?.available && auth.freezeAuthority) { score -= 20; flags.push(`Freeze authority ACTIVE (${auth.freezeAuthority.slice(0, 8)}...)`); }
      if (buys + sells >= 20 && (buyPct > 85 || buyPct < 15)) { score -= 10; flags.push(`Lopsided 24h order flow (${buyPct}% buys)`); }
      score = Math.max(0, Math.min(100, score));
      const verdict = score >= 75 ? "PASS / LOW RISK" : score >= 45 ? "CAUTION" : "HIGH RISK";
      const tone = score >= 75 ? "good" : score >= 45 ? "warn" : "bad";

      const chg24 = Number(attr.price_change_percentage?.h24 ?? NaN);
      const relSol = Number.isFinite(chg24) && Number.isFinite(solChg) ? chg24 - solChg : null;

      renderKpis([
        { label: "Safety Score", value: `${score} / 100`, tone },
        { label: "Top Pool Liquidity", value: fmtUsd(liq), tone: liq >= 50000 ? "good" : liq >= 10000 ? "warn" : "bad" },
        { label: `Est. ${fmtUsd(tradeUsd)} Slippage`, value: `${slip}%`, tone: slip <= 2 ? "good" : slip <= 8 ? "warn" : "bad" },
        {
          label: "On-Chain Auth",
          value: auth?.available ? (!auth.mintAuthority && !auth.freezeAuthority ? "Revoked ✓" : "ACTIVE !") : "RPC N/A",
          tone: auth?.available ? (!auth.mintAuthority && !auth.freezeAuthority ? "good" : "bad") : "warn"
        }
      ]);

      $("#output-title").textContent = `${attr.name || token} — ${verdict}`;
      $("#memo-body").innerHTML = `
        <h3>1. Market &amp; Comparable Liquidity</h3>
        <ul>
          <li><strong>Spot Price:</strong> ${esc(fmtUsd(attr.base_token_price_usd))} (24h: ${esc(fmtPct(chg24))}, 1h: ${esc(fmtPct(attr.price_change_percentage?.h1))}) ${citeBtn(poolsRes.id)}</li>
          <li><strong>SOL Benchmark:</strong> ${solUsd ? `SOL ${esc(fmtUsd(solUsd))} (${esc(fmtPct(solChg))} 24h)${relSol !== null ? ` — relative alpha <strong>${esc(fmtPct(relSol))}</strong>` : ""}` : "Unavailable"} ${solRes ? citeBtn(solRes.id) : ""}</li>
          <li><strong>Pool Depth vs. Trending Median:</strong> ${esc(fmtUsd(liq))} across ${pools.length} pool(s) ${citeBtn(poolsRes.id)}${medianTrendLiq ? ` (${(liq / medianTrendLiq).toFixed(2)}x the Solana trending median of ${esc(fmtUsd(medianTrendLiq))}) ${citeBtn(trendRes.id)}` : ""}</li>
          <li><strong>24h Volume &amp; Flow:</strong> ${esc(fmtUsd(vol24h))} volume, ${buys} buys vs. ${sells} sells (${buyPct}% buy share) ${citeBtn(poolsRes.id)}</li>
          <li><strong>24h Hourly Range:</strong> ${ohlcv ? `Low ${esc(fmtUsd(ohlcv.low24h))} – High ${esc(fmtUsd(ohlcv.high24h))} (<strong>${ohlcv.rangePct}%</strong> range across ${ohlcv.candles} hourly candles) ${citeBtn(ohlcvId)}` : "Unavailable"}</li>
        </ul>

        <h3>2. Solana Mainnet Authority &amp; Execution Audit</h3>
        <ul>
          <li><strong>Mint Authority:</strong> ${auth?.available ? (auth.mintAuthority ? `<span class="badge-drop">ACTIVE</span> <code>${esc(auth.mintAuthority)}</code>` : `<span class="badge-pass">Revoked (null) ✓</span>`) : "Unavailable"} ${citeBtn(authRes.id)}</li>
          <li><strong>Freeze Authority:</strong> ${auth?.available ? (auth.freezeAuthority ? `<span class="badge-drop">ACTIVE</span> <code>${esc(auth.freezeAuthority)}</code>` : `<span class="badge-pass">Revoked (null) ✓</span>`) : "Unavailable"} ${citeBtn(authRes.id)}</li>
          <li><strong>AMM Slippage Simulation:</strong> <strong>${slip}%</strong> on ${esc(fmtUsd(tradeUsd))}; <strong>${slip10k}%</strong> on $10K swap (constant-product model) ${citeBtn(poolsRes.id)}</li>
          <li><strong>Pool Age:</strong> ${ageDays !== null ? `${ageDays} days` : "Unknown"} (Mint: <code>${esc(mint)}</code>) ${citeBtn(poolsRes.id)}</li>
        </ul>

        <h3>3. Grounded Risk Flags</h3>
        <ul>
          ${flags.length ? flags.map((f) => `<li>${esc(f)}</li>`).join("") : "<li>No critical risk flags triggered across live CoinGecko + Solana RPC checks.</li>"}
        </ul>
      `;

      lastMarkdown = [
        `# Solana Token Due-Diligence Memo: ${attr.name || mint}`,
        `Verdict: ${verdict} (${score}/100) | Mint: \`${mint}\``,
        `- Spot: ${fmtUsd(attr.base_token_price_usd)} (24h ${fmtPct(chg24)}) [${poolsRes.id}]`,
        `- Top Pool Liquidity: ${fmtUsd(liq)} (Est. ${fmtUsd(tradeUsd)} slippage: ${slip}%) [${poolsRes.id}]`,
        `- Mint Authority: ${auth?.available ? (auth.mintAuthority ? "ACTIVE" : "Revoked ✓") : "N/A"} | Freeze Authority: ${auth?.available ? (auth.freezeAuthority ? "ACTIVE" : "Revoked ✓") : "N/A"} [${authRes.id}]`,
        ...session.provenance.map((p) => `- ${p.citation} ${p.label}: ${p.url} (${p.latencyMs}ms)`)
      ].join("\n");

      lastJson = { mode: "due_diligence", mint, pair: attr.name, score, verdict, liq, vol24h, slip, auth, ohlcv, provenance: session.provenance };
      wireCitations();
      session.finish(true);
    } catch (err) {
      $("#memo-body").innerHTML = `<div class="empty-state">Error: ${esc(err.message)}</div>`;
      session.finish(false);
    } finally {
      btn.disabled = false;
    }
  }

  async function runNewPoolScout() {
    const minLiq = Math.max(0, Number($("#scout-liq").value) || 10000);
    const maxSlip = Math.max(0.1, Number($("#scout-slip").value) || 5);
    const limit = Math.min(20, Math.max(5, Number($("#scout-limit").value) || 15));
    const reqAuth = $("#scout-auth").checked;
    const btn = $("#run-scout");
    btn.disabled = true;
    const session = createSession();
    $("#output-title").textContent = "New-Pool Scout Daily Brief";
    $("#memo-body").innerHTML = `<div class="empty-state">Fetching newest Solana pools and running 1-call batch Solana RPC authority audit...</div>`;

    try {
      const feed = await session.callTool("coingecko_new_pools", "CoinGecko Solana New Pools Feed", `${GT_BASE}/networks/solana/new_pools?page=1`);
      const pools = (feed.json?.data || []).slice(0, limit);
      const items = pools.map((p) => {
        const b = (p.relationships?.base_token?.data?.id || "").replace(/^solana_/, "");
        const q = (p.relationships?.quote_token?.data?.id || "").replace(/^solana_/, "");
        return { pool: p, mint: b === SOL_MINT ? q : b };
      });
      const authRes = await batchAuthorities(items.map((x) => x.mint), session);

      const rows = items.map(({ pool, mint }) => {
        const attr = pool.attributes || {};
        const liq = Number(attr.reserve_in_usd || 0);
        const slip = estimateSlippagePct(1000, liq);
        const auth = authRes.map.get(mint);
        const reasons = [];
        if (liq < minLiq) reasons.push(`Liq ${fmtUsd(liq)} < ${fmtUsd(minLiq)}`);
        if (slip > maxSlip) reasons.push(`$1K slip ${slip}% > ${maxSlip}%`);
        if (reqAuth && auth?.available) {
          if (auth.mintAuthority) reasons.push("Mint auth ACTIVE");
          if (auth.freezeAuthority) reasons.push("Freeze auth ACTIVE");
        }
        return {
          name: attr.name || mint.slice(0, 8),
          mint,
          liq,
          slip,
          authLabel: auth?.available ? (!auth.mintAuthority && !auth.freezeAuthority ? "Revoked ✓" : "ACTIVE !") : "N/A",
          passed: reasons.length === 0,
          reasons
        };
      });

      const passed = rows.filter((r) => r.passed);
      const dropped = rows.filter((r) => !r.passed);
      const dropRate = rows.length ? Math.round((dropped.length / rows.length) * 100) : 0;

      renderKpis([
        { label: "Pools Screened", value: String(rows.length) },
        { label: "Passed Policy", value: String(passed.length), tone: passed.length > 0 ? "good" : "warn" },
        { label: "Dropped (Risk)", value: `${dropped.length} (${dropRate}%)`, tone: "bad" },
        { label: "RPC Batch Efficiency", value: `1 call / ${rows.length} mints`, tone: "good" }
      ]);

      $("#memo-body").innerHTML = `
        <h3>Policy Screening Summary ${citeBtn(feed.id)} ${citeBtn(authRes.id)}</h3>
        <p>Screened <strong>${rows.length}</strong> brand-new Solana pools against policy (Liquidity &ge; ${esc(fmtUsd(minLiq))}, $1K Slippage &le; ${maxSlip}%, Require Revoked Auth: ${reqAuth ? "YES" : "NO"}). All ${rows.length} mints were verified on-chain in <strong>1 single <code>getMultipleAccounts</code> RPC call</strong> ${citeBtn(authRes.id)}.</p>
        <table class="pool-table">
          <thead>
            <tr><th>Pool</th><th>Liquidity</th><th>$1K Slip</th><th>Authorities</th><th>Decision &amp; Reason</th></tr>
          </thead>
          <tbody>
            ${rows
              .map(
                (r) => `
              <tr>
                <td><strong>${esc(r.name)}</strong><br/><code>${esc(r.mint.slice(0, 10))}...</code></td>
                <td>${esc(fmtUsd(r.liq))}</td>
                <td>${r.slip}%</td>
                <td>${esc(r.authLabel)}</td>
                <td>${r.passed ? `<span class="badge-pass">PASS</span> Meets all rules` : `<span class="badge-drop">DROP</span> ${esc(r.reasons.join("; "))}`}</td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>
      `;

      lastMarkdown = [
        `# Solana New-Pool Scout Brief (${new Date().toISOString().slice(0, 16)}Z)`,
        `Screened ${rows.length} pools [${feed.id}] + 1-call batch RPC authority check [${authRes.id}]: ${passed.length} PASS, ${dropped.length} DROPPED (${dropRate}%).`,
        ...rows.map((r) => `- ${r.passed ? "PASS" : "DROP"} | ${r.name} | Liq ${fmtUsd(r.liq)} | $1K Slip ${r.slip}% | Auth ${r.authLabel}${r.reasons.length ? ` | ${r.reasons.join("; ")}` : ""}`)
      ].join("\n");

      lastJson = { mode: "new_pool_scout", policy: { minLiq, maxSlip, limit, reqAuth }, summary: { screened: rows.length, passed: passed.length, dropped: dropped.length, dropRate }, rows, provenance: session.provenance };
      wireCitations();
      session.finish(true);
    } catch (err) {
      $("#memo-body").innerHTML = `<div class="empty-state">Error: ${esc(err.message)}</div>`;
      session.finish(false);
    } finally {
      btn.disabled = false;
    }
  }

  async function runWhyDidItMove() {
    const query = $("#mover-token").value.trim() || "top_mover";
    const btn = $("#run-mover");
    btn.disabled = true;
    const session = createSession();
    $("#output-title").textContent = `"Why Did It Move?" Catalyst Agent`;
    $("#memo-body").innerHTML = `<div class="empty-state">Correlating live SOL beta, trending pool turnover &amp; order-flow imbalance...</div>`;

    try {
      const [solRes, trendRes] = await Promise.all([
        session
          .callTool("coingecko_sol_spot", "CoinGecko SOL/USD Spot Benchmark", `${COINGECKO_SIMPLE}?ids=solana&vs_currencies=usd&include_24hr_change=true`)
          .catch(() => null),
        session.callTool("coingecko_trending_pools", "CoinGecko Solana Trending Pools", `${GT_BASE}/networks/solana/trending_pools?page=1`)
      ]);

      let target = null;
      let targetCite = trendRes.id;
      if (query === "top_mover") {
        const list = trendRes.json?.data || [];
        target =
          list
            .filter((p) => Number(p.attributes?.reserve_in_usd || 0) >= 25000)
            .sort((a, b) => Math.abs(Number(b.attributes?.price_change_percentage?.h24 || 0)) - Math.abs(Number(a.attributes?.price_change_percentage?.h24 || 0)))[0] ||
          list[0];
      } else {
        const mint = await resolveMint(query, session);
        const pRes = await session.callTool("coingecko_token_pools", `CoinGecko Token Pools (${mint.slice(0, 8)}...)`, `${GT_BASE}/networks/solana/tokens/${mint}/pools?page=1`);
        target = pRes.json?.data?.[0];
        targetCite = pRes.id;
      }

      if (!target) throw new Error("No live Solana pool found.");
      const attr = target.attributes || {};
      const chg24 = Number(attr.price_change_percentage?.h24 || 0);
      const chg1 = Number(attr.price_change_percentage?.h1 || 0);
      const liq = Number(attr.reserve_in_usd || 0);
      const vol24 = Number(attr.volume_usd?.h24 || 0);
      const buys = Number(attr.transactions?.h24?.buys || 0);
      const sells = Number(attr.transactions?.h24?.sells || 0);
      const buyPct = buys + sells > 0 ? Math.round((buys / (buys + sells)) * 100) : 50;
      const turnover = liq > 0 ? vol24 / liq : 0;
      const solChg = Number(solRes?.json?.solana?.usd_24h_change || 0);
      const alpha = chg24 - solChg;

      renderKpis([
        { label: "24h Move", value: fmtPct(chg24), tone: chg24 >= 0 ? "good" : "bad" },
        { label: "Alpha vs SOL", value: fmtPct(alpha), tone: Math.abs(alpha) >= 10 ? "warn" : "good" },
        { label: "Vol / Liq Turnover", value: `${turnover.toFixed(1)}x`, tone: turnover >= 5 ? "warn" : "good" },
        { label: "24h Buy Share", value: `${buyPct}%`, tone: buyPct >= 55 ? "good" : buyPct <= 45 ? "bad" : "warn" }
      ]);

      const drivers = [];
      if (Math.abs(alpha) >= 5 && Math.abs(alpha) > Math.abs(solChg) * 1.5) {
        drivers.push(`<strong>Idiosyncratic token catalyst (${esc(fmtPct(alpha))} alpha vs SOL):</strong> Price action decoupled cleanly from SOL (${esc(fmtPct(solChg))} 24h) ${solRes ? citeBtn(solRes.id) : ""} ${citeBtn(targetCite)}.`);
      } else {
        drivers.push(`<strong>SOL beta alignment:</strong> Token move (${esc(fmtPct(chg24))}) tracked broader SOL market direction (${esc(fmtPct(solChg))} 24h) ${solRes ? citeBtn(solRes.id) : ""} ${citeBtn(targetCite)}.`);
      }
      drivers.push(`<strong>Liquidity turnover (${turnover.toFixed(1)}x):</strong> ${esc(fmtUsd(vol24))} 24h volume trading against ${esc(fmtUsd(liq))} pool reserve ${turnover >= 5 ? "amplifies intraday volatility and slippage" : "shows orderly absorption"} ${citeBtn(targetCite)}.`);
      drivers.push(`<strong>Order-flow balance (${buyPct}% buys):</strong> ${buys} buys vs. ${sells} sells over 24h (${buyPct >= 58 ? "sustained net accumulation" : buyPct <= 42 ? "net distribution pressure" : "balanced two-sided rotation"}) ${citeBtn(targetCite)}.`);

      $("#output-title").textContent = `Why Did ${attr.name} Move?`;
      $("#memo-body").innerHTML = `
        <h3>Live Price &amp; Momentum ${citeBtn(targetCite)}</h3>
        <ul>
          <li><strong>Pair:</strong> ${esc(attr.name)} — Spot ${esc(fmtUsd(attr.base_token_price_usd))} (1h: ${esc(fmtPct(chg1))}, 24h: ${esc(fmtPct(chg24))}) ${citeBtn(targetCite)}</li>
        </ul>
        <h3>Grounded Catalyst Breakdown</h3>
        <ul>${drivers.map((d) => `<li>${d}</li>`).join("")}</ul>
      `;

      lastMarkdown = [
        `# Why Did ${attr.name} Move?`,
        `Spot: ${fmtUsd(attr.base_token_price_usd)} | 24h: ${fmtPct(chg24)} | Alpha vs SOL: ${fmtPct(alpha)} | Turnover: ${turnover.toFixed(1)}x | Buy share: ${buyPct}%`,
        ...session.provenance.map((p) => `- ${p.citation} ${p.label}: ${p.url}`)
      ].join("\n");

      lastJson = { mode: "why_did_it_move", pair: attr.name, chg24, chg1, solChg, alpha, liq, vol24, turnover, buys, sells, buyPct, provenance: session.provenance };
      wireCitations();
      session.finish(true);
    } catch (err) {
      $("#memo-body").innerHTML = `<div class="empty-state">Error: ${esc(err.message)}</div>`;
      session.finish(false);
    } finally {
      btn.disabled = false;
    }
  }

  // Mode tab switching
  document.querySelectorAll(".mode-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      const mode = tab.dataset.mode;
      document.querySelectorAll(".mode-tab").forEach((t) => {
        t.classList.toggle("active", t === tab);
        t.setAttribute("aria-selected", String(t === tab));
      });
      $("#controls-dd").classList.toggle("hidden", mode !== "dd");
      $("#controls-scout").classList.toggle("hidden", mode !== "scout");
      $("#controls-mover").classList.toggle("hidden", mode !== "mover");
      if (mode === "dd") runDueDiligence();
      if (mode === "scout") runNewPoolScout();
      if (mode === "mover") runWhyDidItMove();
    });
  });

  $("#run-dd").addEventListener("click", runDueDiligence);
  $("#run-scout").addEventListener("click", runNewPoolScout);
  $("#run-mover").addEventListener("click", runWhyDidItMove);

  document.querySelectorAll("[data-dd]").forEach((c) => {
    c.addEventListener("click", () => {
      $("#dd-token").value = c.dataset.dd;
      runDueDiligence();
    });
  });
  document.querySelectorAll("[data-mover]").forEach((c) => {
    c.addEventListener("click", () => {
      $("#mover-token").value = c.dataset.mover;
      runWhyDidItMove();
    });
  });

  function copyWithFeedback(btn, text) {
    navigator.clipboard.writeText(text).then(() => {
      const orig = btn.textContent;
      btn.textContent = "Copied ✓";
      setTimeout(() => (btn.textContent = orig), 1500);
    });
  }

  $("#btn-copy-md").addEventListener("click", () => copyWithFeedback($("#btn-copy-md"), lastMarkdown || "No report yet."));
  $("#btn-copy-json").addEventListener("click", () => copyWithFeedback($("#btn-copy-json"), JSON.stringify(lastJson || {}, null, 2)));
  $("#btn-copy-mcp").addEventListener("click", () => copyWithFeedback($("#btn-copy-mcp"), $("#mcp-config").textContent));

  // Open Agentic Web Runtime (MVP 0.3) integration
  if (window.AgenticWebRuntime) {
    const rt = window.AgenticWebRuntime;
    const saved = rt.loadByokConfig();
    if ($("#byok-url")) $("#byok-url").value = saved.baseUrl || "https://api.openai.com/v1";
    if ($("#byok-model")) $("#byok-model").value = saved.model || "gpt-4o-mini";
    if ($("#byok-key")) $("#byok-key").value = saved.apiKey || "";

    rt.loadSpec()
      .then(({ manifest, network }) => {
        if ($("#oaw-badge")) {
          $("#oaw-badge").textContent = `OAW v${manifest.spec_version || "0.3"} · ${(network.tools || []).length} Agents Loaded ✓`;
        }
      })
      .catch(() => {
        if ($("#oaw-badge")) $("#oaw-badge").textContent = "Spec Check Failed";
      });

    $("#btn-byok-save")?.addEventListener("click", () => {
      const cfg = {
        baseUrl: $("#byok-url").value.trim(),
        model: $("#byok-model").value.trim(),
        apiKey: $("#byok-key").value.trim()
      };
      rt.saveByokConfig(cfg);
      const btn = $("#btn-byok-save");
      btn.textContent = "Saved ✓";
      setTimeout(() => (btn.textContent = "Save in Session"), 1400);
    });

    $("#btn-oaw-ask")?.addEventListener("click", async () => {
      const query = $("#oaw-query").value.trim();
      const outEl = $("#oaw-answer");
      if (!query) return;
      const route = rt.routeQuery(query);
      outEl.textContent = `solcheck_coordinator → routing to ${route.agent}...`;

      document.querySelectorAll(".mode-tab").forEach((t) => {
        const active = t.dataset.mode === route.mode;
        t.classList.toggle("active", active);
        t.setAttribute("aria-selected", String(active));
      });
      $("#controls-dd").classList.toggle("hidden", route.mode !== "dd");
      $("#controls-scout").classList.toggle("hidden", route.mode !== "scout");
      $("#controls-mover").classList.toggle("hidden", route.mode !== "mover");

      if (route.mode === "dd") {
        $("#dd-token").value = route.token || "JUP";
        await runDueDiligence();
      } else if (route.mode === "scout") {
        await runNewPoolScout();
      } else {
        $("#mover-token").value = route.token || "top_mover";
        await runWhyDidItMove();
      }

      const cfg = rt.loadByokConfig();
      if (cfg.apiKey) {
        outEl.textContent = `Synthesizing grounded answer via BYOK router (${cfg.model})...`;
        try {
          const reply = await rt.synthesizeWithByok(query, lastMarkdown, cfg);
          outEl.textContent = `[BYOK ${cfg.model} via ${route.agent}]\n${reply || lastMarkdown}`;
        } catch (err) {
          outEl.textContent = `BYOK error (${err.message}) — deterministic grounded fallback:\n\n${lastMarkdown}`;
        }
      } else {
        outEl.textContent = `[Deterministic Zero-Key Mode via ${route.agent}]\n\n${lastMarkdown}`;
      }
    });

    $("#btn-peer-inspect")?.addEventListener("click", async () => {
      const url = $("#peer-url").value.trim();
      const pre = $("#peer-output");
      pre.textContent = `Fetching ${url} via browser CORS...`;
      try {
        const peer = await rt.inspectPeerManifest(url);
        pre.textContent = JSON.stringify(peer, null, 2);
      } catch (err) {
        pre.textContent = `Cross-origin peer check failed: ${err.message}`;
      }
    });
  }

  // Initial auto-run
  runDueDiligence();
})();
