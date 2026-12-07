#!/usr/bin/env node
/**
 * SolCheck Agent — Grounded Solana Market & On-Chain Due-Diligence MCP Server
 * Protocol: Model Context Protocol (JSON-RPC 2.0 over stdio, 2024-11-05)
 * Zero external dependencies (requires Node.js 20+ built-in fetch).
 * Data sources: CoinGecko Public API, CoinGecko/GeckoTerminal Solana DEX API,
 * and Solana Mainnet JSON-RPC (getMultipleAccounts).
 */

import readline from "node:readline";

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
  if (!Number.isFinite(reserve) || reserve <= 0 || !Number.isFinite(trade) || trade <= 0) {
    return 100;
  }
  const halfReserve = reserve / 2;
  return Number(((trade / (halfReserve + trade)) * 100).toFixed(2));
}

function ageDaysFromIso(iso) {
  if (!iso) return null;
  const ms = Date.now() - Date.parse(iso);
  if (!Number.isFinite(ms) || ms < 0) return 0;
  return Number((ms / 86400000).toFixed(2));
}

async function trackedFetch(url, options, provenance, label) {
  const t0 = Date.now();
  const res = await fetch(url, options);
  const latencyMs = Date.now() - t0;
  const fetchedAt = new Date().toISOString();
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`${label} HTTP ${res.status}: ${errText.slice(0, 140)}`);
  }
  const json = await res.json();
  const id = provenance.length + 1;
  provenance.push({
    citation: `[${id}]`,
    label,
    url,
    fetchedAt,
    latencyMs
  });
  return { id, json };
}

async function fetchSolSpot(provenance) {
  const url = `${COINGECKO_SIMPLE}?ids=solana&vs_currencies=usd&include_24hr_change=true`;
  try {
    const { id, json } = await trackedFetch(
      url,
      { headers: { Accept: "application/json", "User-Agent": "SolCheck-Agent-MCP/1.0" } },
      provenance,
      "CoinGecko SOL/USD Spot Price"
    );
    return {
      citationId: id,
      usd: json?.solana?.usd ?? null,
      change24h: json?.solana?.usd_24h_change ?? null
    };
  } catch {
    return { citationId: null, usd: null, change24h: null };
  }
}

async function resolveMint(query, provenance) {
  const clean = String(query || "").trim();
  if (!clean) throw new Error("Provide a Solana mint address or ticker (e.g. JUP).");
  const upper = clean.toUpperCase();
  if (KNOWN_TICKERS[upper]) {
    return KNOWN_TICKERS[upper];
  }
  if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(clean)) {
    return clean;
  }
  const url = `${GT_BASE}/search/pools?query=${encodeURIComponent(clean)}&network=solana`;
  const { json } = await trackedFetch(
    url,
    { headers: { Accept: "application/json", "User-Agent": "SolCheck-Agent-MCP/1.0" } },
    provenance,
    `CoinGecko DEX Search (${clean})`
  );
  const firstPool = json?.data?.[0];
  const baseId = firstPool?.relationships?.base_token?.data?.id || "";
  const mint = baseId.replace(/^solana_/, "");
  if (!mint) throw new Error(`No Solana token found matching "${clean}".`);
  return mint;
}

async function batchInspectAuthorities(mints, provenance) {
  const unique = [...new Set(mints.filter(Boolean))];
  if (unique.length === 0) return { citationId: null, map: new Map() };
  const body = JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "getMultipleAccounts",
    params: [unique, { encoding: "jsonParsed" }]
  });
  const { id, json } = await trackedFetch(
    SOLANA_RPC,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body
    },
    provenance,
    `Solana Mainnet RPC getMultipleAccounts (${unique.length} mints)`
  );
  const map = new Map();
  const vals = json?.result?.value || [];
  unique.forEach((mint, idx) => {
    const info = vals[idx]?.data?.parsed?.info;
    if (!info) {
      map.set(mint, { available: false, mintAuthority: null, freezeAuthority: null, decimals: null });
    } else {
      map.set(mint, {
        available: true,
        mintAuthority: info.mintAuthority ?? null,
        freezeAuthority: info.freezeAuthority ?? null,
        decimals: info.decimals ?? null,
        supply: info.supply ?? null
      });
    }
  });
  return { citationId: id, map };
}

