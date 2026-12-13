import {useEffect, useState} from 'react';
import {Link} from 'react-router-dom';
import {api, currentUser, D, fmt, type Wallet} from './api';
import {useCommand} from './hooks';
import Modal from './Modal';
import './Insights.css';

type Point = {time:string;price:string};
type Ticket = {id:string;stake:string;entry:string;exit:string|null;openedAt:string;expiresAt:string;direction:string;status:string;payout:string|null};
type Book = {active:Ticket[];history:Ticket[];next:string|null};
type Market = {points:Point[];serverTime:string};
const ms = Date.parse;

function SpotChart({points, ticket, now}:{points:Point[];ticket?:Ticket;now:number}) {
  const start = ticket ? ms(ticket.openedAt)-30000 : now-300000;
  const end = ticket ? ms(ticket.expiresAt)+10000 : now+3000;
  const values = points.filter(p=>ms(p.time)>=start && ms(p.time)<=end);
  if(!values.length) return <p>{ticket&&now>=ms(ticket.expiresAt)?'Checking the expiry price. If it cannot be verified within 15 minutes of expiry, your stake is refunded.':'Waiting for Bybit spot trades…'}</p>;
  const prices=values.map(p=>Number(p.price));
  if(ticket) prices.push(Number(ticket.entry));
  const low=Math.min(...prices), high=Math.max(...prices);
  const x=(t:number)=>8+580*(t-start)/(end-start);
  const y=(v:number)=>high===low?135:238-200*(v-low)/(high-low);
  const last=values[values.length-1];
  return <><svg viewBox="0 0 700 280" role="img" aria-label="BTC/USDT spot trades on Bybit" className="spot-plot">
    {[0,.25,.5,.75,1].map(i=><g key={i}><path d={'M8 '+(38+200*i)+' H595'} stroke="var(--chart-grid)"/>
      {(high!==low||i===.5)&&<text x="604" y={43+200*i}>{(high-i*(high-low)).toFixed(2)}</text>}</g>)}
    {ticket&&<g stroke="var(--muted)" strokeDasharray="5 5">
      <path d={'M8 '+y(+ticket.entry)+' H595'}/><path d={'M'+x(ms(ticket.expiresAt))+' 28 V250'}/>
      <circle cx={x(ms(ticket.openedAt))} cy={y(+ticket.entry)} r="5" fill="var(--text)"/>
      <text x="568" y="18" textAnchor="end" stroke="none">Expiry</text></g>}
    <polyline points={values.map(p=>x(ms(p.time))+','+y(+p.price)).join(' ')} fill="none" stroke="currentColor" strokeWidth="3" strokeLinejoin="round"/>
    <circle cx={x(ms(last.time))} cy={y(+last.price)} r="5" fill="currentColor"/>
    {[0,.5,1].map(i=><text key={i} x={8+i*580} y="272" textAnchor={i===0?'start':i===1?'middle':'end'}>{new Date(start+i*(end-start)).toISOString().slice(11,19)}</text>)}
  </svg><small>UTC · Dashed lines mark entry price and expiry when a position is selected.</small></>;
}
export default function UpDown(){
  const user=currentUser();
  const [market,setMarket]=useState<Market>(),[book,setBook]=useState<Book>(),[balance,setBalance]=useState('0');
  const [stake,setStake]=useState('10'),[direction,choose]=useState(''),[id,select]=useState('');
  const [offline,setOffline]=useState(false),[page,setPage]=useState<Book>();
  async function refresh(){
    if(!user)return;
    const [positions,wallets]=await Promise.all([api<Book>('/binary'),api<Wallet[]>('/balances')]);
    setBook(positions);
    setBalance(wallets.find(w=>w.kind==='Unified Trading'&&w.asset==='USDT')?.available??'0');
  }
  const command=useCommand(refresh);
  useEffect(()=>{
    let disposed=false, timer=0, n=0;
    async function load(){
      try{
        const data=await api<Market>('/binary/market');
        if(disposed)return;
        setMarket(data);
        if(n++%3===0)await refresh();
        setOffline(false);
      }catch{setOffline(true);}
      finally{if(!disposed)timer=window.setTimeout(load,1000);}
    }
    void load();
    return ()=>{disposed=true;clearTimeout(timer);};
  },[user?.id]);
  const ticket=book?.active.find(t=>t.id===id)??book?.active[0];
  const last=market?.points.at(-1);
  const now=market?ms(market.serverTime):Date.now();
  const stale=offline||!last||now-ms(last.time)>5000;
  const pending=ticket&&now>=ms(ticket.expiresAt);
  const change=ticket&&last?D(last.price).cmp(ticket.entry)*(ticket.direction==='Up'?1:-1):0;
  const result=stale?'Waiting for fresh prices':pending?'Settling':!ticket?'Live':change>0?'Winning':change<0?'Losing':'Tied';
  const valid=/^\d{1,4}(\.\d{1,2})?$/.test(stake)&&D(stake).gte(1)&&D(stake).lte(1000);
  const payout=valid?D(stake).mul('1.9').toString():'0';
  const history=page??book;
  return <main className="insights">
    <div className="eyebrow">BTC / USDT · BYBIT SPOT · DEMO</div><h1>Up or down?</h1>
    <div className="insight-grid"><section className="insight-card" data-result={result}>
      <div className="insight-row"><strong className="big-price">{fmt(last?.price)} USDT</strong><b role="status">{result}</b></div>
      {ticket&&<div className="insight-row"><span>{ticket.direction} · Entry {fmt(ticket.entry)}</span><strong>{pending?'Awaiting final price':Math.ceil((ms(ticket.expiresAt)-now)/1000)+'s left'}</strong></div>}
      <SpotChart points={market?.points??[]} ticket={ticket} now={now}/>
    </section><section className="insight-card"><h2>Next 5 minutes</h2>
      <p>Choose where BTC will finish relative to your entry. A tie refunds the stake.</p>
      <label>Stake in USDT<input inputMode="decimal" value={stake} onChange={e=>setStake(e.target.value)}/></label>
      <div className="insight-row"><span>Available</span><strong>{fmt(balance)}</strong></div>
      <div className="insight-row"><span>Win · 1.90× total</span><strong>{fmt(payout,3)}</strong></div>
      <div className="insight-row"><span>Maximum loss</span><strong>{valid?stake:'—'}</strong></div>
      {user?<div className="insight-row prediction-actions">{['Up','Down'].map(d=><button key={d} className="button" disabled={stale||!valid||command.busy||D(balance).lt(stake)} onClick={()=>choose(d)}>{d==='Up'?'↑ Up':'↓ Down'}</button>)}</div>:<Link to="/login" className="button">Sign in to participate</Link>}
      {!valid&&<p>Enter 1–1,000 USDT, up to two decimals.</p>}
      {user&&valid&&D(balance).lt(stake)&&<Link to="/assets">Transfer USDT to Unified Trading</Link>}
      {command.error&&<p role="alert">{command.error}</p>}{command.canRetry&&<button onClick={command.retry}>Retry original request</button>}
    </section></div>
    {direction&&<Modal title={'Confirm '+direction} close={()=>choose('')}><p>Stake {stake} USDT at the latest Bybit price when accepted. No early close. Win {payout} USDT including stake, or lose {stake} USDT. Missing prices for 15 minutes after expiry trigger a refund.</p>
      <button className="button" disabled={command.busy||stale} onClick={async()=>{if(await command.run('/binary',{direction,stake},'Position opened'))select('');choose('');}}>Confirm position</button></Modal>}
    {user&&<><section className="insight-card"><h2>Active positions</h2>
      {!book?.active.length&&<p>No active positions</p>}
      {book?.active.map(t=><button className="insight-row pick" aria-pressed={t.id===ticket?.id} key={t.id} onClick={()=>select(t.id)}><strong>{t.direction} · {fmt(t.stake,2)} USDT</strong><span>Entry {fmt(t.entry)}</span><span>{now>=ms(t.expiresAt)?'Pending since':'Expires'} {t.expiresAt.slice(11,19)} UTC</span></button>)}</section>
      <section className="insight-card"><h2>Settled positions</h2>
      {!history?.history.length&&<p>No results yet</p>}
      {history?.history.map(t=><div className="insight-row settled" key={t.id}><span>{t.expiresAt.slice(0,19).replace('T',' ')} UTC · {t.direction}</span><span>{fmt(t.entry)} → {fmt(t.exit)}</span><strong>{t.status} · {D(t.payout??0).sub(t.stake).toString()} USDT net</strong></div>)}
      {page&&<button onClick={()=>setPage(undefined)}>Latest</button>}
      {history?.next&&<button onClick={async()=>setPage(await api<Book>('/binary?before='+history.next))}>Older results</button>}</section></>}
  </main>;
}
