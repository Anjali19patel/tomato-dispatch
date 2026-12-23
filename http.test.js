const {test,before,after}=require('node:test'),assert=require('node:assert/strict');
const {createApp}=require('../server'),{Dispatch}=require('../dispatch');
let service,server,base;
before(async()=>{service=createApp(new Dispatch());await new Promise(r=>{server=service.app.listen(0,'127.0.0.1',r)});base='http://127.0.0.1:'+server.address().port});
after(async()=>{await new Promise(r=>server.close(r));service.close()});
async function post(url,body={},headers={}){
 const r=await fetch(base+url,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
 return {status:r.status,body:await r.json()};
}
const order={restaurant:'kitchen',customer:'customer',lat:12.97,lng:77.59,items:[{name:'Meal',price:10000,quantity:1}]};
test('documentation and dashboard are available',async()=>{
 for(const p of ['/','/docs/','/openapi.json'])assert.equal((await fetch(base+p)).status,200);
 const s=await (await fetch(base+'/openapi.json')).json();assert.ok(s.paths['/api/orders/{id}/track']);
});
test('parallel submissions return one original order',async()=>{
 const results=await Promise.all(Array.from({length:20},()=>post('/api/orders',order,{'Idempotency-Key':'parallel'})));
 assert.ok(results.every(r=>r.status===200));assert.equal(new Set(results.map(r=>r.body.id)).size,1);
 assert.deepEqual(results[0].body,results[19].body);
});
test('parallel offer acceptance respects capacity',async()=>{
 const rider=(await post('/api/demo/riders',{capacity:1})).body;
 await post('/api/riders/'+rider.id+'/location',{lat:12.97,lng:77.59});
 const ids=[];
 for(let i=0;i<2;i++){
  const o=(await post('/api/orders',order,{'Idempotency-Key':'capacity-'+i})).body;ids.push(o.id);
  await post('/api/demo/orders/'+o.id+'/confirm-payment',{amount:o.total});
  await post('/api/orders/'+o.id+'/status',{status:'ACCEPTED'});
  await post('/api/orders/'+o.id+'/status',{status:'READY'});
 }
 service.store.dispatch();
 const offers=await (await fetch(base+'/api/riders/'+rider.id+'/offers')).json();
 assert.equal(offers.offers.length,2);
 const results=await Promise.all(offers.offers.map(f=>post('/api/riders/'+rider.id+'/offers/'+f.offer_id+'/accept')));
 assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);assert.equal(service.store.load(rider.id),1);
});
test('SSE sends initial and changed status',async()=>{
 const o=(await post('/api/orders',order,{'Idempotency-Key':'stream'})).body;
 const ctrl=new AbortController(),r=await fetch(base+'/api/orders/'+o.id+'/track',{signal:ctrl.signal});
 assert.match(r.headers.get('content-type'),/text\/event-stream/);
 const reader=r.body.getReader(),decoder=new TextDecoder();
 try{
  assert.match(decoder.decode((await reader.read()).value),/PLACED/);
  await post('/api/demo/orders/'+o.id+'/confirm-payment',{amount:o.total});
  await post('/api/orders/'+o.id+'/status',{status:'ACCEPTED'});
  let text='';while(!text.includes('ACCEPTED')){const x=await reader.read();if(x.done)break;text+=decoder.decode(x.value)}
  assert.match(text,/ACCEPTED/);
 }finally{ctrl.abort();await reader.cancel().catch(()=>{})}
});
test('support and invalid transitions return database-backed answers and errors',async()=>{
 const o=(await post('/api/orders',order,{'Idempotency-Key':'support'})).body;
 const s=await post('/api/support/ask',{order_id:o.id,question:'Where is my order?'});
 assert.equal(s.body.reason,'AWAITING_PAYMENT');
 const bad=await post('/api/orders/'+o.id+'/status',{status:'DELIVERED'});
 assert.equal(bad.status,409);assert.equal(bad.body.error.code,'INVALID_TRANSITION');
});