function scorePool(poolAttr, auth) {
  const liq = Number(poolAttr.reserve_in_usd || 0);
  const vol24h = Number(poolAttr.volume_usd?.h24 || 0);
  const ageDays = ageDaysFromIso(poolAttr.pool_created_at);
  const buys = Number(poolAttr.transactions?.h24?.buys || 0);
  const sells = Number(poolAttr.transactions?.h24?.sells || 0);
  const totalTx = buys + sells;
  const buyRatio = totalTx > 0 ? buys / totalTx : 0.5;

  let score = 100;
  const flags = [];

  if (liq < 10000) {
    score -= 40;
    flags.push(`CRITICAL: Thin liquidity (${fmtUsd(liq)} < $10K)`);
  } else if (liq < 50000) {
    score -= 20;
    flags.push(`WARN: Moderate-thin liquidity (${fmtUsd(liq)})`);
  }

  if (ageDays !== null && ageDays < 1) {
    score -= 20;
    flags.push(`HIGH RISK: Brand-new pool (${(ageDays * 24).toFixed(1)}h old)`);
  } else if (ageDays !== null && ageDays < 7) {
    score -= 10;
    flags.push(`WARN: Early launch window (${ageDays.toFixed(1)}d old)`);
  }

  if (auth?.available) {
    if (auth.mintAuthority) {
      score -= 25;
      flags.push(`HIGH RISK: Mint authority active (${auth.mintAuthority.slice(0, 8)}...)`);
    }
    if (auth.freezeAuthority) {
      score -= 20;
      flags.push(`HIGH RISK: Freeze authority active (${auth.freezeAuthority.slice(0, 8)}...)`);
    }
  }

  if (totalTx >= 20 && (buyRatio > 0.85 || buyRatio < 0.15)) {
    score -= 10;
    flags.push(`WARN: Lopsided 24h order flow (${(buyRatio * 100).toFixed(0)}% buys)`);
  }

  if (liq > 0 && vol24h / liq > 20) {
    score -= 10;
    flags.push(`WARN: Extreme Vol/Liq turnover (${(vol24h / liq).toFixed(1)}x)`);
  }

  score = Math.max(0, Math.min(100, score));
  const verdict = score >= 75 ? "PASS / LOW RISK" : score >= 45 ? "CAUTION / ELEVATED RISK" : "REJECT / HIGH RISK";
  return { score, verdict, flags, liq, vol24h, ageDays, buys, sells, buyRatio };
}

