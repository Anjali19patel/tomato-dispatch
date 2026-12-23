const {Dispatch}=require('./dispatch');
let seed=123456789;
const random=()=>{seed=(1664525*seed+1013904223)>>>0;return seed/4294967296};
let now=Date.now();
const d=new Dispatch(':memory:',{clock:()=>now,radius:8});
try{
 const riders=Array.from({length:100},()=>({...d.addRider(2),lat:12.97+(random()-.5)*.12,lng:77.59+(random()-.5)*.12}));
 for(const r of riders)d.location(r.id,r);
 const ids=[];
 for(let i=0;i<200;i++){
  const o=d.createOrder('sim-'+i,{restaurant:'kitchen-'+i%10,customer:'customer-'+i,
   lat:12.97+(random()-.5)*.12,lng:77.59+(random()-.5)*.12,items:[{name:'Tomato meal',price:15000,quantity:1}]});
  d.confirmPayment(o.id,o.total);d.transition(o.id,'ACCEPTED');d.transition(o.id,'READY');ids.push(o.id);
 }
 const started=performance.now();let rounds=0;const assignedAt=new Map();
 while(rounds++<150){
  for(const [id,t] of assignedAt)if(now-t>=60000){d.transition(id,'PICKED_UP');d.transition(id,'DELIVERED');assignedAt.delete(id)}
  d.dispatch();
  const offers=d.db.prepare("SELECT id,rider_id FROM offers WHERE state='PENDING' ORDER BY created_at,id").all();
  for(const f of offers){try{const o=d.accept(f.rider_id,f.id);assignedAt.set(o.id,now)}catch(e){if(e.status!==409)throw e}}
  now+=5000;
  for(const r of riders){r.lat+=(random()-.5)*.0004;r.lng+=(random()-.5)*.0004;d.location(r.id,r)}
  if(ids.every(id=>!!d.order(id).rider))break;
 }
 const assigned=ids.filter(id=>d.order(id).rider).length;
 for(const id of ids)if(d.order(id).status==='READY'&&d.order(id).rider){d.transition(id,'PICKED_UP');d.transition(id,'DELIVERED')}
 console.log(JSON.stringify({orders:ids.length,riders:riders.length,assigned,delivered:ids.filter(id=>d.order(id).status==='DELIVERED').length,
  simulatedPingRounds:rounds,elapsedMs:Math.round(performance.now()-started)},null,2));
 if(assigned!==ids.length)process.exitCode=1;
}finally{d.close()}
