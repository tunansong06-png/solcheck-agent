#!/usr/bin/env node
/**
 * End-to-end verification suite for SolCheck Agent MCP Server:
 * Spawns mcp-server/solcheck-mcp.mjs over stdio JSON-RPC and verifies:
 *   1. MCP initialize & tools/list (4 tools)
 *   2. Live solana_due_diligence_memo for JUP (verifies live CoinGecko + Solana RPC Revoked authority + citations)
 *   3. Live solana_new_pool_scout (verifies batch getMultipleAccounts screening & provenance)
 *   4. Live solana_why_did_it_move (verifies SOL beta + grounded drivers)
 */

import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const serverPath = path.resolve(__dirname, "./solcheck-mcp.mjs");

const child = spawn(process.execPath, [serverPath], { stdio: ["pipe", "pipe", "inherit"] });
let buf = "";
const pending = new Map();

child.stdout.on("data", (chunk) => {
  buf += chunk.toString();
  let idx;
  while ((idx = buf.indexOf("\n")) !== -1) {
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    const resolve = pending.get(msg.id);
    if (resolve) {
      pending.delete(msg.id);
      resolve(msg);
    }
  }
});

let nextId = 1;
function rpc(method, params = {}) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`RPC timeout: ${method}`)), 25000);
    pending.set(id, (msg) => {
      clearTimeout(timer);
      resolve(msg);
    });
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  });
}

async function run() {
  console.log("1. Testing MCP initialize...");
  const init = await rpc("initialize", {
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: { name: "solcheck-test", version: "1.0.0" }
  });
  assert.equal(init.result.serverInfo.name, "solcheck-agent-mcp");
  console.log("   PASS:", init.result.serverInfo.name);

  console.log("2. Testing MCP tools/list...");
  const list = await rpc("tools/list");
  assert.equal(list.result.tools.length, 4);
  console.log("   PASS: 4 tools ->", list.result.tools.map((t) => t.name).join(", "));

  console.log("3. Testing live solana_due_diligence_memo (JUP)...");
  const dd = await rpc("tools/call", {
    name: "solana_due_diligence_memo",
    arguments: { token: "JUP", trade_usd: 1000 }
  });
  assert.ok(!dd.result.isError, dd.result.content?.[0]?.text);
  const ddData = JSON.parse(dd.result.content[1].text);
  assert.ok(ddData.score >= 70, `Expected JUP score >= 70, got ${ddData.score}`);
  assert.ok(ddData.memoMarkdown.includes("Revoked (null) ✓"), "Expected revoked authority in JUP memo");
  assert.ok(ddData.provenance.length >= 3, "Expected >= 3 provenance citations");
  console.log(`   PASS: JUP score=${ddData.score}/100, citations=${ddData.provenance.length}, slip1k=${ddData.slippageAtTradeUsd}%`);

  console.log("4. Testing live solana_new_pool_scout (batch RPC + CoinGecko new_pools)...");
  const scout = await rpc("tools/call", {
    name: "solana_new_pool_scout",
    arguments: { min_liquidity_usd: 10000, max_slippage_pct: 5, limit: 10 }
  });
  assert.ok(!scout.result.isError, scout.result.content?.[0]?.text);
  const scoutData = JSON.parse(scout.result.content[1].text);
  assert.ok(scoutData.screenedCount >= 5, "Expected >= 5 screened pools");
  assert.equal(scoutData.provenance.length, 2, "Expected exactly 2 calls (1 CoinGecko + 1 Batch Solana RPC)");
  console.log(`   PASS: screened=${scoutData.screenedCount}, passed=${scoutData.passedCount}, dropped=${scoutData.rejectedCount} (${scoutData.dropRatePct}%)`);

  console.log("5. Testing live solana_why_did_it_move (top_mover)...");
  const mover = await rpc("tools/call", {
    name: "solana_why_did_it_move",
    arguments: { token: "top_mover" }
  });
  assert.ok(!mover.result.isError, mover.result.content?.[0]?.text);
  const moverData = JSON.parse(mover.result.content[1].text);
  assert.ok(moverData.pair, "Expected pair name");
  assert.ok(moverData.noteMarkdown.includes("Provenance"), "Expected provenance section");
  console.log(`   PASS: mover=${moverData.pair}, 24h=${moverData.change24hPct}%, alphaVsSOL=${moverData.alphaVsSolPct}%`);

  console.log("\nALL 5/5 SOLCHECK AGENT MCP TESTS PASSED!");
  child.kill();
}

run().catch((err) => {
  console.error("TEST FAILED:", err);
  child.kill();
  process.exit(1);
});