export async function runDueDiligenceMemo({ token, trade_usd = 1000 }) {
  const provenance = [];
  const mint = await resolveMint(token, provenance);
  const [solSpot, poolsRes, authRes, trendingRes] = await Promise.all([
    fetchSolSpot(provenance),
    trackedFetch(
      `${GT_BASE}/networks/solana/tokens/${mint}/pools?page=1`,
      { headers: { Accept: "application/json", "User-Agent": "SolCheck-Agent-MCP/1.0" } },
      provenance,
      `CoinGecko Solana Token Pools (${mint.slice(0, 8)}...)`
    ),
    batchInspectAuthorities([mint], provenance),
    trackedFetch(
      `${GT_BASE}/networks/solana/trending_pools?page=1`,
      { headers: { Accept: "application/json", "User-Agent": "SolCheck-Agent-MCP/1.0" } },
      provenance,
      "CoinGecko Solana Trending Pools (Comparable Benchmark)"
    )
  ]);

  const pools = poolsRes.json?.data || [];
  if (pools.length === 0) {
    throw new Error(`No Solana DEX pools found on CoinGecko for mint ${mint}.`);
  }
  const topPool = pools[0];
  const attr = topPool.attributes || {};
  const poolAddr = attr.address;

  let ohlcvSummary = null;
  let ohlcvCite = null;
  if (poolAddr) {
    try {
      const ohlcv = await trackedFetch(
        `${GT_BASE}/networks/solana/pools/${poolAddr}/ohlcv/hour?aggregate=1&limit=24`,
        { headers: { Accept: "application/json", "User-Agent": "SolCheck-Agent-MCP/1.0" } },
        provenance,
        `CoinGecko 24h Hourly OHLCV (${poolAddr.slice(0, 8)}...)`
      );
      ohlcvCite = ohlcv.id;
      const list = ohlcv.json?.data?.attributes?.ohlcv_list || [];
      if (list.length > 0) {
        const highs = list.map((c) => Number(c[2]));
        const lows = list.map((c) => Number(c[3]));
        const high24h = Math.max(...highs);
        const low24h = Math.min(...lows);
        const rangePct = low24h > 0 ? ((high24h - low24h) / low24h) * 100 : 0;
        ohlcvSummary = { candles: list.length, high24h, low24h, rangePct: Number(rangePct.toFixed(2)) };
      }
    } catch {
      ohlcvSummary = null;
    }
  }

  const auth = authRes.map.get(mint);
  const scored = scorePool(attr, auth);
  const slip1k = estimateSlippagePct(trade_usd, scored.liq);
  const slip10k = estimateSlippagePct(10000, scored.liq);

  const trendingLiqs = (trendingRes.json?.data || [])
    .map((p) => Number(p.attributes?.reserve_in_usd || 0))
    .filter((v) => v > 0)
    .sort((a, b) => a - b);
  const medianTrendingLiq = trendingLiqs.length > 0 ? trendingLiqs[Math.floor(trendingLiqs.length / 2)] : null;
  const priceChange24h = Number(attr.price_change_percentage?.h24 ?? NaN);
  const relToSol = Number.isFinite(priceChange24h) && Number.isFinite(solSpot.change24h)
    ? priceChange24h - solSpot.change24h
    : null;

  const pCite = `[${poolsRes.id}]`;
  const aCite = authRes.citationId ? `[${authRes.citationId}]` : "";
  const sCite = solSpot.citationId ? `[${solSpot.citationId}]` : "";
  const tCite = `[${trendingRes.id}]`;
  const oCite = ohlcvCite ? `[${ohlcvCite}]` : "";

  const lines = [
    `# Solana Token Due-Diligence Memo: ${attr.name || mint.slice(0, 8)}`,
    `**Verdict:** ${scored.verdict} (Safety Score: **${scored.score}/100**) | **Mint:** \`${mint}\``,
    "",
    "## 1. Market & Liquidity Snapshot",
    `- **Spot Price:** ${fmtUsd(attr.base_token_price_usd)} (24h: ${fmtPct(attr.price_change_percentage?.h24)}, 1h: ${fmtPct(attr.price_change_percentage?.h1)}) ${pCite}`,
    solSpot.usd
      ? `- **SOL Benchmark:** SOL at ${fmtUsd(solSpot.usd)} (${fmtPct(solSpot.change24h)} 24h) ${sCite}${relToSol !== null ? ` — token outperformed/underperformed SOL by **${fmtPct(relToSol)}**` : ""}`
      : "- **SOL Benchmark:** Unavailable",
    `- **Top Pool Liquidity:** ${fmtUsd(scored.liq)} across ${pools.length} tracked pool(s) ${pCite}` +
      (medianTrendingLiq ? ` vs. Solana trending pool median of ${fmtUsd(medianTrendingLiq)} (${(scored.liq / medianTrendingLiq).toFixed(2)}x) ${tCite}` : ""),
    `- **24h Volume & Flow:** ${fmtUsd(scored.vol24h)} volume (${scored.liq > 0 ? (scored.vol24h / scored.liq).toFixed(2) : "N/A"}x liquidity), ${scored.buys} buys vs. ${scored.sells} sells (${(scored.buyRatio * 100).toFixed(0)}% buy share) ${pCite}`,
    ohlcvSummary
      ? `- **24h Hourly Range (${ohlcvSummary.candles} candles):** Low ${fmtUsd(ohlcvSummary.low24h)} — High ${fmtUsd(ohlcvSummary.high24h)} (**${ohlcvSummary.rangePct}%** intraday swing) ${oCite}`
      : "- **24h Hourly OHLCV:** Unavailable for this pool.",
    "",
    "## 2. On-Chain Authority & Execution Risk",
    auth?.available
      ? `- **Mint Authority:** ${auth.mintAuthority ? `ACTIVE (\`${auth.mintAuthority}\`) — supply can be inflated` : "Revoked (null) ✓"} ${aCite}`
      : `- **Mint Authority:** RPC unavailable ${aCite}`,
    auth?.available
      ? `- **Freeze Authority:** ${auth.freezeAuthority ? `ACTIVE (\`${auth.freezeAuthority}\`) — wallets can be frozen` : "Revoked (null) ✓"} ${aCite}`
      : `- **Freeze Authority:** RPC unavailable ${aCite}`,
    `- **AMM Slippage Estimate:** **${slip1k}%** price impact on a ${fmtUsd(trade_usd)} swap; **${slip10k}%** on a $10K swap (constant-product model against ${fmtUsd(scored.liq)} pool reserve) ${pCite}`,
    `- **Pool Maturity:** ${scored.ageDays !== null ? `${scored.ageDays} days old` : "Unknown"} (created ${attr.pool_created_at || "N/A"}) ${pCite}`,
    "",
    "## 3. Agent Risk Flags",
    ...(scored.flags.length > 0 ? scored.flags.map((f) => `- ${f}`) : ["- No critical risk flags triggered against live CoinGecko + Solana RPC checks."]),
    "",
    "## 4. Verifiable Data Provenance",
    ...provenance.map((p) => `- **${p.citation} ${p.label}** — \`${p.url}\` (${p.latencyMs}ms, ${p.fetchedAt})`)
  ];

  return {
    mint,
    pair: attr.name || mint,
    score: scored.score,
    verdict: scored.verdict,
    slippageAtTradeUsd: slip1k,
    memoMarkdown: lines.join("\n"),
    provenance
  };
}

