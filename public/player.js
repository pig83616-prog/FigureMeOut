const socket=io(),$=id=>document.getElementById(id);
let roomCode="",playerId="",me=null,myCode="",timer,clientId=localStorage.getItem("fmo-client-id");
if(!clientId){clientId=(crypto.randomUUID?crypto.randomUUID():String(Date.now())+Math.random());localStorage.setItem("fmo-client-id",clientId)}
const saved=(()=>{try{return JSON.parse(localStorage.getItem("fmo-player")||"null")}catch{return null}})();

/* iOS Safari: avoid relying on maxlength for short numeric/alphanumeric codes. */
$("roomCode").addEventListener("input",()=>{
  const field=$("roomCode"),clean=field.value.toUpperCase().replace(/[^A-Z0-9]/g,"").slice(0,4);
  if(field.value!==clean)field.value=clean;
});
$("targetCode").addEventListener("input",()=>{
  const field=$("targetCode"),clean=field.value.replace(/[^0-9]/g,"").slice(0,4);
  if(field.value!==clean)field.value=clean;
});
\nconst show=id=>$(id).classList.remove("hidden"),hide=id=>$(id).classList.add("hidden"),msg=(id,t)=>$(id).textContent=t,esc=s=>String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function home(message=""){
  clearInterval(timer);localStorage.removeItem("fmo-player");roomCode="";playerId="";me=null;
  $("playerName").value="";$("roomCode").value="";$("targetCode").value="";$("myPlayerCode").textContent="----";myCode="";
  hide("gamePanel");hide("joinPanel");show("roomPanel");msg("roomMsg",message);
}
function draw(s){
  me=s.players.find(p=>p.id===playerId)||me;
  $("gameStatus").textContent=({lobby:"等待主持人開始",running:"遊戲進行中",finished:"遊戲已結束"})[s.status];
  if(me){
    $("errors").textContent=me.errors+" / 3";$("myKills").textContent=me.kills;
    if(!me.alive){show("deadPanel");hide("attackArea")}else hide("deadPanel");
    if(me.locked){show("lockedPanel");hide("attackArea")}else hide("lockedPanel");
  }
  $("killFeed").innerHTML=s.kills.map(k=>`<div class="kill-row">${esc(k.killer)} 擊殺 ${esc(k.victim)}</div>`).join("")||"目前尚無紀錄";
  clearInterval(timer);
  if(s.status==="running"){
    const update=()=>{$("timer").textContent=Math.max(0,Math.ceil((s.endsAt-Date.now())/1000));$("attackBtn").disabled=!me||!me.alive||me.locked||s.endsAt<=Date.now()};
    update();timer=setInterval(update,500);
  }else{$("timer").textContent=s.status==="lobby"?"等待開始":"00:00";$("attackBtn").disabled=true}
}
if(saved){
  roomCode=saved.roomCode;playerId=saved.playerId;
  socket.emit("player:resume",{roomCode,playerId,clientId},r=>{
    if(r.ok){me=r.me;myCode=r.me.code;hide("roomPanel");hide("joinPanel");show("gamePanel");$("myPlayerCode").textContent=myCode;draw(r.state)}
    else{localStorage.removeItem("fmo-player");roomCode="";playerId=""}
  });
}
$("checkRoom").onclick=()=>{
  if(localStorage.getItem("fmo-player")){msg("roomMsg","您已在房間內，請先離開目前房間。");return}
  roomCode=$("roomCode").value.trim();
  socket.emit("room:check",{roomCode,clientId},r=>{
    if(!r.ok){msg("roomMsg",r.error);return}
    show("joinPanel");msg("roomMsg","房間確認成功。");
  });
};
$("joinBtn").onclick=()=>{
  if(localStorage.getItem("fmo-player")){msg("joinMsg","您已在房間內，請先離開目前房間。");return}
  const name=$("playerName").value.trim();
  $("joinBtn").disabled=true;
  socket.emit("player:join",{roomCode,name,clientId},r=>{
    $("joinBtn").disabled=false;
    if(!r.ok){msg("joinMsg",r.error);return}
    playerId=r.playerId;myCode=r.playerCode;me={id:playerId,code:myCode};
    localStorage.setItem("fmo-player",JSON.stringify({roomCode,playerId,clientId}));
    $("playerName").value="";$("roomCode").value="";$("targetCode").value="";
    $("myPlayerCode").textContent=myCode;
    hide("roomPanel");hide("joinPanel");show("gamePanel");draw(r.state);
  });
};
$("leaveBtn").onclick=()=>{
  if(!confirm("確定離開目前活動房間？"))return;
  $("leaveBtn").disabled=true;
  socket.emit("player:leave",r=>{
    $("leaveBtn").disabled=false;
    if(!r.ok){msg("attackMsg",r.error);return}
    home("您已離開活動房間，可以加入其他房間。");
  });
};
$("attackBtn").onclick=()=>socket.emit("player:attack",{targetCode:$("targetCode").value.trim()},r=>{msg("attackMsg",r.message||r.error);$("targetCode").value=""});
socket.on("room-state",s=>{if(s.roomCode===roomCode&&playerId)draw(s)});
socket.on("you-died",()=>{show("deadPanel");hide("attackArea");msg("gameStatus","您已陣亡")});
socket.on("notice",t=>msg("attackMsg",t));
socket.on("room:force-exit",payload=>home(payload?.message||"主持人已結束活動，您已返回首頁。"));
