# SolCheck Agent — Grounded Solana AI Research Agent & Stdio MCP Server

> Built for the **CoinGecko × Superteam Long Tail Hackathon (AI Agents Track)** and **Silicon Valley Buildathon**.
> **Live Agent Console:** `https://solcheck-agent.pages.dev` (zero API key required, runs live in browser)

## Why SolCheck Agent?
Most crypto AI agents hallucinate token liquidity, miss active Solana Mint/Freeze authorities, or invent catalysts without source links. **SolCheck Agent** enforces **100% zero-hallucination provenance**: every single figure in its memos carries a clickable `[1]`–`[5]` citation tracing directly back to the live CoinGecko API, CoinGecko/GeckoTerminal Solana DEX endpoint, or Solana Mainnet JSON-RPC response, including latency and UTC fetch timestamp.

## What It Ships
1. **Interactive Web Agent Console (`web/`)**
   - **Token Due-Diligence Agent:** Executes a 5-tool live pipeline (`coingecko_sol_spot`, `coingecko_token_pools`, `solana_rpc_batch_authorities`, `coingecko_trending_pools`, `coingecko_pool_ohlcv_24h`), computes constant-product AMM slippage, and renders a citation-grounded memo with a Live Tool-Call Trace & Provenance Ledger.
   - **New-Pool Scout Agent:** Fetches the latest Solana DEX pools from CoinGecko and verifies Mint & Freeze authorities for up to 20 brand-new mints in **1 single Solana Mainnet `getMultipleAccounts` RPC call**, dropping thin-liquidity or active-authority pools with explicit policy reasons.
   - **"Why Did It Move?" Agent:** Decomposes a live 24h Solana move into SOL macro beta vs. idiosyncratic alpha, volume/liquidity turnover, and 24h buy/sell order flow.
2. **Zero-Dependency Stdio MCP Server (`solcheck-mcp.mjs`)**
   - Pure Node.js 20+ (0 npm packages), JSON-RPC 2.0 (`2024-11-05` MCP spec).
   - Exposes 4 tools to Claude Code, Cursor, or Claude Desktop:
     - `solana_due_diligence_memo`
     - `solana_new_pool_scout`
     - `solana_why_did_it_move`
     - `solana_simulate_amm_slippage`

## Quick Start (MCP Server)
Add to Claude Desktop / Cursor / Claude Code MCP config:
```json
{
  "mcpServers": {
    "solcheck-agent": {
      "command": "node",
      "args": ["/absolute/path/to/solcheck-agent/solcheck-mcp.mjs"]
    }
  }
}
```

## Verify Locally (Live End-to-End Test)
```bash
node run-tests.mjs
```
Spawns `solcheck-mcp.mjs` over stdio JSON-RPC and verifies `initialize`, `tools/list`, live `JUP` due-diligence memo with revoked Solana authorities & provenance citations, live batch `new_pool_scout`, and live `why_did_it_move`.

*Informational market & on-chain analysis only — not financial advice.*
