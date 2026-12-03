// Fits only to positively priced records in the sealed cross-section. Each
// fold refits every coefficient; related records stay in the same bucket.
import { ageDays, calibrate, impliedValue, MODEL, type Snapshot, type SnapshotProtocol } from './model.ts';

type P = SnapshotProtocol;
type Family = 'legacy' | 'size-sector' | 'full' | 'blend';
const names: Record<Family, string> = {
  legacy: 'v3 fixed factors', 'size-sector': 'Fitted size + sector',
  full: 'Fitted size, sector, growth, age + breadth', blend: 'Fitted ensemble',
};
const candidates: Family[] = ['legacy', 'size-sector', 'full', 'blend'];
const category = (p: P) => p.category ?? 'Uncategorised';
const group = (p: P) => p.gecko_id?.toLowerCase() || p.symbol?.toLowerCase() || p.slug;
const compare = (a: string,b: string) => a < b ? -1 : a > b ? 1 : 0;
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
const quantile = (xs: number[], q: number): number => {
  if (!xs.length) return 0;
  const sorted = xs.slice().sort((a, b) => a - b);
  const n=(sorted.length-1)*q, k=Math.floor(n);
  return sorted[k]!+(sorted[Math.ceil(n)]!-sorted[k]!)*(n-k);
};
const round = (x: number) => Number(x.toFixed(6));
const expPart = (x: number) => Math.exp(clamp(x,-12,12));

function livePeers(snapshot: Snapshot): P[] {
  // One record per asset; select the largest TVL, with a stable tie-break.
  const map = new Map<string,P>();
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const k=group(p), old=map.get(k);
    if (!old || p.tvl_usd>old.tvl_usd || (p.tvl_usd===old.tvl_usd && compare(p.slug,old.slug)<0)) map.set(k,p);
  }
  return [...map.values()].sort((a,b)=>compare(group(a),group(b)));
}

function features(p:P,asOf:string): number[] {
  return [clamp(Math.log(Math.max(1,p.tvl_usd)/1e8),-4,5),
    clamp((p.change_7d ?? 0)/25,-3,3),
    Math.log1p(Math.min(ageDays(asOf,p.listed_at) ?? 365,3650)/365)-Math.log(2),
    Math.log1p(Math.min(new Set(p.chains).size,12))-Math.log(2)];
}

/** Robust ridge in log price / TVL: training-only winsorisation, common
 * coefficients plus partly pooled sector offsets. Fixed penalties, no
 * tuning on individual assets or on the official live leaderboard. */
function fit(snapshot: Snapshot, peers:P[], family:Family) {
  const vals=peers.map(p=>Math.log(p.mcap_usd!/p.tvl_usd));
  const lo=quantile(vals,.05),hi=quantile(vals,.95);
  const data=peers.map((p,i)=>({x:features(p,snapshot.as_of),y:clamp(vals[i]!,lo,hi),c:category(p)}));
  const sectors=[...new Set(data.map(d=>d.c))].sort(compare);
  const dims=family==='size-sector'?1:4;
  const offsets=new Map(sectors.map(c=>[c,0]));
  let intercept=quantile(vals,.5);
  const beta=[0,0,0,0];
  const base=(d:typeof data[number])=>d.x.reduce((v,x,k)=>v+beta[k]!*x,0);
  for(let iter=0;iter<36 && data.length;iter++){
    intercept=data.reduce((v,d)=>v+d.y-base(d)-(offsets.get(d.c)??0),0)/data.length;
    for(let k=0;k<dims;k++){
      let num=0,den=k===0?12:24;
      for(const d of data){const x=d.x[k]!;num+=x*(d.y-intercept-(offsets.get(d.c)??0)-base(d)+beta[k]!*x);den+=x*x;}
      beta[k]=num/den;
    }
    for(const c of sectors){
      let n=0,sum=0;for(const d of data){if(d.c===c){n++;sum+=d.y-intercept-base(d);}}
      offsets.set(c,sum/(n+10));
    }
  }
  return (p:P)=>{
    const x=features(p,snapshot.as_of);
    return [intercept+(offsets.get(category(p))??0),...x.map((v,k)=>v*beta[k]!)];
  };
}

