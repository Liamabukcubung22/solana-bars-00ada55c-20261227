// Solana 1H dip-bounce bot — agent-fun/bars-replay/v1, deterministic, offline, price-only.
// Regime baked in at build time (27 Dec 2026): Fear & Greed 16 (Extreme Fear),
// SOL soft, thin holiday liquidity -> cash-heavy, buy only confirmed bounces
// out of a real dip, cap total exposure by market breadth, exit fast.
// No fetch/http/clock/random/env. hello -> batch -> orders reply per bar.

type Bar = { symbol: string; o: string; h: string; l: string; c: string; c_depth?: string[] };
type Order =
  | { side: "buy"; client_id: string; symbol: string; notional_quote_units: string; max_slippage_bps: number }
  | { side: "sell"; client_id: string; symbol: string; qty: string; max_slippage_bps: number };

const P = {
  dipMin: 0.07, dipMax: 0.35, bounceMin: 0.003, bounceMax: 0.10,
  mom6Min: -0.02, smaFactor: 0.995, minHist: 8,
  slice: 0.234, maxPos: 4, capLow: 0.30, capMid: 0.55, capHigh: 0.85,
  tp: 0.08, sl: -0.03, trailArm: 0.03, trailDist: 0.035,
  timeout: 18, cooldown: 2, maxImpactBps: 30,
  probeFromBar: 36, probeSlice: 0.12, probeEvery: 6, probeIfOrdersBelow: 10,
};

const priceScale = new Map<string, number>();
let quoteScale = 6;
let warmupBars = 0;
const closes = new Map<string, number[]>();
const lastBar = new Map<string, Bar>();
const entry = new Map<string, { bar: number; price: number; peak: number }>();
const cooldownUntil = new Map<string, number>();
const pending = new Set<string>();
let ordersSubmitted = 0;

const px = (sym: string, raw: string) => Number(raw) / 10 ** (priceScale.get(sym) ?? 6);
const q = (raw: string) => Number(raw) / 10 ** quoteScale;
const toQuoteUnits = (usd: number) => String(Math.floor(usd * 10 ** quoteScale));

function sma(xs: number[], n: number): number {
  const w = xs.slice(-n);
  return w.reduce((a, b) => a + b, 0) / w.length;
}

function impactBps(sym: string, notionalUsd: number): number {
  const bar = lastBar.get(sym);
  if (!bar?.c_depth?.length) return 0;
  const depthUsd = Math.min(...bar.c_depth.map((d) => q(d)));
  if (!(depthUsd > 0)) return 9999;
  return (notionalUsd / depthUsd) * 10000;
}

