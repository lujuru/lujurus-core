// Is there a real coin here, or filler? Counts what can be seen on the market, never guesses. An unknown fact is not a sign.
// John, Dec 28: no age limit and no hard picture rule. A new coin can be early or a rug, and an old one can wake up: tell them apart.
//   Any age         4 of the 8 signs
//   Blank coin      no picture and no links: all 6 of the others
//   1 to 6 hours    5 signs
//   Under an hour   7 signs, and always 300 holders, locked liquidity and a clean developer (5 of 45 such coins made money without this)
// The numbers are a careful first guess. The diary records every trade, so they can be judged later.
export function signsOfLife(d, f) {
  const t = d.tx?.h1 || {}, buys = +t.buys || 0, sells = +t.sells || 0, n = buys + sells;
  const all = [
    ['picture', !!d.image, 'a picture'],
    ['links', d.socials >= 1, 'socials or a website'],
    ['holders', f.holders >= 300, '300 or more holders'],
    ['trades', n >= 60 && sells / n >= 0.15 && buys / n >= 0.4, 'people buying and selling'],
    ['volume', d.liq > 0 && (+d.vol?.h1 || 0) >= 0.1 * d.liq, 'real volume this hour'],
    ['lock', f.lpLocked >= 50, 'locked liquidity'],
    ['dev', f.devPct != null && f.devPct <= 4 && !(f.insiders > 0) && !(f.networkWallets >= 4), 'a clean developer'],
    ['spread', f.top10 != null && f.top10 < 30, 'no small group holding it'],
  ];
  const has = new Set(all.filter(x => x[1]).map(x => x[0])), blank = !has.has('picture') && !has.has('links'), age = f.ageMin, young = age == null || age < 60;
  const need = young ? 7 : blank ? 6 : age < 360 ? 5 : 4, must = young ? ['holders', 'lock', 'dev'] : [];
  return { ok: has.size >= need && must.every(k => has.has(k)), n: has.size, of: all.length, need, blank, young, yes: all.filter(x => x[1]).map(x => x[2]), no: all.filter(x => !x[1]).map(x => x[2]) };
}