function parts(snapshot:Snapshot,peers:P[],family:Family){
  if(family==='legacy'){
    const {byCategory}=calibrate({...snapshot,protocols:peers});
    return (p:P)=>{
      const cat=byCategory.get(category(p))??.2;
      const v=impliedValue(p,snapshot.as_of,cat,MODEL);
      return [cat,1,v.growthMult,v.maturityMult,v.breadthMult];
    };
  }
  const a=fit(snapshot,peers,family==='full'?'full':'size-sector');
  const b=family==='blend'?fit(snapshot,peers,'full'):null;
  return (p:P)=>{
    const x=a(p), y=b?.(p);
    return x.map((v,k)=>expPart(y?(v+y[k]!)/2:v));
  };
}
const value=(p:P,f:number[])=>Math.max(1,p.tvl_usd*f.reduce((a,b)=>a*b,1));

type Fold={train:P[];test:P[]};
function measure(snapshot:Snapshot,folds:Fold[],family:Family){
  const errors:number[]=[];
  for(const {train,test} of folds){
    if(train.length<10)continue;
    const fn=parts(snapshot,train,family);
    for(const p of test)errors.push(Math.log(p.mcap_usd!/value(p,fn(p))));
  }
  return {n:errors.length,fold:Math.exp(quantile(errors.map(Math.abs),.5)),
    mean:errors.length?errors.reduce((sum,e)=>sum+Math.abs(e),0)/errors.length:0,errors};
}

export function fitLaunch(snapshot:Snapshot) {
  const peers=livePeers(snapshot);
  const cv:Array<Fold>=Array.from({length:5},(_,k)=>({
    train:peers.filter((_,i)=>i%5!==k),test:peers.filter((_,i)=>i%5===k),
  }));
  const dated=peers.filter(p=>ageDays(snapshot.as_of,p.listed_at)!==null)
    .sort((a,b)=>compare(a.listed_at!,b.listed_at!)||compare(a.slug,b.slug));
  const pivot=Math.floor(dated.length*.65);
  const ordered=[{train:dated.slice(0,pivot),test:dated.slice(pivot)}];
  const measures=candidates.map(id=>({id,name:names[id],cv:measure(snapshot,cv,id),ordered:measure(snapshot,ordered,id)}));
  const legacy=measures[0]!;
  // One fixed rule: both medians must improve; among those, choose the lowest
  // combined median factor. Mean log errors remain visible as a tail check.
  const selected=measures.slice(1).filter(m=>m.cv.n>0&&m.ordered.n>0&&m.cv.fold<legacy.cv.fold&&m.ordered.fold<legacy.ordered.fold)
    .sort((a,b)=>(a.cv.fold+a.ordered.fold)-(b.cv.fold+b.ordered.fold)||compare(a.id,b.id))[0]??legacy;
  const predict=parts(snapshot,peers,selected.id);
  const errs=selected.cv.errors;
  const residualLow=Math.min(0,quantile(errs,.1)),residualHigh=Math.max(0,quantile(errs,.9));
  return {
    info:{selected:selected.name,peers:peers.length,ordered_holdout:selected.ordered.n,
      variants:measures.map(m=>({name:m.name,cv:Number(m.cv.fold.toFixed(2)),ordered:Number(m.ordered.fold.toFixed(2)),cv_mean:Number(m.cv.mean.toFixed(3)),ordered_mean:Number(m.ordered.mean.toFixed(3))})),
    },
    predict(p:P){
      const [sector,size,growth,age,breadth]=predict(p).map(round) as [number,number,number,number,number];
      const implied=Math.round(Math.max(1,p.tvl_usd*sector*size*growth*age*breadth));
      const same=peers.filter(q=>category(q)===category(p));
      const pool=same.length>=3?same:peers;
      const nearest=pool.slice().sort((a,b)=>
        Math.abs(Math.log(a.tvl_usd/p.tvl_usd))-Math.abs(Math.log(b.tvl_usd/p.tvl_usd))||compare(a.slug,b.slug)).slice(0,3);
      return {sector,size,growth,age,breadth,implied,
        low:Math.max(1,Math.round(implied*Math.exp(residualLow))),
        high:Math.max(implied,Math.round(implied*Math.exp(residualHigh))),
        peer_scope:same.length>=3?'sector':'global',
        peers:nearest.map(q=>({ name:q.name,category:category(q),tvl:q.tvl_usd,market_cap:q.mcap_usd! }))};
    },
  };
}
