const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Dispatch}=require('../dispatch');
const {createApp}=require('../server');
const pickup={lat:12.9716,lng:77.5946},dropoff={lat:12.979,lng:77.603};
const order={restaurant:'kitchen-1',customer:'customer-1',...pickup,pickup,dropoff,
 items:[{name:'Tomato Pasta',price:18900,quantity:2}]};
function ready(d,key='one'){
 const o=d.createOrder(key,order);d.confirmPayment(o.id,o.total);
 d.transition(o.id,'ACCEPTED');return d.transition(o.id,'READY');
}
test('checkout preserves pickup and dropoff and computes promotions',()=>{
 const d=new Dispatch();try{
  const a=d.createOrder('a',{...order,promo:'TOMATO50'});
  assert.equal(a.total,35800);assert.deepEqual(a.pickup,pickup);assert.deepEqual(a.dropoff,dropoff);
  assert.equal(d.createOrder('b',{...order,promo:'FREEDEL'}).total,37800);
  assert.throws(()=>d.createOrder('c',{...order,promo:'UNKNOWN'}));
 }finally{d.close()}
});
test('reject immediately reoffers to another nearby rider',()=>{
 const d=new Dispatch();try{
  const a=d.addRider(),b=d.addRider();d.location(a.id,pickup);d.location(b.id,{lat:12.972,lng:77.5946});
  ready(d);d.dispatch();const f=d.offerDetails(a.id)[0];assert.ok(f.expires_at);
  d.reject(a.id,f.offer_id);d.dispatch();assert.equal(d.offerDetails(b.id).length,1);
  assert.throws(()=>d.accept(a.id,f.offer_id));
 }finally{d.close()}
});
test('offline rider is excluded and metrics reflect actual activity',()=>{
 const d=new Dispatch();try{
  const r=d.addRider();d.location(r.id,pickup);d.offline(r.id);ready(d);d.dispatch();
  assert.equal(d.riders()[0].is_online,false);assert.equal(d.metrics().pending_offers,0);
  d.location(r.id,pickup);d.dispatch();assert.equal(d.metrics().pending_offers,1);
 }finally{d.close()}
});
test('tracking uses the pickup and then the delivery target',()=>{
 const d=new Dispatch();try{
  const r=d.addRider();d.location(r.id,pickup);const o=ready(d);d.dispatch();
  d.accept(r.id,d.offers(r.id)[0].offer_id);
  assert.equal(d.track(o.id).distance_km,0);
  d.transition(o.id,'PICKED_UP');assert.ok(d.track(o.id).distance_km>0);
  d.location(r.id,dropoff);assert.equal(d.track(o.id).eta_minutes,0);
  d.transition(o.id,'DELIVERED');assert.equal(d.metrics().delivered_per_minute,1);
 }finally{d.close()}
});
test('twelve simultaneous accepts assign one order only once',async()=>{
 const service=createApp(new Dispatch());let server;
 try{
  await new Promise(resolve=>{server=service.app.listen(0,'127.0.0.1',resolve)});
  const base='http://127.0.0.1:'+server.address().port;
  const r=service.store.addRider(2);service.store.location(r.id,pickup);
  const o=ready(service.store);service.store.dispatch();
  const offer=service.store.offers(r.id)[0];
  const results=await Promise.all(Array.from({length:12},()=>fetch(base+'/api/riders/'+r.id+'/offers/'+offer.offer_id+'/accept',
    {method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})));
  assert.equal(results.filter(r=>r.status===200).length,1);
  assert.equal(results.filter(r=>r.status===409).length,11);
  assert.equal(service.store.order(o.id).rider,r.id);assert.equal(service.store.load(r.id),1);
 }finally{if(server)await new Promise(r=>server.close(r));service.close()}
});
test('super-app assets and demo metrics are served',async()=>{
 const service=createApp(new Dispatch());let server;
 try{
  await new Promise(resolve=>{server=service.app.listen(0,'127.0.0.1',resolve)});
  const base='http://127.0.0.1:'+server.address().port;
  for(const path of ['/','/app.js','/maps.js','/styles.css','/feast.svg','/api/demo/metrics','/api/demo/riders'])
   assert.equal((await fetch(base+path)).status,200,path);
 }finally{if(server)await new Promise(r=>server.close(r));service.close()}
});