export async function runNewPoolScout({
  min_liquidity_usd = 10000,
  max_slippage_pct = 5,
  trade_usd = 1000,
  require_revoked_authorities = true,
  limit = 15
} = {}) {
  const provenance = [];
  const newPoolsRes = await trackedFetch(
    `${GT_BASE}/networks/solana/new_pools?page=1`,
    { headers: { Accept: "application/json", "User-Agent": "SolCheck-Agent-MCP/1.0" } },
    provenance,
    "CoinGecko Solana New Pools Feed"
  );

  const rawPools = (newPoolsRes.json?.data || []).slice(0, Math.min(20, Math.max(5, Number(limit) || 15)));
  const items = rawPools.map((p) => {
    const baseId = p.relationships?.base_token?.data?.id || "";
    const quoteId = p.relationships?.quote_token?.data?.id || "";
    const baseMint = baseId.replace(/^solana_/, "");
    const quoteMint = quoteId.replace(/^solana_/, "");
    const tokenMint = baseMint === SOL_MINT ? quoteMint : baseMint;
    return { pool: p, tokenMint };
  });

  const authRes = await batchInspectAuthorities(
    items.map((x) => x.tokenMint),
    provenance
  );

  const passed = [];
  const rejected = [];

  for (const { pool, tokenMint } of items) {
    const attr = pool.attributes || {};
    const liq = Number(attr.reserve_in_usd || 0);
    const vol24h = Number(attr.volume_usd?.h24 || 0);
    const slip = estimateSlippagePct(trade_usd, liq);
    const auth = authRes.map.get(tokenMint);
    const reasons = [];

    if (liq < min_liquidity_usd) {
      reasons.push(`Liquidity ${fmtUsd(liq)} < policy floor ${fmtUsd(min_liquidity_usd)}`);
    }
    if (slip > max_slippage_pct) {
      reasons.push(`Est. ${fmtUsd(trade_usd)} slippage ${slip}% > max ${max_slippage_pct}%`);
    }
    if (require_revoked_authorities && auth?.available) {
      if (auth.mintAuthority) reasons.push("Mint authority still ACTIVE");
      if (auth.freezeAuthority) reasons.push("Freeze authority still ACTIVE");
    }

    const row = {
      name: attr.name || tokenMint.slice(0, 8),
      mint: tokenMint,
      poolAddress: attr.address,
      liquidityUsd: liq,
      volume24hUsd: vol24h,
      slippagePct: slip,
      mintAuthorityRevoked: auth?.available ? !auth.mintAuthority : null,
      freezeAuthorityRevoked: auth?.available ? !auth.freezeAuthority : null,
      createdAt: attr.pool_created_at || null,
      reasons
    };

    if (reasons.length === 0) passed.push(row);
    else rejected.push(row);
  }

  const dropRate = items.length > 0 ? Math.round((rejected.length / items.length) * 100) : 0;
  const brief = [
    `# Solana New-Pool Scout Daily Brief (${new Date().toISOString().slice(0, 16)}Z)`,
    `**Policy:** Min Liquidity >= ${fmtUsd(min_liquidity_usd)} | Max ${fmtUsd(trade_usd)} Slippage <= ${max_slippage_pct}% | Require Revoked Authorities: ${require_revoked_authorities ? "YES" : "NO"}`,
    `**Summary:** Screened **${items.length}** newest Solana pools [1] + batch-audited on-chain Mint/Freeze authorities in 1 RPC call [2]. **${passed.length} PASSED**, **${rejected.length} DROPPED (${dropRate}% rejection rate)**.`,
    "",
    "## Passed Screening",
    ...(passed.length > 0
      ? passed.map((r) => `- **${r.name}** (\`${r.mint}\`): Liq ${fmtUsd(r.liquidityUsd)}, 24h Vol ${fmtUsd(r.volume24hUsd)}, Slippage ${r.slippagePct}%, Authorities: ${r.mintAuthorityRevoked === true && r.freezeAuthorityRevoked === true ? "Revoked ✓" : "Unverified"} [1][2]`)
      : ["- None of the latest pools met your current strict policy thresholds."]),
    "",
    "## Dropped Pools (Top Risk Examples)",
    ...rejected.slice(0, 8).map((r) => `- **${r.name}** — DROPPED: ${r.reasons.join("; ")} [1][2]`),
    "",
    "## Provenance",
    ...provenance.map((p) => `- **${p.citation} ${p.label}** — \`${p.url}\` (${p.latencyMs}ms)`)
  ].join("\n");

  return {
    screenedCount: items.length,
    passedCount: passed.length,
    rejectedCount: rejected.length,
    dropRatePct: dropRate,
    passed,
    rejected,
    briefMarkdown: brief,
    provenance
  };
}

