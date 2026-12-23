const express=require('express');
const swagger=require('swagger-ui-express');
const path=require('node:path');
const {Dispatch,Fault}=require('./dispatch');
const {spec}=require('./openapi');
function createApp(store=new Dispatch()){
 const app=express();app.use(express.json({limit:'64kb'}));
 const jobs=[];let running=false,closed=false;
 const drain=()=>{
  if(closed){jobs.length=0;running=false;return}
  const job=jobs.shift();
  if(job==='dispatch')try{store.dispatch()}catch(e){console.error('Dispatch cycle failed:',e.message)}
  if(jobs.length)setImmediate(drain);else running=false;
 };
 const wake=()=>{if(closed||jobs.includes('dispatch'))return;jobs.push('dispatch');if(!running){running=true;setImmediate(drain)}};
 const timer=setInterval(wake,500);timer.unref();
 const route=fn=>(req,res,next)=>{try{const v=fn(req,res);if(!res.headersSent&&v!==undefined)res.json(v)}catch(e){next(e)}};
 app.get('/openapi.json',(_,res)=>res.json(spec));
 app.use('/docs',swagger.serve,swagger.setup(spec));
 app.use(express.static(path.join(__dirname,'public')));
 app.use(express.static(__dirname));
 app.get('/',(_,res)=>res.sendFile(path.join(__dirname,'index.html')));
 app.post('/api/orders',route(req=>{const o=store.createOrder(req.get('Idempotency-Key'),req.body||{});wake();return o}));
 app.get('/api/orders/:id',route(req=>store.order(req.params.id)));
 app.post('/api/orders/:id/status',route(req=>{const o=store.transition(req.params.id,req.body?.status);wake();return o}));
 app.post('/api/riders/:id/location',route(req=>{const r=store.location(req.params.id,req.body);wake();return r}));
 app.get('/api/riders/:id/offers',route(req=>({offers:store.offers(req.params.id)})));
 app.post('/api/riders/:id/offers/:offerId/accept',route(req=>{try{return store.accept(req.params.id,req.params.offerId)}finally{wake()}}));
 app.post('/api/riders/:id/offers/:offerId/reject',route(req=>{try{return store.reject(req.params.id,req.params.offerId)}finally{wake()}}));
 app.post('/api/support/ask',route(req=>{
  if(typeof req.body?.order_id!=='string'||typeof req.body?.question!=='string'||!req.body.question.trim()||req.body.question.length>500)
   throw new Fault('INVALID_QUESTION','Provide order_id and a question of up to 500 characters.');
  const s=store.support(req.body.order_id);
  const messages={AWAITING_PAYMENT:'Payment has not been confirmed.',AWAITING_RESTAURANT:'The restaurant has not accepted the order.',
   RESTAURANT_PREPARING:'The restaurant is preparing the order.',RESTAURANT_PREP_DELAY:'Preparation has exceeded the 20-minute threshold.',
   SEARCHING_RIDER:'The order is ready and awaiting a rider.',RIDER_EN_ROUTE:'A rider is assigned.',
   DELIVERED:'The order has been delivered.',CANCELLED:'The order was cancelled.'};
  return {...s,answer:messages[s.reason]};
 }));
 app.get('/api/orders/:id/track',route((req,res)=>{
  const id=req.params.id,initial=store.track(id);
  res.status(200).set({'Content-Type':'text/event-stream','Cache-Control':'no-cache','Connection':'keep-alive','X-Accel-Buffering':'no'});res.flushHeaders();
  const send=x=>res.write('event: tracking\ndata: '+JSON.stringify(x)+'\n\n');
  send(initial);const listener=changed=>{if(changed===id)send(store.track(id))};
  store.on('order',listener);const heartbeat=setInterval(()=>res.write(': heartbeat\n\n'),15000);heartbeat.unref();
  req.on('close',()=>{clearInterval(heartbeat);store.off('order',listener)});
 }));
 // These routes exist solely to exercise the local workflow with synthetic data.
 app.post('/api/demo/riders',route(req=>store.addRider(req.body?.capacity??2)));
 app.get('/api/demo/riders',route(()=>store.riders()));
 app.get('/api/demo/metrics',route(()=>store.metrics()));
 app.get('/api/demo/riders/:id/offers',route(req=>store.offerDetails(req.params.id)));
 app.post('/api/demo/riders/:id/offline',route(req=>store.offline(req.params.id)));
 app.post('/api/demo/orders/:id/confirm-payment',route(req=>{const o=store.confirmPayment(req.params.id,req.body?.amount);wake();return o}));
 app.get('/api/demo/orders',route(()=>store.db.prepare('SELECT id FROM orders ORDER BY created_at DESC LIMIT 200').all().map(x=>store.order(x.id))));
 app.use((req,res)=>res.status(404).json({error:{code:'NOT_FOUND',message:'Endpoint not found.'}}));
 app.use((e,req,res,next)=>{
  if(res.headersSent)return next(e);
  const known=e instanceof Fault,status=known?e.status:e.type==='entity.parse.failed'?400:500;
  res.status(status).json({error:{code:known?e.code:status===400?'INVALID_JSON':'INTERNAL_ERROR',message:known?e.message:status===400?'Invalid JSON.':'Internal error.'}});
 });
 return {app,store,wake,close(){closed=true;clearInterval(timer);store.close()}};
}
if(require.main===module){
 const service=createApp(new Dispatch(process.env.DB_PATH||path.join(__dirname,'tomato.db')));
 const port=Number(process.env.PORT||3003);
 const server=service.app.listen(port,'0.0.0.0',()=>console.log('Local dispatch demo at http://0.0.0:'+port));
 const stop=()=>server.close(()=>{service.close();process.exit(0)});
 process.on('SIGINT',stop);process.on('SIGTERM',stop);
}
module.exports={createApp};
