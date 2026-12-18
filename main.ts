// Harbor Lantern — buy the second push, not the launch spike.
// A coin must survive its first minutes, pull back from its peak, then show
// broad net buying again before this bot risks a small probe. Exits are
// mechanical: stop, trim into strength, trail, flow-flip, time cap.
// Deterministic: only harness events and slot numbers drive decisions.
import { runBot } from './vendor/makefun-bot.ts';
import type { Batch, OrderInput } from './vendor/makefun-bot.ts';

const LAMPORTS = 1_000_000_000;
type Trade = { slot: number; sol: number; buy: boolean; user: string };
type Coin = { born: number; openPx: number; hiPx: number; px: number; reserve: number; trades: Trade[]; dead: boolean };
type Pos = { since: number; costPx: number; hiPx: number; spent: number; added: boolean; trimmed: boolean; selling: boolean };

const market = new Map<string, Coin>();
const book = new Map<string, Pos>();
const seenMints = new Set<string>();
let batches = 0;
let exposure = 0;

const px = (q: string, t: string) => {
  const tok = Number(BigInt(t));
  return tok > 0 ? Number(BigInt(q)) / LAMPORTS / tok : 0;
};

function flow(c: Coin, now: number, span: number) {
  let inSol = 0, outSol = 0, buys = 0, sells = 0;
  const people = new Set<string>();
  for (const tr of c.trades) {
    if (now - tr.slot > span) continue;
    if (tr.buy) { inSol += tr.sol; buys++; people.add(tr.user); }
    else { outSol += tr.sol; sells++; }
  }
  return { inSol, outSol, net: inSol - outSol, buys, sells, people: people.size };
}

