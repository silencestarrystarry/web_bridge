/* Cache only the public Mini shell. Never cache API responses or user files. */
var BASE=new URL("./",self.location.href);
var NAME="wb-mini-shell-v1:"+BASE.pathname;
var ASSETS=["","index.html","src/boot.js","src/mini.js"].map(function(x){return new URL(x,BASE).href;});
self.addEventListener("install",function(e){e.waitUntil(caches.open(NAME).then(function(c){return c.addAll(ASSETS);}).then(function(){return self.skipWaiting();}));});
self.addEventListener("activate",function(e){e.waitUntil(self.clients.claim());});
self.addEventListener("fetch",function(e){
  if(e.request.method!=="GET"||ASSETS.indexOf(e.request.url)<0)return;
  e.respondWith(fetch(e.request).catch(function(){return caches.open(NAME).then(function(c){return c.match(e.request);}).then(function(r){return r||Response.error();});}));
});
