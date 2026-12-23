const str={type:'string'},num={type:'number'},integer={type:'integer'};
const object=(properties,required=Object.keys(properties))=>({type:'object',properties,required});
const coords={lat:{...num,minimum:-90,maximum:90},lng:{...num,minimum:-180,maximum:180}};
const item=object({name:str,price:integer,quantity:integer});
const order=object({restaurant:str,customer:str,...coords,items:{type:'array',items:item},
 pickup:object(coords),dropoff:object(coords),promo:{type:'string',enum:['','TOMATO50','FREEDEL']}},
 ['restaurant','customer','lat','lng','items']);
const content=schema=>({'application/json':{schema}});
const operation=(summary,params=[],body=null,response={type:'object'})=>({
 summary,parameters:params,...(body?{requestBody:{required:true,content:content(body)}}:{}),
 responses:{200:{description:'Success',content:content(response)},400:{description:'Invalid input'},404:{description:'Not found'},409:{description:'Conflict'}}
});
const id=name=>({name,in:'path',required:true,schema:str});
const spec={openapi:'3.0.3',info:{title:'Tomato Dispatch local workflow',version:'1.0.0',
 description:'Local demonstration API. Actor and payment demo routes are not intended for public deployment.'},paths:{
 '/api/orders':{post:operation('Place an order',[{name:'Idempotency-Key',in:'header',required:true,schema:str}],order)},
 '/api/orders/{id}':{get:operation('Read an order',[id('id')])},
 '/api/orders/{id}/status':{post:operation('Change order status',[id('id')],object({status:{type:'string',enum:['ACCEPTED','READY','PICKED_UP','DELIVERED','CANCELLED']}}))},
 '/api/riders/{id}/location':{post:operation('Record rider position',[id('id')],object(coords))},
 '/api/riders/{id}/offers':{get:operation('List current offers',[id('id')],null,object({offers:{type:'array',items:object({offer_id:str,order_id:str})}}))},
 '/api/riders/{id}/offers/{offerId}/accept':{post:operation('Accept an offer',[id('id'),id('offerId')])},
 '/api/riders/{id}/offers/{offerId}/reject':{post:operation('Reject an offer',[id('id'),id('offerId')])},
 '/api/orders/{id}/track':{get:{summary:'Stream tracking updates',parameters:[id('id')],responses:{
  200:{description:'SSE tracking events containing status, rider and ETA',content:{'text/event-stream':{schema:str}}},404:{description:'Order not found'}}}},
 '/api/support/ask':{post:operation('Look up a grounded order answer',[],object({order_id:str,question:str}))},
 '/api/demo/riders':{get:operation('List local demo riders'),post:operation('Create a local demo rider',[],object({capacity:integer},[]))},
 '/api/demo/orders':{get:operation('List local demo orders')},
 '/api/demo/metrics':{get:operation('Read local dispatch metrics')},
 '/api/demo/riders/{id}/offers':{get:operation('Read offer deadlines and order details',[id('id')])},
 '/api/demo/riders/{id}/offline':{post:operation('Set a demo rider offline',[id('id')])},
 '/api/demo/orders':{get:operation('List local demo orders')},
 '/api/demo/orders/{id}/confirm-payment':{post:operation('Confirm a synthetic local payment',[id('id')],object({amount:integer}))}
}};
module.exports={spec};
