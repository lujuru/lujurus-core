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
 const [g,c,rawRug]=await Promise.all([security,candles,rug].map(async u=>{
   if(!u)return null;
   try{const x=await read(u);if(u===security&&x?.code!==1){await new Promise(f=>setTimeout(f,700));return await read(u)}return x}catch{
    if(u===candles)return read(candles+'&token=base').catch(()=>null);
    return null
   }
 }));
 const r=rawRug?.mint===contract?rawRug:null;
 const v=Object.entries(g?.result||{}).find(([a])=>(sol?a:a.toLowerCase())===contract)?.[1]||{};
 const warnings=[],checks=[];
 if(!(p.liquidity?.usd>0))warnings.push('Liquidity unverified');
 if(sol&&!Array.isArray(r?.risks))checks.push(['RugCheck','Unknown']);

 const flag=(label,value)=>{const s=String(value?.status??value);checks.push([label,s==='1'?'Flagged':s==='0'?'Not flagged':'Unknown']);if(s==='1')warnings.push(label)};
 if(sol){flag('Mint authority',v.mintable);flag('Freeze authority',v.freezable);flag('Transfers blocked',v.non_transferable);flag('Balance authority',v.balance_mutable_authority);for(const t of (Array.isArray(r?.risks)?r.risks:[]))if(t?.name)warnings.push(String(t.name).slice(0,90))}
 else{flag('Honeypot',v.is_honeypot);flag('Sell restriction',v.cannot_sell_all);flag('Minting enabled',v.is_mintable);flag('Blacklist function',v.is_blacklisted);flag('Transfer pause capability',v.transfer_pausable);flag('Proxy contract',v.is_proxy);
 const tax=v.sell_tax;if(tax!=null&&tax!==''&&Number.isFinite(+tax)){checks.push(['Sell tax',(+tax*100).toFixed(2)+'%']);if(+tax>=.1)warnings.push('Sell tax ≥ 10%')}else checks.push(['Sell tax','Unknown'])}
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
 if(sol){const m=(Array.isArray(r?.markets)?r.markets:[]).map(x=>+x?.lp?.lpLockedPct).filter(Number.isFinite);if(m.length)lpLocked=Math.max(...m)}
 else if(Array.isArray(v.lp_holders)&&v.lp_holders.length)lpLocked=Math.min(100,100*v.lp_holders.reduce((n,h)=>n+((String(h.is_locked)==='1'||burn(h.address))?+h.percent||0:0),0));
 const ownerAddr=String(v.owner_address??'');
 const extra={launched:launched&&launched<Date.now()+864e5?launched:null,links,image:https(p.info?.imageUrl)?p.info.imageUrl:null,vol24:+p.volume?.h24||null,chg24:Number.isFinite(+p.priceChange?.h24)?+p.priceChange.h24:null,fdv:+p.fdv||null,
  description:String(r?.fileMeta?.description||v.metadata?.description||'').replace(/\s+/g,' ').trim().slice(0,700),lpLocked,
  creatorPct:Number.isFinite(+v.creator_percent)&&v.creator_percent!==''?100*v.creator_percent:null,
  renounced:sol?null:v.owner_address===undefined?null:(!ownerAddr||burn(ownerAddr)),
  answered:{GoPlus:!!Object.keys(v).length,RugCheck:sol?!!r:null,GeckoTerminal:Array.isArray(c?.data?.attributes?.ohlcv_list)},rugScore:Number.isFinite(+r?.score_normalised)?+r.score_normalised:null,insiders:r?.graphInsidersDetected??null,pools:pairs.filter(x=>x.chainId===chain).length};
 const out={assessment,...extra,at:Date.now(),chain,addr:contract,pair:p.pairAddress,name:p.baseToken.name,symbol:p.baseToken.symbol,quote:p.quoteToken?.symbol||chain,px:+p.priceUsd,liq:p.liquidity?.usd??null,buys:p.txns?.h24?.buys,sells:p.txns?.h24?.sells,cap:p.marketCap||null,creator:valid(creator)?creator:null,checks,warnings,days,sources:{'DEX Screener':'https://dexscreener.com/'+chain+'/'+p.pairAddress,GoPlus:security,GeckoTerminal:candles,...(rug?{RugCheck:rug}:{})}};
 out.grade=grade(out);return out
}

// A 1-10 score for a token, built only from what the scan could verify, plus a plain rug check.
// Unknowns score low rather than high: a coin has to show its safety to earn the points.
export function grade(r){
 const a=r.assessment||{},parts=[],add=(label,pts,max,note)=>parts.push({label,pts:Math.round(pts*10)/10,max,note});
 const flagged=r.checks.filter(x=>x[1]==='Flagged').length,unknown=r.checks.filter(x=>x[1]==='Unknown').length;
 const danger=/^Avoid/.test(a.verdict||'');
 add('Contract safety',danger?0:Math.max(0,2-flagged*.6-unknown*.2),2,danger?'Dangerous permission or rug flag':flagged?flagged+' flag'+(flagged>1?'s':'')+' raised':unknown?unknown+' check'+(unknown>1?'s':'')+' unavailable':'No flags in the checks');
 const liq=+r.liq||0;add('Liquidity',liq>=250e3?2:liq>=100e3?1.6:liq>=50e3?1.2:liq>=25e3?.8:liq>=10e3?.4:0,2,liq?'$'+Math.round(liq).toLocaleString('en-US')+' in the main pool':'No liquidity reported');
 const lp=r.lpLocked;add('Liquidity locked or burned',lp==null?.3:lp>=95?1.5:lp>=80?1.1:lp>=50?.6:0,1.5,lp==null?'Lock status unknown':Math.round(lp)+'% locked or burned');
 const top=a.topOutside;add('Holder spread',top==null?.4:top<15?1.5:top<25?1.1:top<40?.6:top<55?.2:0,1.5,top==null?'Top holders unavailable':'Top 10 wallets (not pools or burn) hold '+top.toFixed(1)+'%');
 const age=r.launched?(Date.now()-r.launched)/864e5:null;add('Age',age==null?.2:age>=180?1:age>=60?.8:age>=21?.6:age>=7?.35:.1,1,age==null?'Launch date unknown':'Pool opened '+(age<1?'today':Math.floor(age)+' days ago'));
 const tx=(+r.buys||0)+(+r.sells||0),turn=liq?(+r.vol24||0)/liq:0;add('Trading activity',tx>=1000&&turn>=.2?1:tx>=200&&turn>=.05?.6:tx>=30?.3:0,1,tx.toLocaleString('en-US')+' trades in 24h');
 const site=r.links?.some(x=>/website/i.test(x.label)),social=r.links?.some(x=>!/website/i.test(x.label));add('Website and socials',(site?.5:0)+(social?.5:0),1,site&&social?'Website and socials listed':site?'Website only':social?'Socials only':'None listed on DEX Screener');
 let score=parts.reduce((n,x)=>n+x.pts,0);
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
 return {missing,score,label,rug,rugReasons:[...new Set(rugReasons.length?rugReasons:caution)],parts}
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
