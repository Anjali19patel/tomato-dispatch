/* Interactive Leaflet maps with an offline schematic fallback. */
(() => {
  const center = {lat: 12.9716, lng: 77.5946};
  let leafletPromise;
  function leaflet() {
    if (window.L) return Promise.resolve(window.L);
    if (!leafletPromise) leafletPromise = new Promise((resolve, reject) => {
      const css = document.createElement("link");
      css.rel = "stylesheet"; css.href = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css";
      document.head.append(css);
      const script = document.createElement("script");
      script.src = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js";
      script.onload = () => resolve(window.L);
      script.onerror = reject;
      document.head.append(script);
    });
    return leafletPromise;
  }
  window.TomatoMap = function(container, onPick) {
    let map, layer, L, destroyed = false, fitted = false, points = [], route = [];
    const fallback = document.createElement("div");
    fallback.className = "map-fallback";
    container.append(fallback);
    const xy = p => ({
      x: Math.max(2, Math.min(98, 50 + (p.lng-center.lng)/.05*100)),
      y: Math.max(4, Math.min(96, 50 - (p.lat-center.lat)/.036*100))
    });
    function drawFallback() {
      fallback.querySelectorAll(".map-pin").forEach(n => n.remove());
      points.forEach(p => {
        if (!Number.isFinite(p.lat) || !Number.isFinite(p.lng)) return;
        const pos = xy(p), pin = document.createElement("span");
        pin.className = "map-pin " + (p.kind || "");
        pin.style.left = pos.x+"%"; pin.style.top = pos.y+"%";
        pin.title = p.label || ""; pin.textContent = p.kind === "rider" ? "●" : p.kind === "dropoff" ? "⌂" : "●";
        fallback.append(pin);
      });
    }
    fallback.addEventListener("click", e => {
      if (!onPick) return;
      const r = fallback.getBoundingClientRect();
      onPick({lat:center.lat+(.5-(e.clientY-r.top)/r.height)*.036,
        lng:center.lng+((e.clientX-r.left)/r.width-.5)*.05});
    });
    function drawLeaflet() {
      if (!map) return;
      layer.clearLayers();
      const valid = points.filter(p => Number.isFinite(p.lat) && Number.isFinite(p.lng));
      valid.forEach(p => {
        const color = p.kind === "rider" ? "#28664c" : p.kind === "dropoff" ? "#394d91" : "#be3826";
        const icon = L.divIcon({className:"",html:'<span style="display:block;width:20px;height:20px;border:3px solid white;background:'+color+';border-radius:50%;box-shadow:0 2px 8px #0005"></span>',iconSize:[20,20]});
        L.marker([p.lat,p.lng],{icon}).bindTooltip(p.label || "Location").addTo(layer);
      });
      if (route.length>1) L.polyline(route.map(p=>[p.lat,p.lng]),{color:"#be3826",weight:4,dashArray:"7 6"}).addTo(layer);
      if (!fitted && valid.length>1) {
        map.fitBounds(valid.map(p=>[p.lat,p.lng]),{padding:[25,25],maxZoom:15}); fitted=true;
      }
    }
    leaflet().then(lib => {
      if (destroyed || !container.isConnected) return;
      L=lib; fallback.remove();
      map=L.map(container).setView([center.lat,center.lng],14);
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",{
        attribution:"© OpenStreetMap contributors",maxZoom:19
      }).addTo(map);
      layer=L.layerGroup().addTo(map);
      if (onPick) map.on("click",e=>onPick({lat:e.latlng.lat,lng:e.latlng.lng}));
      drawLeaflet();
    }).catch(()=>{});
    return {
      set(nextPoints, nextRoute=[]) { points=nextPoints; route=nextRoute; drawFallback(); drawLeaflet(); },
      destroy() { if(destroyed)return; destroyed=true; if(map) map.remove(); else fallback.remove(); }
    };
  };
})();