export async function runWhyDidItMove({ token = "top_mover" } = {}) {
  const provenance = [];
  const [solSpot, trendingRes] = await Promise.all([
    fetchSolSpot(provenance),
    trackedFetch(
      `${GT_BASE}/networks/solana/trending_pools?page=1`,
      { headers: { Accept: "application/json", "User-Agent": "SolCheck-Agent-MCP/1.0" } },
      provenance,
      "CoinGecko Solana Trending Pools"
    )
  ]);

  let targetPool = null;
  let targetCite = trendingRes.id;
  if (!token || token === "top_mover") {
    const pools = trendingRes.json?.data || [];
    targetPool = pools
      .filter((p) => Number(p.attributes?.reserve_in_usd || 0) >= 25000)
      .sort(
        (a, b) =>
          Math.abs(Number(b.attributes?.price_change_percentage?.h24 || 0)) -
          Math.abs(Number(a.attributes?.price_change_percentage?.h24 || 0))
      )[0] || pools[0];
  } else {
    const mint = await resolveMint(token, provenance);
    const pRes = await trackedFetch(
      `${GT_BASE}/networks/solana/tokens/${mint}/pools?page=1`,
      { headers: { Accept: "application/json", "User-Agent": "SolCheck-Agent-MCP/1.0" } },
      provenance,
      `CoinGecko Token Pools (${mint.slice(0, 8)}...)`
    );
    targetPool = pRes.json?.data?.[0];
    targetCite = pRes.id;
  }

  if (!targetPool) throw new Error("Could not find a live Solana pool to analyze.");
  const attr = targetPool.attributes || {};
  const chg24 = Number(attr.price_change_percentage?.h24 || 0);
  const chg1 = Number(attr.price_change_percentage?.h1 || 0);
  const liq = Number(attr.reserve_in_usd || 0);
  const vol24 = Number(attr.volume_usd?.h24 || 0);
  const buys = Number(attr.transactions?.h24?.buys || 0);
  const sells = Number(attr.transactions?.h24?.sells || 0);
  const buyPct = buys + sells > 0 ? (buys / (buys + sells)) * 100 : 50;
  const turnover = liq > 0 ? vol24 / liq : 0;
  const solChg = Number.isFinite(solSpot.change24h) ? solSpot.change24h : 0;
  const alpha = chg24 - solChg;

  const drivers = [];
  if (Math.abs(alpha) > Math.abs(solChg) * 1.5 && Math.abs(alpha) >= 5) {
    drivers.push(`**Idiosyncratic token catalyst (${fmtPct(alpha)} vs SOL beta):** Move is decoupled from SOL (${fmtPct(solChg)} 24h) [${solSpot.citationId || 1}][${targetCite}].`);
  } else {
    drivers.push(`**Macro SOL beta alignment:** Price action (${fmtPct(chg24)}) is broadly tracking SOL (${fmtPct(solChg)} 24h) [${solSpot.citationId || 1}][${targetCite}].`);
  }
  if (turnover >= 5) {
    drivers.push(`**High liquidity turnover (${turnover.toFixed(1)}x):** ${fmtUsd(vol24)} 24h volume cycling through a ${fmtUsd(liq)} pool amplifies directional candles [${targetCite}].`);
  }
  if (buyPct >= 58) {
    drivers.push(`**Net buy pressure (${buyPct.toFixed(0)}% buys):** ${buys} buys vs ${sells} sells over 24h [${targetCite}].`);
  } else if (buyPct <= 42) {
    drivers.push(`**Net sell pressure (${buyPct.toFixed(0)}% buys):** ${sells} sells vs ${buys} buys over 24h [${targetCite}].`);
  } else {
    drivers.push(`**Two-sided rotation (${buyPct.toFixed(0)}% buys):** ${buys} buys vs ${sells} sells indicates active two-way flow [${targetCite}].`);
  }

  const noteMarkdown = [
    `# Why Did ${attr.name} Move?`,
    `**24h Move:** ${fmtPct(chg24)} | **1h Move:** ${fmtPct(chg1)} | **Price:** ${fmtUsd(attr.base_token_price_usd)} [${targetCite}]`,
    "",
    "## Grounded Drivers",
    ...drivers.map((d) => `- ${d}`),
    "",
    "## Provenance",
    ...provenance.map((p) => `- **${p.citation} ${p.label}** — \`${p.url}\` (${p.latencyMs}ms)`)
  ].join("\n");

  return {
    pair: attr.name,
    priceUsd: Number(attr.base_token_price_usd || 0),
    change24hPct: chg24,
    solChange24hPct: solChg,
    alphaVsSolPct: Number(alpha.toFixed(2)),
    noteMarkdown,
    provenance
  };
}

