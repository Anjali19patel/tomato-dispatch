const {DatabaseSync}=require('node:sqlite');
const {EventEmitter}=require('node:events');
const {randomUUID}=require('node:crypto');
const R=6371;
const distance=(a,b)=>{
 const rad=x=>x*Math.PI/180,dl=rad(b.lat-a.lat),dn=rad(b.lng-a.lng);
 const h=Math.sin(dl/2)**2+Math.cos(rad(a.lat))*Math.cos(rad(b.lat))*Math.sin(dn/2)**2;
 return 2*R*Math.asin(Math.sqrt(Math.min(1,h)));
};
class Fault extends Error {
 constructor(code,message,status=400){super(message);this.code=code;this.status=status}
}
function point(p){
 if(!p||!Number.isFinite(p.lat)||!Number.isFinite(p.lng)||Math.abs(p.lat)>90||Math.abs(p.lng)>180)
  throw new Fault('INVALID_COORDINATES','Latitude and longitude must be valid numbers.');
 return {lat:p.lat,lng:p.lng};
}
// Grid buckets reduce the candidate set. Haversine determines the final radius.
class GeoIndex {
 constructor(){this.cells=new Map();this.points=new Map()}
 key(lat,lng){return Math.floor((lat+90)*50)+':'+(Math.floor((lng+180)*50)%18000)}
 put(id,p){this.remove(id);const key=this.key(p.lat,p.lng);if(!this.cells.has(key))this.cells.set(key,new Set());this.cells.get(key).add(id);this.points.set(id,{...p,key})}
 remove(id){const old=this.points.get(id);if(!old)return;const cell=this.cells.get(old.key);cell.delete(id);if(!cell.size)this.cells.delete(old.key);this.points.delete(id)}
 near(p,km){
  const dlat=km/110.9,dlng=Math.min(180,dlat/Math.max(.00001,Math.cos((Math.abs(p.lat)+dlat)*Math.PI/180)));
  const found=[];
  // Iterate occupied cells for very large search areas and near the poles.
  if(Math.abs(p.lat)+dlat>=89||dlng>10){
   for(const [id,q] of this.points){const kmAway=distance(p,q);if(kmAway<=km)found.push({id,km:kmAway})}
  }else{
   const lo=Math.max(-90,p.lat-dlat),hi=Math.min(90,p.lat+dlat);
   for(let i=Math.floor((lo+90)*50);i<=Math.floor((hi+90)*50);i++){
    for(let j=Math.floor((p.lng-dlng+180)*50);j<=Math.floor((p.lng+dlng+180)*50);j++){
     const wrapped=((j%18000)+18000)%18000;
     for(const id of this.cells.get(i+':'+wrapped)||[]){const kmAway=distance(p,this.points.get(id));if(kmAway<=km)found.push({id,km:kmAway})}
    }
   }
  }
  return found.sort((a,b)=>a.km-b.km||a.id.localeCompare(b.id));
 }
}
class Dispatch extends EventEmitter {
 constructor(file=':memory:',{clock=Date.now,radius=5}={}){
  super();this.clock=clock;this.radius=radius;this.db=new DatabaseSync(file);this.geo=new GeoIndex();
  this.db.exec(`PRAGMA journal_mode=WAL;
   CREATE TABLE IF NOT EXISTS riders(id TEXT PRIMARY KEY,capacity INTEGER NOT NULL,lat REAL,lng REAL,last_seen INTEGER,reported_at INTEGER);
   CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY,idem TEXT UNIQUE NOT NULL,restaurant TEXT NOT NULL,customer TEXT NOT NULL,
    status TEXT NOT NULL,total INTEGER NOT NULL,items TEXT NOT NULL,lat REAL NOT NULL,lng REAL NOT NULL,
    paid INTEGER NOT NULL DEFAULT 0,rider TEXT,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
   CREATE TABLE IF NOT EXISTS offers(id TEXT PRIMARY KEY,order_id TEXT NOT NULL,rider_id TEXT NOT NULL,
    state TEXT NOT NULL,created_at INTEGER NOT NULL,expires_at INTEGER NOT NULL);
   CREATE TABLE IF NOT EXISTS creations(idem TEXT PRIMARY KEY,response TEXT NOT NULL);
   CREATE INDEX IF NOT EXISTS offers_order ON offers(order_id,state);
   CREATE INDEX IF NOT EXISTS orders_status ON orders(status);
   CREATE INDEX IF NOT EXISTS orders_rider ON orders(rider,status);`);
  const columns=new Set(this.db.prepare('PRAGMA table_info(orders)').all().map(c=>c.name));
  for(const [name,type] of [['drop_lat','REAL'],['drop_lng','REAL'],['subtotal','INTEGER'],['delivery_fee','INTEGER'],['discount','INTEGER'],['promo','TEXT']]){
   if(!columns.has(name))this.db.exec('ALTER TABLE orders ADD COLUMN '+name+' '+type);
  }
  for(const r of this.db.prepare('SELECT * FROM riders WHERE lat IS NOT NULL').all())this.geo.put(r.id,{lat:r.lat,lng:r.lng});
 }
 tx(fn){this.db.exec('BEGIN IMMEDIATE');try{const v=fn();this.db.exec('COMMIT');return v}catch(e){this.db.exec('ROLLBACK');throw e}}
 rider(id){const r=this.db.prepare('SELECT * FROM riders WHERE id=?').get(id);if(!r)throw new Fault('NOT_FOUND','Rider not found.',404);return r}
 addRider(capacity=2){
  if(!Number.isInteger(capacity)||capacity<1||capacity>20)throw new Fault('INVALID_CAPACITY','Capacity must be 1–20.');
  const id=randomUUID();this.db.prepare('INSERT INTO riders(id,capacity) VALUES(?,?)').run(id,capacity);return {id,capacity};
 }
 order(id){
  const o=this.db.prepare('SELECT * FROM orders WHERE id=?').get(id);
  if(!o)throw new Fault('NOT_FOUND','Order not found.',404);
  const {idem,items,paid,drop_lat,drop_lng,...rest}=o;return {...rest,items:JSON.parse(items),paid:!!paid,
   pickup:{lat:o.lat,lng:o.lng},dropoff:{lat:drop_lat??o.lat,lng:drop_lng??o.lng}};
 }
 createOrder(key,b){
  if(typeof key!=='string'||!key.trim()||key.length>200)throw new Fault('IDEMPOTENCY_REQUIRED','A valid idempotency key is required.');
  const old=this.db.prepare('SELECT response FROM creations WHERE idem=?').get(key);if(old)return JSON.parse(old.response);
  const p=point(b.pickup||b),drop=point(b.dropoff||b.pickup||b);
  if(typeof b.restaurant!=='string'||!b.restaurant||typeof b.customer!=='string'||!b.customer||
   !Array.isArray(b.items)||!b.items.length||b.items.length>100)throw new Fault('INVALID_ORDER','Restaurant, customer and items are required.');
  const items=b.items.map(i=>{
   if(!i||typeof i.name!=='string'||!i.name.trim()||i.name.length>100||!Number.isSafeInteger(i.price)||i.price<0||
    !Number.isInteger(i.quantity)||i.quantity<1||i.quantity>100)throw new Fault('INVALID_ITEM','Each item needs a name, integer price and quantity.');
   return {name:i.name.trim(),price:i.price,quantity:i.quantity};
  });
  const subtotal=items.reduce((n,i)=>n+i.price*i.quantity,0);
  const promo=b.promo??null;
  if(promo!==null&&!['','TOMATO50','FREEDEL'].includes(promo))throw new Fault('INVALID_PROMO','Unknown promo code.');
  const delivery_fee=promo===null?0:3000;
  const discount=promo==='TOMATO50'?Math.min(5000,subtotal):promo==='FREEDEL'?delivery_fee:0;
  const total=subtotal+delivery_fee-discount;
  if(!Number.isSafeInteger(total))throw new Fault('INVALID_TOTAL','Order total is too large.');
  const id=randomUUID(),now=this.clock();
  const result=this.tx(()=>{
   const duplicate=this.db.prepare('SELECT response FROM creations WHERE idem=?').get(key);if(duplicate)return JSON.parse(duplicate.response);
   this.db.prepare('INSERT INTO orders(id,idem,restaurant,customer,status,total,items,lat,lng,created_at,updated_at,drop_lat,drop_lng,subtotal,delivery_fee,discount,promo) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(id,key,b.restaurant,b.customer,'PLACED',total,JSON.stringify(items),p.lat,p.lng,now,now,drop.lat,drop.lng,subtotal,delivery_fee,discount,promo);
   const created=this.order(id);this.db.prepare('INSERT INTO creations VALUES(?,?)').run(key,JSON.stringify(created));return created;
  });
  this.emit('order',result.id);return result;
 }
 confirmPayment(id,amount){
  const o=this.tx(()=>{const o=this.order(id);if(amount!==o.total||o.status==='CANCELLED')throw new Fault('PAYMENT_MISMATCH','Payment does not match an active order.',409);
   this.db.prepare('UPDATE orders SET paid=1,updated_at=? WHERE id=?').run(this.clock(),id);return this.order(id)});
  this.emit('order',id);return o;
 }
 transition(id,status){
  const o=this.tx(()=>{
   const o=this.order(id),next={PLACED:['ACCEPTED','CANCELLED'],ACCEPTED:['READY','CANCELLED'],READY:['PICKED_UP','CANCELLED'],PICKED_UP:['DELIVERED'],DELIVERED:[],CANCELLED:[]};
   if(!next[o.status].includes(status)||(status==='ACCEPTED'&&!o.paid)||(status==='PICKED_UP'&&!o.rider))
    throw new Fault('INVALID_TRANSITION','Order cannot move to that status.',409);
   this.db.prepare('UPDATE orders SET status=?,updated_at=? WHERE id=?').run(status,this.clock(),id);
   if(status==='CANCELLED')this.db.prepare("UPDATE offers SET state='REJECTED' WHERE order_id=? AND state='PENDING'").run(id);
   return this.order(id);
  });this.emit('order',id);return o;
 }
 location(id,p){
  const reported=p?.timestamp===undefined?null:typeof p.timestamp==='number'?p.timestamp:Date.parse(p.timestamp);
  if(reported!==null&&!Number.isFinite(reported))throw new Fault('INVALID_TIMESTAMP','Timestamp must be a valid date or milliseconds.');
  p=point(p);this.rider(id);const now=this.clock();
  this.db.prepare('UPDATE riders SET lat=?,lng=?,last_seen=?,reported_at=? WHERE id=?').run(p.lat,p.lng,now,reported,id);
  this.geo.put(id,p);
  for(const o of this.db.prepare("SELECT id FROM orders WHERE rider=? AND status NOT IN ('DELIVERED','CANCELLED')").all(id))this.emit('order',o.id);
  return {id,...p,last_seen:now};
 }
 load(id){return this.db.prepare("SELECT count(*) n FROM orders WHERE rider=? AND status NOT IN ('DELIVERED','CANCELLED')").get(id).n}
 offers(id){
  this.rider(id);return this.db.prepare("SELECT id offer_id,order_id FROM offers WHERE rider_id=? AND state='PENDING' AND expires_at>?").all(id,this.clock());
 }
 offerDetails(id){
  this.rider(id);return this.db.prepare("SELECT id offer_id,order_id,expires_at FROM offers WHERE rider_id=? AND state='PENDING' AND expires_at>?").all(id,this.clock())
   .map(f=>({...f,order:this.order(f.order_id)}));
 }
 reject(riderId,offerId){
  const orderId=this.tx(()=>{
   this.rider(riderId);
   const f=this.db.prepare('SELECT * FROM offers WHERE id=? AND rider_id=?').get(offerId,riderId);
   if(!f)throw new Fault('NOT_FOUND','Offer not found.',404);
   if(f.state!=='PENDING'||f.expires_at<=this.clock())throw new Fault('OFFER_UNAVAILABLE','Offer is no longer available.',409);
   this.db.prepare("UPDATE offers SET state='REJECTED' WHERE id=?").run(offerId);
   return f.order_id;
  });this.emit('order',orderId);return {order_id:orderId};
 }
 riders(){
  const now=this.clock();
  return this.db.prepare('SELECT * FROM riders ORDER BY id').all().map(r=>({
   id:r.id,capacity:r.capacity,lat:r.lat,lng:r.lng,active_orders:this.load(r.id),
   is_online:r.last_seen!==null&&now-r.last_seen<=60000,last_seen:r.last_seen
  }));
 }
 metrics(){
  const now=this.clock(),active=this.db.prepare("SELECT id FROM orders WHERE status NOT IN ('DELIVERED','CANCELLED')").all();
  const etas=active.map(o=>this.track(o.id).eta_minutes).filter(v=>v!==null);
  return {
   pending_offers:this.db.prepare("SELECT count(*) n FROM offers WHERE state='PENDING' AND expires_at>?").get(now).n,
   average_eta:etas.length?Math.round(etas.reduce((a,b)=>a+b,0)/etas.length):null,
   delivered_per_minute:this.db.prepare("SELECT count(*) n FROM orders WHERE status='DELIVERED' AND updated_at>=?").get(now-60000).n
  };
 }
 offline(id){
  this.rider(id);this.db.prepare('UPDATE riders SET last_seen=NULL WHERE id=?').run(id);
  return {id,is_online:false};
 }
 dispatch(){
  const now=this.clock(),changed=[];
  this.tx(()=>{
   this.db.prepare("UPDATE offers SET state='EXPIRED' WHERE state='PENDING' AND expires_at<=?").run(now);
   const ready=this.db.prepare("SELECT * FROM orders WHERE status='READY' AND paid=1 AND rider IS NULL ORDER BY created_at,id").all();
   for(const o of ready){
    if(this.db.prepare("SELECT 1 FROM offers WHERE order_id=? AND state='PENDING'").get(o.id))continue;
    const recent=new Set(this.db.prepare("SELECT rider_id FROM offers WHERE order_id=? AND created_at>?").all(o.id,now-60000).map(x=>x.rider_id));
    const candidate=this.geo.near(o,this.radius).find(x=>{
     const r=this.rider(x.id);return !recent.has(r.id)&&r.last_seen!==null&&now-r.last_seen<=60000&&this.load(r.id)<r.capacity;
    });
    if(candidate){this.db.prepare("INSERT INTO offers VALUES(?,?,?,'PENDING',?,?)").run(randomUUID(),o.id,candidate.id,now,now+30000);changed.push(o.id)}
   }
  });for(const id of changed)this.emit('order',id);
 }
 accept(riderId,offerId){
  const result=this.tx(()=>{
   const r=this.rider(riderId),f=this.db.prepare('SELECT * FROM offers WHERE id=? AND rider_id=?').get(offerId,riderId);
   if(!f)throw new Fault('NOT_FOUND','Offer not found.',404);
   const o=this.order(f.order_id),now=this.clock();
   if(f.state!=='PENDING'||f.expires_at<=now||o.status!=='READY'||o.rider||r.last_seen===null||now-r.last_seen>60000||this.load(r.id)>=r.capacity)
    throw new Fault('OFFER_UNAVAILABLE','Offer expired or rider unavailable.',409);
   this.db.prepare('UPDATE orders SET rider=?,updated_at=? WHERE id=? AND rider IS NULL').run(riderId,now,o.id);
   this.db.prepare("UPDATE offers SET state='REJECTED' WHERE order_id=? AND state='PENDING'").run(o.id);
   this.db.prepare("UPDATE offers SET state='ACCEPTED' WHERE id=?").run(offerId);
   if(this.load(riderId)>=r.capacity)this.db.prepare("UPDATE offers SET state='REJECTED' WHERE rider_id=? AND state='PENDING'").run(riderId);
   return this.order(o.id);
  });this.emit('order',result.id);return result;
 }
 track(id){
  const o=this.order(id),r=o.rider?this.rider(o.rider):null;
  const target=o.status==='PICKED_UP'?o.dropoff:o.pickup;
  const km=r&&r.lat!==null&&!['DELIVERED','CANCELLED'].includes(o.status)?distance(r,target):null;
  return {id:o.id,status:o.status,rider:r?{id:r.id,lat:r.lat,lng:r.lng}:null,pickup:o.pickup,dropoff:o.dropoff,
   distance_km:km===null?null:Math.round(km*100)/100,eta_minutes:km===null?null:Math.ceil(km/18*60),eta_basis:km===null?null:'straight-line at 18 km/h'};
 }
 support(id){
  const o=this.order(id);
  const reason=o.status==='CANCELLED'?'CANCELLED':!o.paid?'AWAITING_PAYMENT':o.status==='PLACED'?'AWAITING_RESTAURANT':
   o.status==='ACCEPTED'?(this.clock()-o.updated_at>1200000?'RESTAURANT_PREP_DELAY':'RESTAURANT_PREPARING'):
   o.status==='READY'&&!o.rider?'SEARCHING_RIDER':['READY','PICKED_UP'].includes(o.status)?'RIDER_EN_ROUTE':o.status==='DELIVERED'?'DELIVERED':'CANCELLED';
  return {order_id:id,status:o.status,reason,tracking:this.track(id)};
 }
 close(){this.db.close()}
}
module.exports={Dispatch,GeoIndex,Fault,distance,point};