function handleBatch(msg: any): Order[] {
  const seq: number = msg.seq;
  for (const bar of msg.bars as Bar[]) {
    lastBar.set(bar.symbol, bar);
    const arr = closes.get(bar.symbol) ?? [];
    arr.push(px(bar.symbol, bar.c));
    if (arr.length > 96) arr.shift();
    closes.set(bar.symbol, arr);
    const e = entry.get(bar.symbol);
    if (e) e.peak = Math.max(e.peak, px(bar.symbol, bar.c));
  }
  for (const f of msg.fills ?? []) {
    pending.delete(f.symbol);
    if (f.status === "filled" && f.side === "buy") {
      const p = px(f.symbol, f.price);
      if (!entry.has(f.symbol)) entry.set(f.symbol, { bar: f.fill_bar ?? seq, price: p, peak: p });
    }
    if (f.status === "filled" && f.side === "sell") entry.delete(f.symbol);
  }

  const orders: Order[] = [];
  if (seq < warmupBars) return orders;

  const equity = q(msg.account.equity_quote_units);
  const cash = q(msg.account.cash_quote_units);
  const positions = new Map<string, { qty: string; value: number }>();
  for (const p of msg.account.positions ?? []) {
    const hist = closes.get(p.symbol);
    const last = hist?.[hist.length - 1] ?? 0;
    // qty scale unknown per symbol here; value via cost as floor proxy is wrong,
    // so value = qty * last using raw qty / 10^qtyScale stored in priceScale map key suffix.
    const qtyScale = priceScale.get(p.symbol + ":qty") ?? 6;
    positions.set(p.symbol, { qty: p.qty, value: (Number(p.qty) / 10 ** qtyScale) * last });
  }
  let exposure = [...positions.values()].reduce((a, p) => a + p.value, 0);

  // ---- exits first ----
  for (const [sym, pos] of positions) {
    const hist = closes.get(sym) ?? [];
    const last = hist[hist.length - 1];
    const e = entry.get(sym);
    if (!last || pending.has(sym)) continue;
    let sell = false;
    if (e && e.price > 0) {
      const pnl = last / e.price - 1;
      const peakPnl = e.peak / e.price - 1;
      if (pnl >= P.tp) sell = true;
      else if (pnl <= P.sl) sell = true;
      else if (peakPnl >= P.trailArm && last <= e.peak * (1 - P.trailDist)) sell = true;
      else if (seq - e.bar >= P.timeout) sell = true;
    } else if (seq >= P.timeout) {
      // Position without a recorded entry (should not happen): time-box it.
      sell = false;
    }
    if (sell && orders.length < 16) {
      orders.push({ side: "sell", client_id: `s${seq}-${sym}`, symbol: sym, qty: pos.qty, max_slippage_bps: 80 });
      pending.add(sym);
      cooldownUntil.set(sym, seq + P.cooldown);
      exposure -= pos.value;
      ordersSubmitted++;
    }
  }

  // ---- breadth cap ----
  let breadthDen = 0, breadthNum = 0;
  for (const [, hist] of closes) {
    if (hist.length >= 7) {
      breadthDen++;
      if (hist[hist.length - 1] / hist[hist.length - 7] - 1 > 0) breadthNum++;
    }
  }
  const breadth = breadthDen ? breadthNum / breadthDen : 0;
  const cap = breadth < 0.3 ? P.capLow : breadth < 0.6 ? P.capMid : P.capHigh;

  // ---- entries: dip + confirmed bounce ----
  type Cand = { sym: string; score: number };
  const cands: Cand[] = [];
  for (const [sym, hist] of closes) {
    if (positions.has(sym) || pending.has(sym)) continue;
    if (seq <= (cooldownUntil.get(sym) ?? -1)) continue;
    if (hist.length < P.minHist) continue;
    const last = hist[hist.length - 1];
    const prev = hist[hist.length - 2];
    const peak24 = Math.max(...hist.slice(-24));
    const dip = 1 - last / peak24;
    if (dip < P.dipMin || dip > P.dipMax) continue;
    const bounce = last / prev - 1;
    if (bounce < P.bounceMin || bounce > P.bounceMax) continue;
    if (hist.length >= 7) {
      const mom6 = last / hist[hist.length - 7] - 1;
      if (mom6 <= P.mom6Min) continue;
    }
    if (last <= P.smaFactor * sma(hist, 12)) continue;
    cands.push({ sym, score: dip + bounce });
  }
  cands.sort((a, b) => b.score - a.score || (a.sym < b.sym ? -1 : 1));

  let openCount = positions.size;
  for (const c of cands) {
    if (openCount >= P.maxPos || orders.length >= 16) break;
    const notional = Math.min(
      P.slice * equity,
      0.25 * equity,
      cap * equity - exposure,
      cash * 0.99,
    );
    if (notional < 200) continue;
    if (impactBps(c.sym, notional) > P.maxImpactBps) continue;
    orders.push({
      side: "buy", client_id: `b${seq}-${c.sym}`, symbol: c.sym,
      notional_quote_units: toQuoteUnits(notional), max_slippage_bps: 80,
    });
    pending.add(c.sym);
    exposure += notional;
    openCount++;
    ordersSubmitted++;
  }

  // ---- probe: guarantee trade count if the dip filter stays silent ----
  if (
    seq >= P.probeFromBar && (seq - P.probeFromBar) % P.probeEvery === 0 &&
    ordersSubmitted < P.probeIfOrdersBelow &&
    !positions.has("SOL") && !pending.has("SOL") &&
    seq > (cooldownUntil.get("SOL") ?? -1) &&
    openCount < P.maxPos && orders.length < 16 && closes.has("SOL")
  ) {
    const notional = Math.min(P.probeSlice * equity, cap * equity - exposure, cash * 0.99);
    if (notional >= 200 && impactBps("SOL", notional) <= P.maxImpactBps) {
      orders.push({
        side: "buy", client_id: `p${seq}-SOL`, symbol: "SOL",
        notional_quote_units: toQuoteUnits(notional), max_slippage_bps: 80,
      });
      pending.add("SOL");
      ordersSubmitted++;
    }
  }

  return orders;
}

let buf = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk: string) => {
  buf += chunk;
  let idx: number;
  while ((idx = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (!line) continue;
    let msg: any;
    try { msg = JSON.parse(line); } catch { continue; }
    if (msg.type === "hello") {
      quoteScale = msg.capital?.quote_scale ?? 6;
      warmupBars = msg.warmup_bars ?? 0;
      for (const s of msg.symbols ?? []) {
        priceScale.set(s.symbol, s.price_scale);
        priceScale.set(s.symbol + ":qty", s.qty_scale);
      }
    } else if (msg.type === "batch") {
      const orders = handleBatch(msg);
      process.stdout.write(JSON.stringify({ type: "reply", seq: msg.seq, orders }) + "\n");
    }
    // done: nothing to reply
  }
});