const TOOLS = [
  {
    name: "solana_due_diligence_memo",
    description:
      "Generate a citation-grounded Solana token due-diligence memo combining live CoinGecko DEX liquidity, 24h hourly OHLCV, SOL benchmark, and Solana Mainnet RPC Mint/Freeze authority audit.",
    inputSchema: {
      type: "object",
      properties: {
        token: { type: "string", description: "Solana SPL mint address or ticker (e.g. JUP, BONK, WIF, or mint address)" },
        trade_usd: { type: "number", description: "Trade size in USD for AMM slippage estimation (default 1000)" }
      },
      required: ["token"]
    }
  },
  {
    name: "solana_new_pool_scout",
    description:
      "Screen the newest Solana DEX pools from CoinGecko against hard safety rules (min liquidity, max AMM slippage, batch Solana RPC Mint/Freeze authority check) and emit a grounded brief.",
    inputSchema: {
      type: "object",
      properties: {
        min_liquidity_usd: { type: "number", description: "Minimum pool reserve in USD (default 10000)" },
        max_slippage_pct: { type: "number", description: "Max allowed slippage % at trade_usd (default 5)" },
        trade_usd: { type: "number", description: "Reference trade size in USD (default 1000)" },
        require_revoked_authorities: { type: "boolean", description: "Drop pools with active Mint or Freeze authority (default true)" },
        limit: { type: "number", description: "Number of new pools to screen, 5-20 (default 15)" }
      }
    }
  },
  {
    name: "solana_why_did_it_move",
    description:
      "Explain why a Solana token (or the top trending Solana mover) moved over 24h using SOL spot beta, CoinGecko DEX volume/liquidity turnover, and buy/sell order flow with inline citations.",
    inputSchema: {
      type: "object",
      properties: {
        token: { type: "string", description: "Solana ticker, mint address, or 'top_mover' (default 'top_mover')" }
      }
    }
  },
  {
    name: "solana_simulate_amm_slippage",
    description:
      "Compute constant-product AMM price impact across trade sizes for a given Solana pool liquidity in USD.",
    inputSchema: {
      type: "object",
      properties: {
        pool_liquidity_usd: { type: "number", description: "Total pool liquidity in USD" },
        trade_sizes_usd: {
          type: "array",
          items: { type: "number" },
          description: "List of trade sizes in USD (default [100, 500, 1000, 5000, 25000])"
        }
      },
      required: ["pool_liquidity_usd"]
    }
  }
];

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + "\n");
}

