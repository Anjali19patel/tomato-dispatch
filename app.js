(() => {
  "use strict";
  const $ = s => document.querySelector(s);
  const kitchens = [
    {id:"kitchen-1",name:"Basil & Brick",cuisine:"Italian",rating:4.8,prep:18,veg:true,lat:12.9716,lng:77.5946,
      dishes:[["Garden Tomato Pasta",18900,true],["Margherita Flatbread",22900,true],["Chicken Pesto Pasta",26900,false]]},
    {id:"kitchen-2",name:"Tiffin House",cuisine:"Indian",rating:4.6,prep:24,veg:false,lat:12.9755,lng:77.6000,
      dishes:[["Paneer Rice Bowl",17900,true],["Masala Dosa",12900,true],["Chicken Biryani",24900,false]]},
    {id:"kitchen-3",name:"Green Plate",cuisine:"Healthy",rating:4.7,prep:15,veg:true,lat:12.9655,lng:77.5860,
      dishes:[["Harvest Salad",16900,true],["Lemon Rice Bowl",15900,true],["Roasted Veg Wrap",14900,true]]}
  ];
  const statuses = ["PLACED","ACCEPTED","READY","PICKED_UP","DELIVERED"];
  const state = {role:"customer",customer:"customer-1",kitchen:"kitchen-1",rider:null,online:false,
    orders:[],riders:[],metrics:{},cart:[],cartKitchen:null,drop:{lat:12.978,lng:77.604},promo:"",
    search:"",cuisine:"All",veg:false,selected:null,tracking:null,offers:[],position:null};
  let maps = [], stream, heartbeat, moving, simTimer, toastTimer, refreshBusy=false, simulation=null;
  const el = (tag, cls, text) => {
    const n=document.createElement(tag); if(cls)n.className=cls;
    if(text!==undefined)n.textContent=String(text); return n;
  };
  const btn = (label, cls, fn) => {
    const b=el("button","button "+cls,label); b.type="button";
    b.addEventListener("click",()=>run(fn)); return b;
  };
  const money = n => "₹"+(Number(n||0)/100).toFixed(2);
  const kitchen = id => kitchens.find(k=>k.id===id) || kitchens[0];
  const badge = (text,kind="") => el("span","badge "+kind,text);
  const toast = text => {
    const n=$("#toast"); n.textContent=text; n.classList.add("show");
    clearTimeout(toastTimer); toastTimer=setTimeout(()=>n.classList.remove("show"),3500);
  };
  async function api(path,body,headers={}) {
    const response=await fetch(path,body===undefined?{}:{method:"POST",
      headers:{"Content-Type":"application/json",...headers},body:JSON.stringify(body)});
    const data=await response.json();
    if(!response.ok)throw new Error(data.error?.message||"Request failed.");
    return data;
  }
  async function run(fn) {
    try { await fn(); } catch(e) { toast(e.message||"Request failed."); }
  }
  function mount(html) {
    maps.forEach(m=>m.destroy()); maps=[]; $("#workspace").innerHTML=html;
  }
  function mapAt(id,onPick) {
    const m=new TomatoMap($(id),onPick); maps.push(m); return m;
  }
  function section(title,subtitle) {
    const box=el("div","section-head"),left=el("div");
    left.append(el("h2","",title)); if(subtitle)left.append(el("p","muted",subtitle));
    box.append(left);return box;
  }
  function hero(title,description,customer=false) {
    const h=el("section","hero"),copy=el("div","hero-copy");
    copy.append(el("span","eyebrow",customer?"TOMATO SUPER-APP":"OPERATIONS WORKSPACE"),
      el("h1","",title),el("p","",description)); h.append(copy);
    if(customer){const img=el("img");img.src="/feast.svg";img.alt="Illustrated fresh tomato meal";h.append(img);}
    return h;
  }
  function resetStream() { if(stream){stream.close();stream=null;} }
  function selectRole(role) {
    state.role=role; resetStream();
    document.querySelectorAll("#roles button").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.role===role)));
    render();
  }
  $("#roles").addEventListener("click",e=>{
    const b=e.target.closest("button[data-role]");if(b)selectRole(b.dataset.role);
  });
  function render() {
    if(state.role==="customer")customerView();
    else if(state.role==="restaurant")kitchenView();
    else if(state.role==="rider")riderView();
    else adminView();
    updateViews();
  }
  function selectInput(id,values,current) {
    const s=el("select");s.id=id;
    values.forEach(([value,label])=>{const o=el("option","",label);o.value=value;s.append(o);});
    s.value=current;return s;
  }
  function field(label,input) {const l=el("label","",label);l.append(input);return l;}
  let checkoutMap,trackMap,opsMap,riderMap;
  function customerView() {
    mount("");
    const root=$("#workspace");
    root.append(hero("Fresh food, live delivery.","Discover nearby kitchens, choose a delivery point and follow your order in real time.",true));
    const actor=selectInput("customer-actor",[["customer-1","Customer 1"],["customer-2","Customer 2"]],state.customer);
    actor.onchange=()=>{state.customer=actor.value;state.selected=null;resetStream();render();};
    const actorRow=el("div","row");actorRow.append(el("span","muted","Demo actor"),actor);root.append(actorRow);
    root.append(section("Discover kitchens","Curated local menus · prices in INR"));
    const layout=el("div","layout"),left=el("div"),right=el("aside","stack");
    left.innerHTML='<div class="searchline"><input id="menu-search" placeholder="Search dishes or kitchens"><select id="cuisine"><option>All</option><option>Italian</option><option>Indian</option><option>Healthy</option></select><label><input id="veg" type="checkbox" style="width:auto"> Veg only</label></div><div id="menu" class="cards"></div>';
    $("#menu-search")?.addEventListener("input",()=>{});
    right.innerHTML='<section class="panel" id="cart-panel"></section><section class="panel"><h3>Delivery location</h3><p class="muted">Click the map to choose your dropoff.</p><div class="map" id="checkout-map"></div><p id="coordinates" class="map-note"></p></section>';
    layout.append(left,right);root.append(layout);
    left.querySelector("#menu-search").value=state.search;
    left.querySelector("#menu-search").oninput=e=>{state.search=e.target.value;renderMenu();};
    left.querySelector("#cuisine").value=state.cuisine;
    left.querySelector("#cuisine").onchange=e=>{state.cuisine=e.target.value;renderMenu();};
    left.querySelector("#veg").checked=state.veg;
    left.querySelector("#veg").onchange=e=>{state.veg=e.target.checked;renderMenu();};
    checkoutMap=mapAt("#checkout-map",p=>{state.drop=p;drawCheckoutMap();});
    drawCheckoutMap();renderMenu();renderCart();
    root.append(section("Live tracking","Select an order from your history."));
    const tracking=el("section","panel");tracking.id="tracking-panel";root.append(tracking);
    root.append(section("Order history","Track or reorder your previous meals."));
    const history=el("div","cards");history.id="history";root.append(history);
    root.append(btn("Open Tomato support","outline",openSupport));
    if(state.selected)startTracking(state.selected);
  }
  function drawCheckoutMap() {
    if(!checkoutMap||!$("#coordinates"))return;
    const k=kitchen(state.cartKitchen||state.kitchen);
    checkoutMap.set([{...k,kind:"pickup",label:k.name},{...state.drop,kind:"dropoff",label:"Delivery"}]);
    $("#coordinates").textContent=state.drop.lat.toFixed(5)+", "+state.drop.lng.toFixed(5);
  }
  function renderMenu() {
    const box=$("#menu");if(!box)return;box.replaceChildren();
    let count=0;
    kitchens.forEach(k=>k.dishes.forEach(([name,price,veg])=>{
      if(state.cuisine!=="All"&&state.cuisine!==k.cuisine||state.veg&&!veg||
        !(name+" "+k.name+" "+k.cuisine).toLowerCase().includes(state.search.toLowerCase()))return;
      count++;
      const card=el("article","card"),art=el("div","food-art");
      art.style.setProperty("--art",veg?"#e6ebd8":"#f8dfc8");
      art.innerHTML='<svg viewBox="0 0 150 105" aria-hidden="true"><ellipse cx="75" cy="84" rx="54" ry="12" fill="#76553b" opacity=".16"/><path d="M22 48q4 42 53 43t53-43z" fill="#d6a77b"/><ellipse cx="75" cy="47" rx="54" ry="29" fill="#fff2d8"/><ellipse cx="75" cy="47" rx="47" ry="23" fill="#db8644"/><g fill="#dc4932" stroke="#a32e21" stroke-width="2"><circle cx="52" cy="42" r="10"/><circle cx="89" cy="48" r="11"/><circle cx="108" cy="39" r="8"/></g><g fill="#438359"><ellipse cx="69" cy="36" rx="6" ry="11" transform="rotate(45 69 36)"/><ellipse cx="76" cy="55" rx="5" ry="10" transform="rotate(-55 76 55)"/></g><g fill="#f6d993"><circle cx="47" cy="56" r="4"/><circle cx="65" cy="49" r="4"/><circle cx="101" cy="57" r="4"/></g></svg>';
      const body=el("div","card-body"),line=el("div","row");
      line.append(badge(veg?"Veg":"Non-veg",veg?"good":""),el("strong","",money(price)));
      const load=state.orders.filter(o=>o.restaurant===k.id&&["PLACED","ACCEPTED"].includes(o.status)).length;
      body.append(el("small","",k.name+" · "+k.cuisine),el("h3","",name),line,
        el("p","muted","★ "+k.rating+" · "+(k.prep+Math.min(load*2,20))+" min estimated prep"),
        ...(load?[badge("Busy kitchen +"+Math.min(load*2,20)+" min")]:[]),
        btn("Add to cart","primary",()=>addItem(k.id,{name,price,quantity:1})));
      card.append(art,body);box.append(card);
    }));
    if(!count)box.append(el("p","empty","No dishes match your filters."));
  }
  function addItem(id,item) {
    if(state.cartKitchen&&state.cartKitchen!==id)throw new Error("Clear your cart before choosing another kitchen.");
    state.cartKitchen=id;
    const old=state.cart.find(i=>i.name===item.name);
    if(old)old.quantity=Math.min(100,old.quantity+item.quantity);
    else state.cart.push({...item});
    renderCart();drawCheckoutMap();toast("Added to cart.");
  }
  function totals() {
    const subtotal=state.cart.reduce((n,i)=>n+i.price*i.quantity,0),fee=3000;
    const discount=state.promo==="TOMATO50"?Math.min(5000,subtotal):state.promo==="FREEDEL"?fee:0;
    return {subtotal,fee,discount,total:subtotal+fee-discount};
  }
  function renderCart() {
    const box=$("#cart-panel");if(!box)return;
    const existing=$("#promo-input"),draft=existing?existing.value:state.promo;
    box.replaceChildren(el("h3","","Your cart"));
    if(!state.cart.length)box.append(el("p","muted","Add a dish to begin checkout."));
    else box.append(el("p","muted",kitchen(state.cartKitchen).name));
    state.cart.forEach(i=>{
      const line=el("div","cart-line"),q=el("div","qty");
      q.append(btn("−","outline",()=>{i.quantity--;if(!i.quantity)state.cart=state.cart.filter(x=>x!==i);
        if(!state.cart.length)state.cartKitchen=null;renderCart();drawCheckoutMap();}),
        el("span","",i.quantity),btn("+","outline",()=>{i.quantity=Math.min(100,i.quantity+1);renderCart();}));
      line.append(el("span","",i.name),q);box.append(line);
    });
    const promo=el("input");promo.id="promo-input";promo.placeholder="TOMATO50 or FREEDEL";promo.value=draft;
    const row=el("div","searchline");row.append(promo,btn("Apply","outline",()=>{
      const p=promo.value.trim().toUpperCase();
      if(!["","TOMATO50","FREEDEL"].includes(p))throw new Error("Unknown promo code.");
      state.promo=p;renderCart();toast(p?"Promo applied.":"Promo cleared.");
    }));
    box.append(row);
    if(state.cart.length){
      const t=totals();box.append(el("p","muted","Subtotal "+money(t.subtotal)+" · Delivery "+money(t.fee)),
        el("p","muted","Discount −"+money(t.discount)),el("h3","","Total "+money(t.total)),
        btn("Place order","primary",placeOrder),btn("Clear","outline",()=>{state.cart=[];state.cartKitchen=null;state.promo="";renderCart();drawCheckoutMap();}));
    }
  }
  async function placeOrder() {
    if(!state.cart.length)return;
    const k=kitchen(state.cartKitchen);
    const order=await api("/api/orders",{restaurant:k.id,customer:state.customer,lat:k.lat,lng:k.lng,
      pickup:{lat:k.lat,lng:k.lng},dropoff:state.drop,promo:state.promo,items:state.cart},
      {"Idempotency-Key":crypto.randomUUID()});
    state.cart=[];state.cartKitchen=null;state.promo="";state.selected=order.id;
    toast("Order placed. Confirm the demo payment to continue.");
    render();await refresh();
  }
  function myOrders() {return state.orders.filter(o=>o.customer===state.customer);}
  function orderCard(o) {
    const card=el("article","card"),body=el("div","card-body");
    body.append(badge(o.status,o.status==="DELIVERED"?"good":""),el("h3","",kitchen(o.restaurant).name),
      el("small","",o.id.slice(0,8)+" · "+money(o.total)));
    body.append(el("p","",o.items.map(i=>i.quantity+" × "+i.name).join(", ")));
    card.append(body);return {card,body};
  }
  function renderHistory() {
    const box=$("#history");if(!box)return;box.replaceChildren();
    const orders=myOrders();if(!orders.length){box.append(el("p","empty","No orders yet."));return;}
    orders.forEach(o=>{
      const {card,body}=orderCard(o),actions=el("div","actions");
      actions.append(btn("Track","primary",()=>{state.selected=o.id;startTracking(o.id);}));
      if(!o.paid&&o.status==="PLACED")actions.append(btn("Confirm demo payment","outline",async()=>{
        await api("/api/demo/orders/"+o.id+"/confirm-payment",{amount:o.total});toast("Demo payment confirmed.");await refresh();
      }));
      if(o.status==="DELIVERED"||o.status==="CANCELLED")actions.append(btn("Reorder","outline",()=>{
        state.cart=o.items.map(i=>({...i}));state.cartKitchen=o.restaurant;renderCart();drawCheckoutMap();toast("Cart restored.");
      }));
      body.append(actions);box.append(card);
    });
  }
  function startTracking(id) {
    resetStream();state.selected=id;state.tracking=null;
    const panel=$("#tracking-panel");if(!panel)return;
    delete panel.dataset.order;
    if(trackMap){trackMap.destroy();trackMap=null;}
    panel.replaceChildren(el("p","muted","Connecting to live tracking…"));
    stream=new EventSource("/api/orders/"+encodeURIComponent(id)+"/track");
    stream.addEventListener("tracking",e=>{try{state.tracking=JSON.parse(e.data);drawTracking();}catch(_){}});
    stream.onerror=()=>{if(!state.tracking&&panel.isConnected)panel.replaceChildren(el("p","muted","Reconnecting to tracking…"));};
  }
  function drawTracking() {
    const panel=$("#tracking-panel"),t=state.tracking;if(!panel||!t)return;
    if(panel.dataset.order!==t.id){
      panel.replaceChildren();panel.dataset.order=t.id;
      const details=el("div");details.id="tracking-details";panel.append(details);
      const map=el("div","map");panel.append(map);
      if(trackMap)trackMap.destroy();
      trackMap=new TomatoMap(map);maps.push(trackMap);
    }
    const details=panel.querySelector("#tracking-details");details.replaceChildren();
    const steps=el("div","stepper"),index=statuses.indexOf(t.status);
    statuses.forEach((s,i)=>steps.append(el("span",i===index?"current":i<index?"done":"",s)));
    details.append(el("h3","","Order "+t.id.slice(0,8)),badge(t.status,t.status==="CANCELLED"?"red":""),steps);
    details.append(el("p","muted",t.eta_minutes===null?"ETA unavailable until rider assignment.":
      "Estimated "+t.eta_minutes+" min · "+t.distance_km+" km · straight-line estimate"));
    const pts=[{...t.pickup,kind:"pickup",label:"Restaurant"},{...t.dropoff,kind:"dropoff",label:"Dropoff"}];
    if(t.rider&&t.rider.lat!==null)pts.push({...t.rider,kind:"rider",label:"Rider"});
    trackMap.set(pts,pts.length===3?[pts[0],pts[2],pts[1]]:pts);
  }
  function kitchenView() {
    mount("");const root=$("#workspace");
    root.append(hero("Kitchen console","Manage incoming orders and prepare paid meals for dispatch."));
    const select=selectInput("kitchen-select",kitchens.map(k=>[k.id,k.name]),state.kitchen);
    select.onchange=()=>{state.kitchen=select.value;renderKitchen();};
    root.append(field("Kitchen actor",select),section("Incoming orders","Payment must be confirmed before acceptance."));
    const board=el("div","board");board.id="kitchen-board";root.append(board);
  }
  async function transition(id,status) {
    await api("/api/orders/"+id+"/status",{status});toast("Order moved to "+status+".");await refresh();
  }
  function renderKitchen() {
    const box=$("#kitchen-board");if(!box)return;box.replaceChildren();
    const groups=[["PLACED"],["ACCEPTED"],["READY","PICKED_UP","DELIVERED","CANCELLED"]];
    groups.forEach((group,i)=>{
      const col=el("div","board-column");col.append(el("h3","",["Incoming","Preparing","Dispatch & history"][i]));
      state.orders.filter(o=>o.restaurant===state.kitchen&&group.includes(o.status)).forEach(o=>{
        const {card,body}=orderCard(o);
        body.append(badge(o.paid?"PAID":"AWAITING PAYMENT",o.paid?"good":"red"));
        if(o.status==="PLACED")body.append(btn("Accept order","primary",()=>transition(o.id,"ACCEPTED")));
        if(o.status==="ACCEPTED")body.append(btn("Mark ready & dispatch","primary",()=>transition(o.id,"READY")));
        if(["PLACED","ACCEPTED","READY"].includes(o.status))body.append(btn("Cancel","danger",()=>transition(o.id,"CANCELLED")));
        col.append(card);
      });box.append(col);
    });
  }
  async function chooseRider(id) {
    if(state.online)await setOnline(false);
    state.rider=id||null;state.offers=[];
    const r=state.riders.find(x=>x.id===id);
    state.position=r&&r.lat!==null?{lat:r.lat,lng:r.lng}:{lat:12.9716,lng:77.5946};
    if(state.role==="rider")render();
  }
  async function createRider() {
    const r=await api("/api/demo/riders",{capacity:2});
    if(!state.riders.some(x=>x.id===r.id))state.riders.push({...r,lat:null,lng:null,is_online:false});
    await refresh();await chooseRider(r.id);toast("Demo rider created.");
  }
  async function setOnline(on) {
    if(!state.rider)throw new Error("Create or select a rider first.");
    if(on) {
      state.position=state.position||{lat:12.9716,lng:77.5946};
      await ping();state.online=true;
      clearInterval(heartbeat);heartbeat=setInterval(()=>run(ping),5000);
    } else {
      clearInterval(heartbeat);clearInterval(moving);state.online=false;
      await api("/api/demo/riders/"+state.rider+"/offline",{});
    }
    if(state.role==="rider")render();await refresh();
  }
  async function ping() {
    if(!state.rider||!state.position)return;
    await api("/api/riders/"+state.rider+"/location",state.position);
  }
  function riderView() {
    mount("");const root=$("#workspace");
    root.append(hero("Delivery partner","Manage your online status, incoming offers and active deliveries."));
    const row=el("div","actions"),values=[["","Select rider"],...state.riders.map((r,i)=>[r.id,"Rider "+(i+1)+" · "+r.id.slice(0,6)])];
    const select=selectInput("rider-select",values,state.rider||"");
    select.onchange=()=>run(()=>chooseRider(select.value));
    row.append(field("Demo rider",select),btn("Create rider","outline",createRider),
      btn(state.online?"Go offline":"Go online","primary",()=>setOnline(!state.online)));
    root.append(row,section("Incoming offers","Offers expire after 30 seconds."));
    const offers=el("div","cards");offers.id="rider-offers";root.append(offers);
    root.append(section("Delivery queue","Capacity is checked when offers are accepted."));
    const queue=el("div","cards");queue.id="rider-queue";root.append(queue);
    const panel=el("section","panel");panel.append(el("h3","","Rider location"),
      el("p","muted",state.online?"Online · GPS heartbeat every 5 seconds":"Offline · enable heartbeat to receive offers"));
    const map=el("div","map");map.id="rider-map";panel.append(map,
      btn("Simulate ride toward target","outline",simulateRide));root.append(panel);
    riderMap=mapAt("#rider-map",p=>{state.position=p;drawRiderMap();if(state.online)run(ping);});
    drawRiderMap();
  }
  function drawRiderMap() {
    if(state.role!=="rider"||!riderMap)return;
    const pts=[],active=state.orders.filter(o=>o.rider===state.rider&&!["DELIVERED","CANCELLED"].includes(o.status));
    if(state.position)pts.push({...state.position,kind:"rider",label:"Your rider"});
    if(active.length){const o=active[0],target=o.status==="PICKED_UP"?o.dropoff:o.pickup;
      pts.push({...target,kind:o.status==="PICKED_UP"?"dropoff":"pickup",label:"Next target"});}
    riderMap.set(pts,pts);
  }
  function simulateRide() {
    if(!state.online||!state.rider)throw new Error("Go online first.");
    const o=state.orders.find(x=>x.rider===state.rider&&["READY","PICKED_UP"].includes(x.status));
    if(!o)throw new Error("Accept an offer before simulating a ride.");
    const target=o.status==="PICKED_UP"?o.dropoff:o.pickup;
    const start={...state.position},begin=performance.now(),duration=15000;
    clearInterval(moving);
    moving=setInterval(()=>{
      const f=Math.min(1,(performance.now()-begin)/duration);
      state.position={lat:start.lat+(target.lat-start.lat)*f,lng:start.lng+(target.lng-start.lng)*f};
      drawRiderMap();
      if(f>=1){clearInterval(moving);run(ping);toast("Target reached.");}
    },250);
    toast("Simulated ride started.");
  }
  function renderRider() {
    const box=$("#rider-offers"),queue=$("#rider-queue");if(!box||!queue)return;
    box.replaceChildren();queue.replaceChildren();
    if(!state.rider||!state.offers.length)box.append(el("p","empty","No pending offers."));
    state.offers.forEach(f=>{
      const {card,body}=orderCard(f.order),bar=el("div","countdown"),fill=el("i");
      bar.append(fill);fill.dataset.expires=String(f.expires_at);
      const countdown=el("small","offer-clock");countdown.dataset.expires=String(f.expires_at);
      body.append(countdown,bar,el("p","muted","Payout: ₹45.00 · demo estimate"),
        btn("Accept offer","primary",async()=>{await api("/api/riders/"+state.rider+"/offers/"+f.offer_id+"/accept",{});toast("Offer accepted.");await refresh();}),
        btn("Reject","danger",async()=>{await api("/api/riders/"+state.rider+"/offers/"+f.offer_id+"/reject",{});toast("Offer rejected.");await refresh();}));
      box.append(card);
    });
    const active=state.orders.filter(o=>o.rider===state.rider&&["READY","PICKED_UP"].includes(o.status));
    if(!active.length)queue.append(el("p","empty","No active deliveries."));
    active.forEach(o=>{
      const {card,body}=orderCard(o);
      body.append(btn(o.status==="READY"?"Confirm pickup":"Complete delivery","primary",
        ()=>transition(o.id,o.status==="READY"?"PICKED_UP":"DELIVERED")));queue.append(card);
    });
    updateClocks();drawRiderMap();
  }
  function updateClocks() {
    document.querySelectorAll("[data-expires]").forEach(n=>{
      const remaining=Math.max(0,Number(n.dataset.expires)-Date.now());
      if(n.tagName==="I")n.style.width=Math.min(100,remaining/300)+"%";
      else n.textContent=Math.ceil(remaining/1000)+"s remaining";
    });
  }
  function adminView() {
    mount("");const root=$("#workspace");
    root.append(hero("Live operations","Monitor rider capacity, active orders and dispatch activity across the workspace."));
    const actions=el("div","actions");
    actions.append(btn("Run mini traffic simulation","primary",startSimulation));root.append(actions);
    const metrics=el("div","metrics");metrics.id="metrics";root.append(metrics);
    root.append(section("Dispatch map","Online and offline riders, kitchens and active deliveries."));
    const map=el("div","map");map.id="ops-map";root.append(map);
    opsMap=mapAt("#ops-map");
    root.append(section("Active orders","Live operational overview."));
    const orders=el("div","cards");orders.id="ops-orders";root.append(orders);
    root.append(section("Rider fleet","Capacity and last heartbeat."));
    const fleet=el("div","cards");fleet.id="ops-riders";root.append(fleet);
  }
  function renderAdmin() {
    const metrics=$("#metrics");if(!metrics)return;
    const active=state.orders.filter(o=>!["DELIVERED","CANCELLED"].includes(o.status));
    const online=state.riders.filter(r=>r.is_online);
    const values=[["Online riders",online.length],["Pending offers",state.metrics.pending_offers??0],
      ["Active orders",active.length],["Average ETA",state.metrics.average_eta==null?"—":state.metrics.average_eta+" min"],
      ["Delivered / min",state.metrics.delivered_per_minute??0],["Available capacity",online.reduce((n,r)=>n+r.capacity-r.active_orders,0)]];
    metrics.replaceChildren(...values.map(([label,value])=>{
      const m=el("article","panel metric");m.append(el("small","",label),el("strong","",value));return m;
    }));
    const pts=[...kitchens.map(k=>({...k,kind:"pickup",label:k.name})),
      ...state.riders.filter(r=>r.lat!==null).map(r=>({...r,kind:"rider",label:r.is_online?"Online rider":"Offline rider"})),
      ...active.map(o=>({...o.dropoff,kind:"dropoff",label:"Order dropoff"}))];
    opsMap?.set(pts);
    const orders=$("#ops-orders"),fleet=$("#ops-riders");orders.replaceChildren();fleet.replaceChildren();
    active.forEach(o=>{const {card}=orderCard(o);orders.append(card);});
    if(!active.length)orders.append(el("p","empty","No active orders."));
    state.riders.forEach(r=>{
      const card=el("article","panel");card.append(el("h3","","Rider "+r.id.slice(0,6)),
        badge(r.is_online?"ONLINE":"OFFLINE",r.is_online?"good":""),el("p","muted",r.active_orders+" / "+r.capacity+" active"));
      fleet.append(card);
    });
    if(!state.riders.length)fleet.append(el("p","empty","No riders created yet."));
  }
  async function startSimulation() {
    if(simulation)throw new Error("A simulation is already running.");
    simulation={riders:[],orders:[]};
    try {
      for(let i=0;i<4;i++){
        const r=await api("/api/demo/riders",{capacity:2});
        const p={lat:12.9716+(i-2)*.001,lng:77.5946+(i-2)*.001};
        await api("/api/riders/"+r.id+"/location",p);
        simulation.riders.push({id:r.id,...p});
      }
      for(let i=0;i<6;i++){
        const k=kitchens[i%kitchens.length];
        const o=await api("/api/orders",{restaurant:k.id,customer:"simulation",lat:k.lat,lng:k.lng,
          pickup:{lat:k.lat,lng:k.lng},dropoff:{lat:k.lat+.003,lng:k.lng+.003},
          items:[{name:k.dishes[0][0],price:k.dishes[0][1],quantity:1}]},{"Idempotency-Key":crypto.randomUUID()});
        await api("/api/demo/orders/"+o.id+"/confirm-payment",{amount:o.total});
        await api("/api/orders/"+o.id+"/status",{status:"ACCEPTED"});
        await api("/api/orders/"+o.id+"/status",{status:"READY"});simulation.orders.push(o.id);
      }
      toast("Simulation started: 4 riders, 6 orders.");
      simTimer=setInterval(()=>run(simulationTick),5000);
      await simulationTick();
    } catch(e) {clearInterval(simTimer);simulation=null;throw e;}
  }
  let simBusy=false;
  async function simulationTick() {
    if(!simulation||simBusy)return;simBusy=true;
    try {
      let completed=0;
      for(const r of simulation.riders){
        const offers=await api("/api/demo/riders/"+r.id+"/offers");
        for(const f of offers)if(simulation.orders.includes(f.order_id)){
          try{await api("/api/riders/"+r.id+"/offers/"+f.offer_id+"/accept",{});}catch(_){}
        }
      }
      const orders=await api("/api/demo/orders");
      for(const r of simulation.riders){
        const active=orders.find(o=>o.rider===r.id&&["READY","PICKED_UP"].includes(o.status));
        if(active){
          const target=active.status==="READY"?active.pickup:active.dropoff;
          const d=Math.hypot(target.lat-r.lat,target.lng-r.lng);
          const f=d<.0005?1:.55;
          r.lat+=(target.lat-r.lat)*f;r.lng+=(target.lng-r.lng)*f;
          if(f===1)await api("/api/orders/"+active.id+"/status",{status:active.status==="READY"?"PICKED_UP":"DELIVERED"});
        }
        await api("/api/riders/"+r.id+"/location",{lat:r.lat,lng:r.lng});
      }
      completed=orders.filter(o=>simulation.orders.includes(o.id)&&o.status==="DELIVERED").length;
      if(completed===simulation.orders.length){
        for(const r of simulation.riders)await api("/api/demo/riders/"+r.id+"/offline",{});
        clearInterval(simTimer);simulation=null;toast("Traffic simulation complete.");
      }
      await refresh();
    } finally {simBusy=false;}
  }
  function openSupport() {
    const select=$("#support-order"),dialog=$("#support-dialog");
    select.replaceChildren();
    myOrders().forEach(o=>{const opt=el("option","",o.id.slice(0,8)+" · "+o.status);opt.value=o.id;select.append(opt);});
    if(state.selected)select.value=state.selected;
    $("#answers").replaceChildren();
    if(!select.options.length)$("#answers").append(el("p","muted","Place an order to ask about its status."));
    dialog.showModal();
  }
  async function ask(question) {
    const id=$("#support-order").value;if(!id)throw new Error("Select an order first.");
    const response=await api("/api/support/ask",{order_id:id,question});
    const answer=el("div","answer");
    answer.append(el("strong","",question),el("p","",response.answer||"Order status: "+response.status),
      badge(response.reason||response.delay_reason||"ORDER LOOKUP"));
    $("#answers").append(answer);
  }
  $("#close-support").onclick=()=>$("#support-dialog").close();
  $("#questions").onclick=e=>{const b=e.target.closest("button");if(b)run(()=>ask(b.textContent));};
  $("#support-form").onsubmit=e=>{e.preventDefault();const input=e.target.elements.question,q=input.value.trim();
    if(q)run(async()=>{await ask(q);input.value="";});};
  function updateViews() {
    if(state.role==="customer"){renderMenu();renderHistory();if(state.tracking)drawTracking();}
    if(state.role==="restaurant")renderKitchen();
    if(state.role==="rider")renderRider();
    if(state.role==="admin")renderAdmin();
  }
  async function refresh() {
    if(refreshBusy)return;refreshBusy=true;
    try {
      const [orders,riders,metrics]=await Promise.all([api("/api/demo/orders"),api("/api/demo/riders"),api("/api/demo/metrics")]);
      state.orders=orders;state.riders=riders;state.metrics=metrics;
      state.offers=state.rider?await api("/api/demo/riders/"+state.rider+"/offers"):[];
      updateViews();
    } catch(e) {if(!state.orders.length)toast("Local API unavailable. "+e.message);}
    finally{refreshBusy=false;}
  }
  render();run(refresh);
  setInterval(()=>run(refresh),3000);setInterval(updateClocks,1000);
})();
