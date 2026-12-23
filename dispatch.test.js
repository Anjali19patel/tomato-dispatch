const test=require('node:test'),assert=require('node:assert/strict');
const {Dispatch,GeoIndex,distance}=require('../dispatch');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const base={restaurant:'restaurant-1',customer:'customer-1',lat:28.61,lng:77.21,items:[{name:'Tomato bowl',price:15000,quantity:2}]};
function fixture(){let now=1800000000000;const d=new Dispatch(':memory:',{clock:()=>now});return {d,advance:ms=>now+=ms}}
function ready(d,key){const o=d.createOrder(key,base);d.confirmPayment(o.id,o.total);d.transition(o.id,'ACCEPTED');d.transition(o.id,'READY');return o.id}
test('idempotency returns the original creation response after state changes',()=>{
 const {d}=fixture();try{const o=d.createOrder('a',base);d.confirmPayment(o.id,o.total);
 assert.deepEqual(d.createOrder('a',base),o);assert.equal(d.db.prepare('SELECT count(*) n FROM orders').get().n,1)}finally{d.close()}
});
test('transitions require payment and follow the lifecycle',()=>{
 const {d}=fixture();try{const o=d.createOrder('a',base);
 assert.throws(()=>d.transition(o.id,'ACCEPTED'),{status:409});
 assert.throws(()=>d.transition(o.id,'READY'),{status:409});
 d.confirmPayment(o.id,o.total);assert.equal(d.transition(o.id,'ACCEPTED').status,'ACCEPTED');
 assert.equal(d.transition(o.id,'CANCELLED').status,'CANCELLED');
 assert.throws(()=>d.transition(o.id,'READY'),{status:409})}finally{d.close()}
});
test('radius lookup orders by distance and handles date line',()=>{
 const g=new GeoIndex();g.put('near',{lat:0,lng:-179.99});g.put('far',{lat:0,lng:179.7});
 assert.deepEqual(g.near({lat:0,lng:179.99},5).map(x=>x.id),['near']);
 assert.ok(distance({lat:0,lng:0},{lat:0,lng:1})>111);
 g.remove('near');assert.equal(g.near({lat:0,lng:179.99},5).length,0);
});
test('nearest available rider receives offer, assignment is unique',()=>{
 const {d}=fixture();try{const a=d.addRider(1),b=d.addRider(2);
 d.location(a.id,{lat:28.61,lng:77.21});d.location(b.id,{lat:28.62,lng:77.21});
 const id=ready(d,'a');d.dispatch();assert.equal(d.offers(b.id).length,0);
 const offer=d.offers(a.id)[0];assert.equal(offer.order_id,id);
 assert.equal(d.accept(a.id,offer.offer_id).rider,a.id);
 assert.throws(()=>d.accept(a.id,offer.offer_id),{status:409});
 assert.equal(d.order(id).rider,a.id);
 assert.equal(d.transition(id,'PICKED_UP').status,'PICKED_UP');
 assert.equal(d.transition(id,'DELIVERED').status,'DELIVERED');assert.equal(d.load(a.id),0);
 }finally{d.close()}
});
test('expired offers cannot be accepted and dispatch moves to next rider',()=>{
 const {d,advance}=fixture();try{const a=d.addRider(1),b=d.addRider(1);
 d.location(a.id,base);d.location(b.id,{lat:28.62,lng:77.21});const id=ready(d,'a');d.dispatch();
 const old=d.offers(a.id)[0];advance(30001);
 assert.throws(()=>d.accept(a.id,old.offer_id),{status:409});d.dispatch();
 assert.equal(d.offers(b.id)[0].order_id,id);
 }finally{d.close()}
});
test('silent riders are excluded after 60 seconds',()=>{
 const {d,advance}=fixture();try{const a=d.addRider();d.location(a.id,base);advance(60001);
 ready(d,'a');d.dispatch();assert.equal(d.offers(a.id).length,0)}finally{d.close()}
});
test('capacity cannot be exceeded across competing offers',()=>{
 const {d}=fixture();try{const a=d.addRider(1);d.location(a.id,base);
 ready(d,'a');ready(d,'b');d.dispatch();const offers=d.offers(a.id);assert.equal(offers.length,2);
 d.accept(a.id,offers[0].offer_id);assert.throws(()=>d.accept(a.id,offers[1].offer_id),{status:409});
 assert.equal(d.load(a.id),1);assert.equal(d.offers(a.id).length,0);
 }finally{d.close()}
});
test('location updates and support reflect actual tracking state',()=>{
 const {d}=fixture();try{const a=d.addRider();d.location(a.id,base);const id=ready(d,'a');d.dispatch();
 assert.equal(d.support(id).reason,'SEARCHING_RIDER');d.accept(a.id,d.offers(a.id)[0].offer_id);
 d.location(a.id,{lat:28.6,lng:77.2,timestamp:'2026-01-01T00:00:00Z'});
 assert.equal(d.support(id).reason,'RIDER_EN_ROUTE');assert.equal(d.track(id).rider.lat,28.6);
 assert.throws(()=>d.location(a.id,{lat:91,lng:0}),{status:400});
 }finally{d.close()}
});
test('file database survives reopening',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tomato-test-')),file=path.join(dir,'test.db');
 try{let d=new Dispatch(file);const o=d.createOrder('persistent',base);d.close();d=new Dispatch(file);
 assert.equal(d.order(o.id).total,30000);assert.deepEqual(d.createOrder('persistent',base),o);d.close();
 }finally{for(const suffix of ['','-wal','-shm'])try{fs.unlinkSync(file+suffix)}catch{};fs.rmdirSync(dir)}
});