async function handleRequest(req) {
  const { id, method, params } = req;
  try {
    if (method === "initialize") {
      return send({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: { name: "solcheck-agent-mcp", version: "1.0.0" }
        }
      });
    }
    if (method === "notifications/initialized") {
      return;
    }
    if (method === "tools/list") {
      return send({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
    }
    if (method === "tools/call") {
      const name = params?.name;
      const args = params?.arguments || {};
      let result;
      if (name === "solana_due_diligence_memo") {
        result = await runDueDiligenceMemo(args);
      } else if (name === "solana_new_pool_scout") {
        result = await runNewPoolScout(args);
      } else if (name === "solana_why_did_it_move") {
        result = await runWhyDidItMove(args);
      } else if (name === "solana_simulate_amm_slippage") {
        const sizes = Array.isArray(args.trade_sizes_usd) ? args.trade_sizes_usd : [100, 500, 1000, 5000, 25000];
        result = {
          poolLiquidityUsd: Number(args.pool_liquidity_usd),
          estimates: sizes.map((s) => ({
            tradeUsd: Number(s),
            estimatedSlippagePct: estimateSlippagePct(s, args.pool_liquidity_usd)
          }))
        };
      } else {
        return send({
          jsonrpc: "2.0",
          id,
          error: { code: -32601, message: `Unknown tool: ${name}` }
        });
      }
      const text = result.memoMarkdown || result.briefMarkdown || result.noteMarkdown || JSON.stringify(result, null, 2);
      return send({
        jsonrpc: "2.0",
        id,
        result: {
          content: [
            { type: "text", text },
            { type: "text", text: JSON.stringify(result) }
          ]
        }
      });
    }
    if (id !== undefined) {
      send({ jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } });
    }
  } catch (err) {
    if (id !== undefined) {
      send({
        jsonrpc: "2.0",
        id,
        result: {
          isError: true,
          content: [{ type: "text", text: `Tool error: ${err.message}` }]
        }
      });
    }
  }
}

const isMain = process.argv[1] && new URL(`file://${process.argv[1]}`).href === import.meta.url;
if (isMain) {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const req = JSON.parse(trimmed);
      handleRequest(req);
    } catch {
      send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
    }
  });
}