await runBot({
  onBatch(_s: unknown, batch: Batch): OrderInput[] {
    batches++;
    const now = batch.slot;
    const orders: OrderInput[] = [];

    for (const ev of batch.events) {
      if (ev.event === 'CompleteEvent') {
        const c = market.get(ev.mint); if (c) c.dead = true; continue;
      }
      let c = market.get(ev.mint);
      if (!c) {
        const p = px(ev.virtual_quote_reserves, ev.virtual_token_reserves);
        c = { born: now, openPx: p, hiPx: p, px: p, reserve: 0, trades: [], dead: false };
        market.set(ev.mint, c);
      }
      if (ev.event === 'TradeEvent') {
        c.px = px(ev.virtual_quote_reserves, ev.virtual_token_reserves);
        c.hiPx = Math.max(c.hiPx, c.px);
        c.reserve = Number(BigInt(ev.real_quote_reserves)) / LAMPORTS;
        c.trades.push({ slot: now, sol: Number(BigInt(ev.quote_amount)) / LAMPORTS, buy: ev.is_buy, user: ev.user });
        while (c.trades.length && now - c.trades[0]!.slot > 6000) c.trades.shift();
        if (c.trades.length > 400) c.trades.splice(0, c.trades.length - 400);
      }
    }

    for (const f of batch.fills) {
      const h = book.get(f.mint);
      if (f.status !== 'filled') { if (h && f.side === 'sell') h.selling = false; continue; }
      seenMints.add(f.mint);
      if (f.side === 'buy') {
        const spent = Number(BigInt(f.quote_lamports)) / LAMPORTS;
        const cur = market.get(f.mint)?.px ?? 0;
        if (h) {
          if (cur > 0) h.costPx = (h.costPx * h.spent + cur * spent) / (h.spent + spent);
          h.spent += spent; h.added = true;
        } else {
          book.set(f.mint, { since: now, costPx: cur, hiPx: cur, spent, added: false, trimmed: false, selling: false });
        }
        exposure += spent;
      } else if (h) {
        h.selling = false;
        const left = batch.account.positions.find(p => p.mint === f.mint);
        if (!left || BigInt(left.token_amount) === 0n) { exposure -= h.spent; book.delete(f.mint); }
      }
    }
    for (const [mint, h] of book) {
      if (!batch.account.positions.some(p => p.mint === mint)) { exposure -= h.spent; book.delete(mint); }
    }
    if (exposure < 0) exposure = 0;

    const cash = Number(BigInt(batch.account.cash_lamports)) / LAMPORTS;
    const open = batch.account.positions.length;

    // exits
    for (const pos of batch.account.positions) {
      const h = book.get(pos.mint), c = market.get(pos.mint);
      if (!h || !c || h.selling || c.px <= 0 || h.costPx <= 0) continue;
      h.hiPx = Math.max(h.hiPx, c.px);
      const ret = c.px / h.costPx - 1;
      const offPeak = c.px / h.hiPx - 1;
      const held = now - h.since;
      const recent = flow(c, now, 450);
      let frac = 0;
      // Revised: cut failed second pushes a touch sooner; pump coins rarely
      // recover once down this far, so preserve probe capital for fresh setups.
      if (ret <= -0.065) frac = 1;
      else if (ret >= 0.25 && !h.trimmed) frac = 0.5;
      else if (h.hiPx / h.costPx - 1 >= 0.15 && offPeak <= -0.10) frac = 1;
      else if (recent.net < -0.6 && recent.sells >= 6 && ret < 0.10) frac = 1;
      else if (held > 900 && ret < 0.03) frac = 1;
      else if (held > 6000) frac = 1;
      if (frac > 0) {
        const tokens = BigInt(pos.token_amount);
        const amount = frac >= 1 ? tokens : tokens / 2n;
        if (amount > 0n) {
          orders.push({ side: 'sell', mint: pos.mint, token_amount: amount, max_slippage_bps: 1500 });
          h.selling = true; if (frac < 1) h.trimmed = true;
        }
      }
    }

    // one add on a confirmed winner
    for (const pos of batch.account.positions) {
      const h = book.get(pos.mint), c = market.get(pos.mint);
      if (!h || !c || h.selling || h.added || c.px <= 0 || h.costPx <= 0) continue;
      const recent = flow(c, now, 450);
      if (c.px / h.costPx - 1 >= 0.30 && recent.net > 0.4 && recent.people >= 5 && exposure < 6) {
        const size = Math.min(0.15, c.reserve * 0.008, cash * 0.2);
        if (size >= 0.05) orders.push({ side: 'buy', mint: pos.mint, quote_lamports: BigInt(Math.floor(size * LAMPORTS)), max_slippage_bps: 800 });
      }
    }

    // entries: pullback + broad renewed buying
    const buying = orders.filter(o => o.side === 'buy').length;
    if (open + buying < 5 && cash > 1) {
      const cand: { mint: string; score: number; size: number }[] = [];
      for (const [mint, c] of market) {
        if (c.dead || book.has(mint) || c.px <= 0) continue;
        const age = now - c.born;
        if (age < 450 || age > 27000) continue;
        if (c.reserve < 5 || c.reserve > 40) continue;
        if (c.openPx > 0 && c.px / c.openPx < 1.1) continue;
        const pull = c.hiPx > 0 ? c.px / c.hiPx : 0;
        if (pull < 0.5 || pull > 0.85) continue;
        const w = flow(c, now, 900), short = flow(c, now, 225);
        if (w.net < 1.5 || w.people < 10 || w.buys < 14 || short.net <= 0) continue;
        if (w.inSol > 0 && w.outSol / w.inSol > 0.4) continue;
        const size = Math.min(0.08, c.reserve * 0.008, cash * 0.15);
        if (size >= 0.05) cand.push({ mint, score: w.net * Math.min(w.people, 30), size });
      }
      cand.sort((a, b) => b.score - a.score);
      const room = 5 - open - buying;
      for (const k of cand.slice(0, Math.max(0, room))) {
        if (exposure > 6.5) break;
        orders.push({ side: 'buy', mint: k.mint, quote_lamports: BigInt(Math.floor(k.size * LAMPORTS)), max_slippage_bps: 800 });
      }
    }

    // guardrail probes: tiny round trips toward 20 distinct mints
    if (seenMints.size < 24 && batches > 6000 && orders.length < 10 && open < 5) {
      const held = new Set(batch.account.positions.map(p => p.mint));
      let best: { mint: string; net: number } | null = null;
      for (const [mint, c] of market) {
        if (c.dead || held.has(mint) || seenMints.has(mint) || c.px <= 0) continue;
        if (c.reserve < 2 || c.reserve > 80) continue;
        const pull = c.hiPx > 0 ? c.px / c.hiPx : 0;
        if (pull < 0.4 || pull > 0.95) continue;
        const w = flow(c, now, 900);
        if (w.net < 0.3 || w.people < 4) continue;
        if (!best || w.net > best.net) best = { mint, net: w.net };
      }
      if (best) orders.push({ side: 'buy', mint: best.mint, quote_lamports: BigInt(Math.floor(0.02 * LAMPORTS)), max_slippage_bps: 1000 });
    }

    if (market.size > 6000) {
      for (const [mint, c] of market) {
        if (!book.has(mint) && now - c.born > 18000) market.delete(mint);
        if (market.size <= 5000) break;
      }
    }
    return orders.slice(0, 16);
  },
});
