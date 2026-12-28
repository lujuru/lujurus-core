// Generated from claude-hq/public/token-check.js by tools/sync-research.sh. Edit the original, then re-run the script.
const chains={ethereum:[1,'eth'],base:[8453,'base'],bsc:[56,'bsc'],arbitrum:[42161,'arbitrum'],polygon:[137,'polygon_pos'],robinhood:[4663,'robinhood'],solana:[0,'solana']};
const valid=a=>typeof a==='string'&&/^(0x[\da-fA-F]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})$/.test(a);
const poolId=a=>valid(a)||/^0x[0-9a-f]{64}$/i.test(a);
export function normalize(raw){
 const value=String(raw??'').trim().replace(/[\u200B-\u200D\uFEFF]/g,'');
 const hits=[...new Set(value.split(/[?#]/,1)[0].match(/(?<![A-Za-z0-9])(?:0[xX][0-9A-Fa-f]{64}|0[xX][0-9A-Fa-f]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})(?![A-Za-z0-9])/g)||[])];
 return hits.length===1?hits[0].replace(/^0X/,'0x'):''
}
// Server side, identify HQ: several providers refuse requests without a User-Agent. Browsers send their own.
const headers=typeof document==='undefined'?{'User-Agent':'lujurus-core/1.0',Accept:'application/json'}:{Accept:'application/json'};
export async function read(url){
 const r=await fetch(url,{headers,redirect:'manual',credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(5700),cf:{cacheTtl:60}});
 if(!r.ok)throw Error('Provider unavailable');return r.json()
}
export async function inspect(address,network=''){
 const token=normalize(address);
 if(!poolId(token))return {error:'Paste one token address, explorer link or DEX Screener pair link.'};
 const addr=token.startsWith('0x')?token.toLowerCase():token;
 const eq=a=>addr.startsWith('0x')?a?.toLowerCase()===addr:a===addr;
 const hint=String(address).match(/dexscreener\.com\/([a-z0-9]+)\//i)?.[1]?.toLowerCase();
 const selected=network||hint;
 if(selected&&!Object.hasOwn(chains,selected))return {error:'Unsupported network. Try Ethereum, Solana, BNB Chain, Robinhood, Base, Arbitrum or Polygon.'};
 const dex='https://api.dexscreener.com/',direct=!!hint||addr.length===66;
 const netsToTry=selected?[selected]:addr.startsWith('0x')?Object.keys(chains).filter(n=>n!=='solana'):['solana'];
 const usable=p=>Object.hasOwn(chains,p?.chainId)&&(!selected||p.chainId===selected)&&valid(p.baseToken?.address)&&poolId(p.pairAddress)&&Number.isFinite(+p.priceUsd)&&+p.priceUsd>0;
 let listed=0;
 const fetchPairs=async(url,byPool=false)=>{
   try{
    const data=await read(dex+url);if(!data||(!Array.isArray(data)&&!('pairs' in data)))return [];
    listed++;
    return (Array.isArray(data)?data:data.pairs||[]).filter(p=>usable(p)&&(byPool&&hint==="solana"&&addr===addr.toLowerCase()?p.pairAddress.toLowerCase()===addr:eq(byPool?p.pairAddress:p.baseToken.address)));
   }catch{return []}
 };
 const batch=async byPool=>(await Promise.all(netsToTry.map(n=>fetchPairs((byPool?'latest/dex/pairs/':'tokens/v1/')+n+'/'+addr,byPool)))).flat();
 let pairs=direct?await batch(true):await fetchPairs('latest/dex/tokens/'+addr);
 if(!pairs.length&&!direct)pairs=await batch(false);
 if(!pairs.length&&!direct&&listed)pairs=await batch(true);
 if(!pairs.length&&direct&&valid(addr))pairs=await batch(false);
 if(!pairs.length)return {error:listed?'No priced pool found for this address. Check the chain or paste the DEX Screener link.':'DEX Screener did not respond. Try again.',retry:!listed};
 const nets=[...new Set(pairs.map(x=>x.chainId))];
 if(!selected&&nets.length>1)return {nets};
 const p=pairs.sort((a,b)=>(b.liquidity?.usd||0)-(a.liquidity?.usd||0))[0];
 const chain=p.chainId,[id,gt]=chains[chain],sol=chain==='solana';
 const contract=sol?p.baseToken.address:p.baseToken.address.toLowerCase();
 const security='https://api.gopluslabs.io/api/v1/'+(sol?'solana/token_security':'token_security/'+id)+'?contract_addresses='+contract;
 const candles='https://api.geckoterminal.com/api/v2/networks/'+gt+'/pools/'+p.pairAddress+'/ohlcv/day?aggregate=1&limit=31&currency=usd';
 const rug=sol?'https://api.rugcheck.xyz/v1/tokens/'+contract+'/report':null;
 const more=elsewhere(chain,contract,id,gt);
 const [g,c,rawRug]=await Promise.all([security,candles,rug].map(async u=>{
   if(!u)return null;
   try{const x=await read(u);if(u===security&&x?.code!==1){await new Promise(f=>setTimeout(f,700));return await read(u)}return x}catch{
    if(u===candles)return read(candles+'&token=base').catch(()=>null);
    return null
   }
 }));
 const seen=await more,r=rawRug?.mint===contract?rawRug:null;
 const v=Object.entries(g?.result||{}).find(([a])=>(sol?a:a.toLowerCase())===contract)?.[1]||{};
 const warnings=[],checks=[];
 if(!(p.liquidity?.usd>0))warnings.push('Liquidity unverified');
 if(sol&&!Array.isArray(r?.risks))checks.push(['RugCheck','Unknown']);

 const flag=(label,value)=>{const s=String(value?.status??value);checks.push([label,s==='1'?'Flagged':s==='0'?'Not flagged':'Unknown']);if(s==='1')warnings.push(label)};
 if(sol){flag('Mint authority',v.mintable);flag('Freeze authority',v.freezable);flag('Transfers blocked',v.non_transferable);flag('Balance authority',v.balance_mutable_authority);for(const t of (Array.isArray(r?.risks)?r.risks:[]))if(t?.name)warnings.push(String(t.name).slice(0,90))}
 else{flag('Honeypot',v.is_honeypot);flag('Sell restriction',v.cannot_sell_all);flag('Minting enabled',v.is_mintable);flag('Blacklist function',v.is_blacklisted);flag('Transfer pause capability',v.transfer_pausable);flag('Proxy contract',v.is_proxy);
 const tax=v.sell_tax;if(tax!=null&&tax!==''&&Number.isFinite(+tax)){checks.push(['Sell tax',(+tax*100).toFixed(2)+'%']);if(+tax>=.1)warnings.push('Sell tax ≥ 10%')}else checks.push(['Sell tax','Unknown'])}
 if(seen.sale){const x=seen.sale;checks.push(['Test sale',x.trap===true?'Flagged':x.trap===false?'Not flagged':'Unknown']);if(x.trap)warnings.push('Honeypot: a test sale failed');if(x.sellTax>=10&&!warnings.includes('Sell tax ≥ 10%'))warnings.push('Sell tax ≥ 10%')}
 const day=86400,end=Math.floor(Date.now()/86400000)*day;
 const rows=Array.isArray(c?.data?.attributes?.ohlcv_list)?c.data.attributes.ohlcv_list:[];
 const days=Array.from({length:30},(_,i)=>{const time=end-(30-i)*day,x=rows.find(y=>Array.isArray(y)&&y[0]===time);return x?.length>=6&&x.slice(1,6).every(Number.isFinite)&&x[5]>=0?x:[time]});
 const creator=v.creator_address||v.creators?.[0]?.address||v.creators?.[0]?.creator||r?.creator;
 const assessment=details(chain,contract,creator,v,r,p,checks,warnings);
 const launched=Math.min(...pairs.filter(x=>x.chainId===chain&&+x.pairCreatedAt>0).map(x=>+x.pairCreatedAt))||null;
 const https=u=>typeof u==='string'&&/^https:\/\/[^\s"<>]+$/.test(u);
 const links=[...(p.info?.websites||[]).map(w=>({label:String(w.label||'Website').slice(0,24),url:w.url})),...(p.info?.socials||[]).map(x=>({label:String(x.type||x.platform||'Social').slice(0,24),url:x.url}))].filter(x=>https(x.url)).slice(0,6);
 const burn=a=>/^0x0{40}$|^0x0{36}dead$|^1nc1nerator11111111111111111111111111111111$/i.test(String(a));
 let lpLocked=null;
 // Solana: the lock on the pool people actually trade in, plus the share locked across every pool.
 let lockedAll=null;
 if(sol){const m=(Array.isArray(r?.markets)?r.markets:[]).filter(x=>x?.lp&&Number.isFinite(+x.lp.lpLockedPct)),own=m.find(x=>x.pubkey===p.pairAddress);
  const size=x=>(+x.lp.quoteUSD||0)+(+x.lp.baseUSD||0),whole=m.reduce((n,x)=>n+size(x),0);
  if(whole>0)lockedAll=Math.min(100,100*m.reduce((n,x)=>n+Math.min(size(x),+x.lp.lpLockedUSD||0),0)/whole);
  lpLocked=own&&+own.lp.lpLockedPct>=(lockedAll??0)?+own.lp.lpLockedPct:lockedAll}
 else if(Array.isArray(v.lp_holders)&&v.lp_holders.length)lpLocked=Math.min(100,100*v.lp_holders.reduce((n,h)=>n+((String(h.is_locked)==='1'||burn(h.address))?+h.percent||0:0),0));
 const ownerAddr=String(v.owner_address??'');
 const extra={launched:launched&&launched<Date.now()+864e5?launched:null,links,image:https(p.info?.imageUrl)?p.info.imageUrl:null,vol24:+p.volume?.h24||null,chg24:Number.isFinite(+p.priceChange?.h24)?+p.priceChange.h24:null,fdv:+p.fdv||null,
  description:String([seen.listing?.description,r?.fileMeta?.description,v.metadata?.description].find(x=>x&&!/^\s*(deployed|launched|created|made|powered)\s+(using|with|on|via|by|from)\b.{0,60}$/i.test(x))||'').replace(/\s+/g,' ').trim().slice(0,700),lpLocked,lockedAll,seen,metadata:https(r?.tokenMeta?.uri)?r.tokenMeta.uri:https(v.metadata?.uri)?v.metadata.uri:null,launchpad:String(r?.launchpad?.name||seen.solana?.launchpad||seen.listing?.launchpad||(Array.isArray(v.launchpad_token)?'':v.launchpad_token?.launchpad_name)||'').slice(0,40)||null,linked:linkedWallets(r),
  creatorPct:Number.isFinite(+v.creator_percent)&&v.creator_percent!==''?100*v.creator_percent:null,
  renounced:sol?null:v.owner_address===undefined?null:(!ownerAddr||burn(ownerAddr)),
  answered:{'DEX Screener':true,GoPlus:!!Object.keys(v).length,RugCheck:sol?!!r:null,'honeypot.is':seen.asked.sale?!!seen.sale:null,Jupiter:sol?!!seen.solana:null,GeckoTerminal:Array.isArray(c?.data?.attributes?.ohlcv_list),CoinGecko:seen.listing?.coingecko?true:null},rugScore:Number.isFinite(+r?.score_normalised)?+r.score_normalised:null,insiders:r?.graphInsidersDetected??null,pools:pairs.filter(x=>x.chainId===chain).length};
 const out={assessment,...extra,at:Date.now(),chain,addr:contract,pair:p.pairAddress,name:p.baseToken.name,symbol:p.baseToken.symbol,quote:p.quoteToken?.symbol||chain,px:+p.priceUsd,liq:p.liquidity?.usd??null,buys:p.txns?.h24?.buys,sells:p.txns?.h24?.sells,cap:p.marketCap||null,creator:valid(creator)?creator:null,checks,warnings,days,sources:{'DEX Screener':'https://dexscreener.com/'+chain+'/'+p.pairAddress,GoPlus:'https://gopluslabs.io/token-security/'+(sol?'solana':id)+'/'+contract,GeckoTerminal:'https://www.geckoterminal.com/'+gt+'/pools/'+p.pairAddress,...(rug?{RugCheck:'https://rugcheck.xyz/tokens/'+contract,Jupiter:'https://jup.ag/tokens/'+contract}:{}),...(seen.asked.sale?{'honeypot.is':'https://honeypot.is/?address='+contract}:{})}};
 out.grade=grade(out);return out
}

// The other free sites a coin can be pasted into. Each answer is kept small; null means that site did not answer.
async function elsewhere(chain,contract,id,gt){
 const sol=chain==='solana',testable=['ethereum','bsc','base'].includes(chain),num=x=>x==null||x===''||!Number.isFinite(+x)?null:+x,ask=u=>read(u).catch(()=>null);
 const [hp,jup,info,ads]=await Promise.all([
  testable?ask('https://api.honeypot.is/v2/IsHoneypot?address='+contract+'&chainID='+id):null,
  sol?ask('https://lite-api.jup.ag/tokens/v2/search?query='+contract):null,
  ask('https://api.geckoterminal.com/api/v2/networks/'+gt+'/tokens/'+contract+'/info'),
  ask('https://api.dexscreener.com/orders/v1/'+chain+'/'+contract)]);
 const j=(Array.isArray(jup)?jup:[]).find(x=>x?.id===contract),a=info?.data?.attributes,day=j?.stats24h||{},vol=(+day.buyVolume||0)+(+day.sellVolume||0);
 const orders=Array.isArray(ads?.orders)?ads.orders:Array.isArray(ads)?ads:null;
 return {asked:{sale:testable},
  sale:hp&&(hp.honeypotResult||hp.simulationSuccess===false)?{trap:hp.simulationSuccess===false?null:!!hp.honeypotResult?.isHoneypot,buyTax:num(hp.simulationResult?.buyTax),sellTax:num(hp.simulationResult?.sellTax)}:null,
  solana:j?{verified:!!j.isVerified,real:vol>0?Math.min(100,100*((+day.buyOrganicVolume||0)+(+day.sellOrganicVolume||0))/vol):null,traders:num(day.numTraders),holders:num(j.holderCount),made:num(j.audit?.devMints),launchpad:j.launchpad||null,twitter:String(j.twitter||'').slice(0,200)||null}:null,
  listing:a?{coingecko:a.coingecko_coin_id||null,holders:num(a.holders?.count),description:String(a.description||'').slice(0,700),twitter:/^[\w/]{1,60}$/.test(a.twitter_handle||'')?a.twitter_handle:null,site:a.websites?.[0]||null,launchpad:a.launchpad_details?String(a.categories?.find(x=>/launchpad/i.test(x))||'').replace(/ launchpad$/i,''):null,themes:(a.categories||[]).map(String).filter(x=>!/launchpad/i.test(x)).slice(0,4)}:null,
  ads:orders?{takeover:orders.some(x=>x.type==='communityTakeover'&&x.status==='approved'),boosts:(ads.boosts||[]).reduce((n,x)=>n+(+x.amount||0),0)}:null}
}
// RugCheck's groups of wallets that sent the coin to each other. Often one person or team, sometimes an exchange or airdrop.
function linkedWallets(r){
 const nets=Array.isArray(r?.insiderNetworks)?r.insiderNetworks:[],supply=+r?.token?.supply;if(!nets.length||!(supply>0))return null;
 return {wallets:nets.reduce((n,x)=>n+(+x.size||0),0),pct:Math.min(100,100*nets.reduce((n,x)=>n+(+x.currentHolding||0),0)/supply)}
}

// HQ's own 1-10 score. Other sites' scores are never copied: only the facts they report are used, and each part is weighed here.
// Unknowns score low rather than high: a coin has to show its safety to earn the points.
export function grade(r){
 const a=r.assessment||{},parts=[],seen=r.seen||{},add=(label,pts,max,note)=>parts.push({label,pts:Math.round(Math.max(0,Math.min(max,pts))*10)/10,max,note});
 const step=(v,...rows)=>{for(const [min,pts] of rows)if(v>=min)return pts;return 0};
 const flagged=r.checks.filter(x=>x[1]==='Flagged').length,unknown=r.checks.filter(x=>x[1]==='Unknown').length;
 const danger=/^Avoid/.test(a.verdict||'');
 add('Contract safety',danger?0:2-flagged*.6-unknown*.2,2,danger?'Dangerous permission or rug flag':flagged?flagged+' flag'+(flagged>1?'s':'')+' raised':unknown?unknown+' check'+(unknown>1?'s':'')+' unavailable':seen.sale?.trap===false?'No flags, and a test sale went through':'No flags in the checks');
 const liq=+r.liq||0;add('Liquidity',step(liq,[250e3,1.5],[100e3,1.2],[50e3,.9],[25e3,.6],[10e3,.3]),1.5,liq?'$'+Math.round(liq).toLocaleString('en-US')+' in the main pool':'No liquidity reported');
 const lp=r.lpLocked,all=r.lockedAll,split=lp!=null&&all!=null&&lp-all>=20;
 add('Liquidity locked or burned',lp==null?.3:step(lp,[95,1.5],[80,1.1],[50,.6])-(split&&all<50?.3:0),1.5,lp==null?'Lock status unknown':Math.round(lp)+(lp===all?'% of all its liquidity':'% of the main pool')+(split?', '+Math.round(all)+'% across all pools':''));
 const top=a.topOutside,group=r.linked?.pct>=20?r.linked:null;
 add('Holder spread',(top==null?.4:top<15?1.5:top<25?1.1:top<40?.6:top<55?.2:0)-(group?.4:0),1.5,(top==null?'Top holders unavailable':'Top 10 wallets (not pools or burn) hold '+top.toFixed(1)+'%')+(group?'. '+group.wallets.toLocaleString('en-US')+' wallets that look linked hold '+group.pct.toFixed(0)+'%':''));
 const age=r.launched?(Date.now()-r.launched)/864e5:null;add('Age',age==null?.2:step(age,[180,1],[60,.8],[21,.6],[7,.35],[0,.1]),1,age==null?'Launch date unknown':'Pool opened '+(age<1?'today':Math.floor(age)+' days ago'));
 const tx=(+r.buys||0)+(+r.sells||0),turn=liq?(+r.vol24||0)/liq:0,real=seen.solana?.real;
 add('Real trading',(tx>=1000&&turn>=.2?1.25:tx>=200&&turn>=.05?.8:tx>=30?.35:0)*(real==null?1:.5+.5*Math.min(1,real/40)),1.25,tx.toLocaleString('en-US')+' trades in 24h'+(real==null?'':', '+real.toFixed(0)+'% of the volume looks like real people'));
 const known=(r.days||[]).filter(x=>x.length>=6),high=known.length?Math.max(...known.map(x=>x[2]),r.px):null,off=high&&known.length>=5?100*(1-r.px/high):null;
 const noChart=r.answered?.GeckoTerminal===false;
 add('Price trend',off==null?(noChart?.75:.2):off<25?.75:off<50?.5:off<75?.25:0,.75,off==null?(noChart?'Daily prices did not load, so this part is left out':'Too little price history'):off<1?'At its high for the last '+known.length+' days':off.toFixed(0)+'% below its high of the last '+known.length+' days');
 const site=!!(r.links?.some(x=>/website/i.test(x.label))||seen.listing?.site),social=!!(r.links?.some(x=>!/website/i.test(x.label))||seen.listing?.twitter||seen.solana?.twitter),listed=!!(seen.solana?.verified||seen.listing?.coingecko);
 add('Known project',(site?.15:0)+(social?.15:0)+(listed?.2:0),.5,[site&&'website',social&&'socials',seen.listing?.coingecko&&'on CoinGecko',seen.solana?.verified&&'verified by Jupiter'].filter(Boolean).join(', ').replace(/^./,x=>x.toUpperCase())||'No website, socials or listings found');
 if(noChart&&off==null){const p=parts.find(x=>x.label==='Price trend');p.pts=0;p.max=0}   // not the coin's fault: score it on the rest
 const outOf=parts.reduce((n,x)=>n+x.max,0);
 let score=parts.reduce((n,x)=>n+x.pts,0)*10/outOf;
 const rugReasons=[];
 if(danger)rugReasons.push(...(a.reasons||[]).filter(x=>/honeypot|sell|transfers blocked|owner can change|buying blocked|freeze|rug/i.test(x)));
 if(liq<5000)rugReasons.push('Almost no liquidity to sell into');
 const caution=[];
 if(lp!=null&&lp<50)caution.push('Most liquidity is not locked or burned, so it can be pulled');
 if(top!=null&&top>=40)caution.push('Top wallets hold '+top.toFixed(0)+'% of supply');
 if(r.creatorPct>=10)caution.push('Creator still holds '+r.creatorPct.toFixed(1)+'%');
 if(r.renounced===false)caution.push('Contract has an owner who may control settings');
 if(flagged)caution.push(...r.warnings.filter(x=>!rugReasons.includes(x)).slice(0,4));
 if(liq&&liq<25e3)caution.push('Thin liquidity: selling moves the price a lot');
 const blind=unknown>=Math.max(3,r.checks.length-1);
 if(blind)caution.push('Security checks did not load, so contract safety is unverified');
 const rug=rugReasons.length||(a.verdict||'').startsWith('Avoid')?'Fail':blind?'Unverified':caution.length?'Caution':'Pass';
 if(rug==='Fail')score=Math.min(score,2);
 score=Math.max(1,Math.min(10,Math.round(score*10)/10));
 const label=rug==='Fail'?'Likely rug or trap':score>=8?'Strong for a memecoin':score>=6.5?'Decent':score>=4.5?'Risky':'High risk';
 // GoPlus and RugCheck feed the score. When one does not answer the score drops, so say it is not final.
 const missing=['GoPlus','RugCheck'].filter(k=>r.answered?.[k]===false);
 return {missing,score,label,rug,rugReasons:[...new Set(rugReasons.length?rugReasons:caution)],parts,take:opinion(r,parts,{rug,off,real,group,split,all})}
}
// The reasoning in a few plain sentences: what carries the score, what holds it back, and where the sites disagree.
function opinion(r,parts,x){
 const low=k=>k[0].toLowerCase()+k.slice(1),part=n=>parts.find(p=>p.label===n),out=[],good=parts.filter(p=>p.max>=1&&p.pts>=p.max*.8).map(p=>low(p.label)),bad=parts.filter(p=>p.max>0&&p.pts<=p.max*.45).map(p=>low(p.label));
 out.push(x.rug==='Fail'?'I would stay away from this one. A check found something that can cost you the whole position.':(good.length?'Strongest: '+good.slice(0,3).join(', ')+'.':'Nothing here stands out as strong.')+(bad.length?' Weakest: '+bad.slice(0,3).join(', ')+'.':''));
 if(x.real!=null&&x.real<15)out.push('Only '+x.real.toFixed(0)+'% of the day\'s volume looks like real people to Jupiter. The rest looks like bots, so the activity is weaker than it seems.');
 if(x.split)out.push('The main pool is locked, but only '+Math.round(x.all)+'% of the liquidity across all pools is. The rest can leave.');
 if(x.group)out.push('RugCheck links '+x.group.wallets.toLocaleString('en-US')+' wallets holding '+x.group.pct.toFixed(0)+'% together. That can be one team, an exchange or an airdrop.');
 if(x.off>=75)out.push('It has already lost '+x.off.toFixed(0)+'% from its recent high.');
 if(r.seen?.ads?.boosts>0&&part('Real trading').pts<.7)out.push('Its DEX Screener boosts are paid ads, not interest.');
 const made=r.seen?.solana?.made;if(made>=20&&made<1000)out.push('Its developer has launched '+made+' coins. Serial launchers usually abandon most of them.');
 return out.slice(0,5)
}

const explorers={ethereum:'etherscan.io',bsc:'bscscan.com',base:'basescan.org',solana:'solscan.io',robinhood:'www.robinscan.com',arbitrum:'arbiscan.io',polygon:'polygonscan.com'};
const rpcs={ethereum:'https://ethereum-rpc.publicnode.com',bsc:'https://bsc-rpc.publicnode.com',base:'https://base-rpc.publicnode.com',robinhood:'https://rpc.mainnet.chain.robinhood.com',solana:'https://api.mainnet-beta.solana.com',arbitrum:'https://arbitrum-one-rpc.publicnode.com',polygon:'https://polygon-bor-rpc.publicnode.com'};
const explorer=(chain,address)=>'https://'+explorers[chain]+(chain==='solana'?'/account/':'/address/')+address;
const matches=(chain,x)=>valid(x)&&((chain==='solana')!==x.startsWith('0x'));
async function rpc(chain,method,params){
 const r=await fetch(rpcs[chain],{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params}),redirect:'manual',credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(5200)});
 if(!r.ok)throw Error();const data=await r.json();if(data.error)throw Error();return data.result
}
const maybe=p=>p.catch(()=>null);
const hex=x=>typeof x==='string'&&/^0x[\da-f]+$/i.test(x)?Number(BigInt(x)):null;
export async function inspectWallet(raw,chain){
 const address=String(raw).trim();
 if(!Object.hasOwn(chains,chain)||!matches(chain,address))return {error:'Enter a single public address for the chosen chain. Never paste keys or recovery words.'};
 const sol=chain==='solana',name={ethereum:'ETH',base:'ETH',bsc:'BNB',arbitrum:'ETH',polygon:'POL',solana:'SOL',robinhood:'ETH'}[chain];
 const info={chain,address,at:Date.now(),explorer:explorer(chain,address),facts:[],flags:[],unknown:[]};
 const fact=(label,value)=>info.facts.push([label,String(value)]);
 if(sol){
  const [history,balance,account]=await Promise.all([maybe(rpc(chain,'getSignaturesForAddress',[address,{limit:50}])),maybe(rpc(chain,'getBalance',[address])),maybe(rpc(chain,'getAccountInfo',[address,{encoding:'jsonParsed',dataSlice:{offset:0,length:0}}]))]);
  if(Number.isFinite(balance?.value))fact('Balance',(balance.value/1e9).toLocaleString('en-US',{maximumFractionDigits:8})+' SOL');else info.unknown.push('Balance');
  if(Array.isArray(history)){
   fact('Recent signatures sampled',history.length);
   fact('Failed in sample',history.filter(x=>x.err).length);
   if(history[0]?.blockTime)fact('Latest sampled activity',new Date(history[0].blockTime*1000).toISOString());
  }else info.unknown.push('Activity');
  if(account?.value?.executable)info.flags.push('Executable program address');
  if(account?.value?.owner)fact('Owner program',account.value.owner);
  const permits=await Promise.all(['TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA','TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'].map(programId=>maybe(rpc(chain,'getTokenAccountsByOwner',[address,{programId},{encoding:'jsonParsed'}]))));
  const accounts=permits.flatMap(p=>Array.isArray(p?.value)?p.value:[]).map(x=>x?.account?.data?.parsed?.info).filter(Boolean);
  if(permits.some(v=>Array.isArray(v?.value)))fact('Token accounts checked',accounts.length);
  const delegates=accounts.filter(x=>x.delegate&&Number(x.delegatedAmount?.amount)>0);
  if(delegates.length)info.flags.push(delegates.length+' token accounts have delegated spending permissions. Verify the delegates.');
  if(accounts.some(x=>x.state==='frozen'))info.flags.push('Frozen token accounts found');
  if(permits.some(v=>!Array.isArray(v?.value)))info.unknown.push('Complete token delegate coverage');
  info.unknown.push('Scam listings');
 }else{
  const riskURL='https://api.gopluslabs.io/api/v1/address_security/'+address+'?chain_id='+chains[chain][0];
  const [count,balance,code,report]=await Promise.all([maybe(rpc(chain,'eth_getTransactionCount',[address,'latest'])),maybe(rpc(chain,'eth_getBalance',[address,'latest'])),maybe(rpc(chain,'eth_getCode',[address,'latest'])),maybe(read(riskURL))]);
  if(hex(count)!=null)fact('Account nonce · not total transfers',hex(count));else info.unknown.push('Activity');
  if(hex(balance)!=null)fact('Native balance',(hex(balance)/1e18).toLocaleString('en-US',{maximumFractionDigits:8})+' '+name);else info.unknown.push('Balance');
  if(typeof code==='string')fact('Account code',code==='0x'?'No code detected':'Contract or delegated code present');else info.unknown.push('Account code');
  const data=report?.code==1?report.result:null;
  for(const [k,label] of Object.entries({phishing_activities:'Phishing',honeypot_related_address:'Honeypot involvement',stealing_attack:'Theft',blacklist_doubt:'Blacklist warning',money_laundering:'Money laundering',malicious_mining_activities:'Malicious mining'})){
   if(String(data?.[k])==='1')info.flags.push(label);else if(String(data?.[k])!=='0')info.unknown.push(label)
  }
  if(+data?.number_of_malicious_contracts_created>0)info.flags.push('Associated malicious contracts');
  info.riskURL=riskURL;
  const host={ethereum:'eth.blockscout.com',base:'base.blockscout.com',robinhood:'robinhoodchain.blockscout.com',arbitrum:'arbitrum.blockscout.com',polygon:'polygon.blockscout.com'}[chain];
  const tx=host?await maybe(read('https://'+host+'/api/v2/addresses/'+address+'/transactions')):null;
  if(Array.isArray(tx?.items)&&tx.items.length){
   fact('Latest indexed transaction',tx.items[0].timestamp||'Unknown');
   if(tx.items.every(t=>['ok','error'].includes(t.status)))fact('Failed in latest '+tx.items.length+' indexed transactions',tx.items.filter(t=>t.status==='error').length);
   else info.unknown.push('Transaction outcomes');
   if(!tx.items[0].timestamp)info.unknown.push('Latest transaction time');
  }else info.unknown.push('Recent transaction history');
  info.unknown.push('Token allowances');
 }
 return info
}
function details(chain,contract,creator,v,r,p,checks,warnings){
 const sol=chain==='solana';
 const account=x=>matches(chain,x)?x:null;
 const actor=account(creator)||account(r?.creator);
 const owner=account(sol?v.metadata?.update_authority||r?.tokenMeta?.updateAuthority:v.owner_address);
 const source=Array.isArray(v.holders)&&v.holders.length?v.holders:null;
 const rows=source||r?.topHolders||[],holders=[],seen=new Set();
 for(const h of Array.isArray(rows)?rows:[]){
   const a=account(sol?h.owner||h.account||h.address:h.address);
   const id=sol?h.token_account||h.address||a:a?.toLowerCase();
   const value=source?h.percent:h.pct;
   const pct=Number(value)*(source?100:1);
   if(!a||seen.has(id)||value==null||value===''||!(pct>=0&&pct<=100))continue;
   seen.add(id);holders.push({address:a,pct,tag:typeof h.tag==='string'?h.tag.slice(0,40):'',url:explorer(chain,a)});
 }
 holders.sort((a,b)=>b.pct-a.pct);holders.splice(10);
 const marketText=JSON.stringify(Array.isArray(r?.markets)?r.markets:[]);
 const poolish=h=>h.address===p.pairAddress||marketText.includes(h.address)||/pool|pair|lp|liquidity|burn|dead|null|lock|raydium|pump\.?fun|amm|bonding/i.test(h.tag)||/^0x0{40}$|^0x0{36}dead$/i.test(h.address);
 const outside=holders.filter(h=>!poolish(h));
 const sum=holders.reduce((n,h)=>n+h.pct,0);
 if(sum>100.01)holders.length=0;
 const total=holders.length?sum:null;
 if(!sol){
  for(const [field,label,flagged] of [['is_open_source','Unverified contract source','0'],['owner_change_balance','Owner can change balances','1'],['hidden_owner','Hidden owner','1'],['slippage_modifiable','Tax can change','1'],['cannot_buy','Buying blocked','1']]){
    const x=String(v[field]),status=x===flagged?'Flagged':['0','1'].includes(x)?'Not flagged':'Unknown';
    checks.push([label,status]);if(status==='Flagged')warnings.push(label)
  }
 }else if(Array.isArray(r?.risks)&&r.mint===contract)checks.push(['RugCheck report',r.risks.length?'Flags reported':'No flags returned']);
 const danger=warnings.some(x=>/honeypot|sell restriction|transfers blocked|owner can change|buying blocked|sell tax ≥|freeze authority|rugged/i.test(x))||r?.rugged===true;
 const gaps=[];
 if(checks.some(x=>x[1]==='Unknown'))gaps.push('contract checks');
 if(!actor)gaps.push('creator');if(!owner)gaps.push(sol?'metadata authority':'owner');
 if(holders.length<10)gaps.push('top ten accounts');
 const reasons=[...new Set(warnings)];
 if(r?.rugged)reasons.push('RugCheck records a rug');
 if(p.liquidity?.usd>0&&p.liquidity.usd<25000)reasons.push('Pool below $25,000 liquidity');
 if(total>=50)reasons.push('Listed accounts control at least half the supply, including any pools or burn addresses');
 const verdict=danger?'Avoid · high risk':reasons.length?'Risk flags found':gaps.length?'Some checks could not be read':'No major flags found';
 return {topOutside:holders.length?outside.reduce((n,h)=>n+h.pct,0):null,actor,actorUrl:actor&&explorer(chain,actor),owner,ownerUrl:owner&&explorer(chain,owner),ownerLabel:sol?'Metadata update authority':'Contract owner',holders,total,holderCount:Number(v.holder_count||r?.totalHolders)||null,holderSource:source?'GoPlus':'RugCheck',reasons,gaps,verdict}
}
