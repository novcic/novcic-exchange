import {useEffect,useState} from 'react';
import {api,D,fmt} from './api';
import './Insights.css';

type Value={time:string;btc:string;usdt:string;index:string|null;equity:string|null;unrealized:string|null;earn:string|null;amm:string|null};
type Series=keyof Value|'allocation';
function btcShare(v:Value){
  if(!v.index)return null;
  const btc=D(v.btc).mul(v.index),total=btc.plus(v.usdt);
  return total.gt(0)?btc.div(total).mul(100):null;
}
type Row={id:string;createdAt:string;asset:string;wallet:string;reason:string;availableDelta:string;lockedDelta:string;referenceId:string};
type Outcome={time:string;product:string;instrument:string;net:string|null;seconds:string};
type Data={current:Value;history:Value[];transactions:Row[];outcomes:Outcome[];fills:{time:string;instrument:string;fee:string;feeAsset:string;volume:string}[]};
const sum=(values:string[])=>values.reduce((a,b)=>a.plus(b),D(0));
const date=(days=0)=>new Date(Date.now()-days*86400000).toISOString().slice(0,10);
const utc=(time:string)=>time.slice(0,19).replace('T',' ');
const csv=(rows:Row[])=>{
  const fields:(keyof Row)[]=['id','createdAt','wallet','asset','reason','availableDelta','lockedDelta','referenceId'];
  const escape=(s:string)=>'"'+(/^[=+@\-\t\r]/.test(s)&&!/^[-]?\d+(\.\d+)?$/.test(s)?"'":'')+s.replaceAll('"','""')+'"';
  const blob=new Blob([[fields.join(','),...rows.map(row=>fields.map(f=>escape(row[f])).join(','))].join('\r\n')],{type:'text/csv;charset=utf-8'});
  const link=document.createElement('a');
  link.href=URL.createObjectURL(blob);link.download='novcic-transactions-'+date()+'.csv';link.click();
  window.setTimeout(()=>URL.revokeObjectURL(link.href),1000);
};
function Trend({points}:{points:{time:string;value:string|null}[]}){
  const available=points.flatMap(p=>p.value===null?[]:[Number(p.value)]);
  const high=Math.max(...available),low=Math.min(...available);
  const [hover,setHover]=useState<number>();
  const selected=points[hover??-1]??points.at(-1);
  if(!available.length)return <p>No verified points in this period.</p>;
  return <><div className="insight-row"><strong>{selected?.value==null?'—':fmt(selected.value,6)}</strong><span>{selected&&utc(selected.time)} UTC</span></div>
    <svg viewBox="0 0 640 155" className="spot-plot" role="img" aria-label="History in observation order">
      {[10,75,140].map(y=><path key={y} d={'M0 '+y+' H640'} stroke="var(--border)"/>)}
      <path stroke="currentColor" strokeWidth="2.5" fill="none" d={points.map((p,i)=>p.value===null?'':(i&&points[i-1].value!==null?'L':'M')+(4+632*i/Math.max(1,points.length-1))+' '+(high===low?75:140-130*(+p.value-low)/(high-low))).join(' ')}/>
      {points.map((p,i)=>p.value!==null&&(points[i-1]?.value==null&&points[i+1]?.value==null||p===selected)?
        <circle key={i} cx={4+632*i/Math.max(1,points.length-1)} cy={high===low?75:140-130*(+p.value-low)/(high-low)} r="4" fill="currentColor"/>:null)}
    </svg><input aria-label="Inspect historical observation" type="range" min="0" max={points.length-1} value={hover??points.length-1} onChange={e=>setHover(+e.target.value)} style={{width:'100%'}}/>
    <small>Observation order · {points.length} records · Range {fmt(String(low),4)} to {fmt(String(high),4)}</small></>;
}
export default function Analytics(){
  const [from,start]=useState(date(29)),[to,end]=useState(date()),[data,setData]=useState<Data>(),[error,fail]=useState('');
  const [search,filter]=useState(''),[page,go]=useState(0),[product,pick]=useState('All'),[symbol,setSymbol]=useState('All');
  const [series,plot]=useState<Series>('equity'),[reload,tick]=useState(0);
  useEffect(()=>{
    let live=true;
    fail('');setData(undefined);go(0);
    if(!from||!to||from>to){fail('Choose a valid UTC date range.');return;}
    void api<Data>('/analytics?from='+from+'&to='+to).then(v=>{if(live)setData(v);}).catch(e=>{if(live)fail(e.message);});
    return ()=>{live=false;};
  },[from,to,reload]);
  const v=data?.current;
  const outcomes=data?.outcomes.filter(o=>(product==='All'||o.product===product)&&(symbol==='All'||o.instrument===symbol))??[];
  const measured=outcomes.filter(o=>o.net!==null);
  const trades=data?.fills.filter(f=>symbol==='All'||f.instrument===symbol)??[];
  const rows=data?.transactions.filter(t=>Object.values(t).join(' ').toLowerCase().includes(search.toLowerCase()))??[];
  const total=(reason:string,asset:string)=>sum((data?.transactions??[]).filter(t=>t.reason===reason&&t.asset===asset).map(t=>D(t.availableDelta).plus(t.lockedDelta).toString()));
  const allocation=v?btcShare(v):null;
  let running=D(0),peak=D(0),drawdown=D(0);
  const results=outcomes.map(o=>{
    if(o.net===null)return {time:o.time,value:null};
    running=running.plus(o.net);
    if(running.gt(peak))peak=running;
    if(peak.minus(running).gt(drawdown))drawdown=peak.minus(running);
    return {time:o.time,value:running.toString()};
  });
  return <main className="insights"><div className="eyebrow">ACCOUNT · UTC</div><h1>Analytics</h1>
    <div className="insight-row"><label>From<input type="date" value={from} onChange={e=>start(e.target.value)}/></label>
    <label>Through<input type="date" value={to} onChange={e=>end(e.target.value)}/></label>
    {[7,30,90,365].map(n=><button className="outline-button" key={n} onClick={()=>{start(date(n-1));end(date());}}>{n}D</button>)}
    <button className="button" onClick={()=>tick(reload+1)}>Refresh</button></div>
    {error?<p role="alert">{error}</p>:!data||!v?<p>Loading account activity…</p>:<>
      <div className="stats">{[['Current equity',v.equity],['Open derivatives value / P&L',v.unrealized],['Lifetime Earn income',v.earn],['Lifetime AMM P&L',v.amm]].map(([title,value])=><section className="insight-card" key={title}><small>{title}</small><h2>{fmt(value)} USD</h2></section>)}</div>
      <div className="insight-grid"><section className="insight-card">
        <div className="insight-row"><h2>Account history</h2><select aria-label="History series" value={series} onChange={e=>plot(e.target.value as Series)}>
          {Object.entries({equity:'Equity · USD',allocation:'BTC share · %',btc:'Wallet BTC',usdt:'Wallet USDT',earn:'Earn · USD',amm:'AMM · USD',unrealized:'Open derivatives · USD'}).map(([key,name])=><option key={key} value={key}>{name}</option>)}</select></div>
        <Trend key={series} points={data.history.map(h=>({time:h.time,value:series==='allocation'?btcShare(h)?.toString()??null:h[series]}))}/>
        <p>Wallet history includes reconstructed daily balances. Missing prices and unverified valuations appear as gaps.</p>
      </section><section className="insight-card"><h2>Spot wallets now</h2>
        <strong>{allocation?allocation.toFixed(1)+'% BTC':'No priced holdings'}</strong>
        <div className="mix"><div style={{width:(allocation?.toNumber()??0)+'%'}}/></div>
        <p>{fmt(v.btc,8)} BTC · {fmt(v.usdt)} USDT</p><h2>Net transfers on chain</h2>
        {['BTC','USDT'].map(a=><p key={a}>{a} · In {total('On-chain deposit',a).toString()} / Out {total('On-chain withdrawal',a).abs().toString()}</p>)}
      </section></div>
      <section className="insight-card"><div className="insight-row"><h2>Realized results · USDT</h2>
        <select aria-label="Product" value={product} onChange={e=>pick(e.target.value)}>{['All','Spot','Perpetual','Future','Option','Binary'].map(x=><option key={x}>{x}</option>)}</select>
        <select aria-label="Instrument" value={symbol} onChange={e=>setSymbol(e.target.value)}>{Array.from(new Set(['All',...data.fills.map(f=>f.instrument),...data.outcomes.map(o=>o.instrument)])).map(x=><option key={x}>{x}</option>)}</select></div>
        <div className="insight-row"><strong>{fmt(running.toString(),4)} net</strong><span>{measured.length} measured results</span>
          <span>{measured.length?(100*measured.filter(o=>D(o.net!).gt(0)).length/measured.length).toFixed(1)+'%':'—'} profitable</span>
          <span>Max drawdown {fmt(drawdown.toString())}</span></div>
        <Trend key={product+symbol} points={results}/>
        <p>{outcomes.length-measured.length} results excluded for missing basis or fees. Spot uses weighted purchase cost after BTC fees. Derivatives include funding and fees at full close.</p>
        {Array.from(new Set(outcomes.map(o=>o.product))).map(name=>{
          const group=measured.filter(o=>o.product===name);
          return <div key={name} className="insight-row"><strong>{name}</strong><span>{group.length} results</span><span>{group.length&&name!=='Spot'?sum(group.map(o=>o.seconds)).div(group.length).toFixed(0)+'s average hold':''}</span><b>{fmt(sum(group.map(o=>o.net!)).toString(),4)}</b></div>;
        })}
      </section>
      <section className="insight-card"><h2>Execution activity · {symbol} instruments</h2>
        <div className="insight-row"><strong>{trades.length} fills</strong><span>{fmt(sum(trades.map(t=>t.volume)).toString())} USDT traded</span>
          {['BTC','USDT'].map(a=><span key={a}>{sum(trades.filter(t=>t.feeAsset===a).map(t=>t.fee)).toString()} {a} fees</span>)}</div></section>
      <section className="insight-card"><div className="insight-row"><h2>Transactions ({rows.length})</h2>
        <input aria-label="Search transactions" placeholder="Asset, wallet, reason, ID" value={search} onChange={e=>{filter(e.target.value);go(0);}}/>
        <button className="button" disabled={!rows.length} onClick={()=>csv(rows)}>Export CSV</button></div>
        <div style={{overflowX:'auto'}}><table><thead><tr>{['UTC','Wallet','Reason','Asset','Available Δ','Reserved Δ'].map(s=><th key={s}>{s}</th>)}</tr></thead>
        <tbody>{rows.slice(page*25,page*25+25).map(row=><tr key={row.id}><td>{utc(row.createdAt)}</td><td>{row.wallet}</td><td title={row.referenceId}>{row.reason}</td><td>{row.asset}</td><td>{row.availableDelta}</td><td>{row.lockedDelta}</td></tr>)}</tbody></table></div>
        <div className="insight-row"><button disabled={!page} onClick={()=>go(page-1)}>Previous</button><span>Page {page+1}</span><button disabled={(page+1)*25>=rows.length} onClick={()=>go(page+1)}>Next</button></div>
      </section></>}
  </main>;
}
