const socket=io(),$=id=>document.getElementById(id);
let roomCode="",adminKey="",capacity=0,tick;
const saved=(()=>{try{return JSON.parse(sessionStorage.getItem("fmo-host")||"null")}catch{return null}})();
const show=id=>$(id).classList.remove("hidden"),hide=id=>$(id).classList.add("hidden"),esc=s=>String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function render(s){
  $("roomLabel").textContent=s.roomCode;
  $("countLabel").textContent=s.players.length+" / "+capacity;
  $("status").textContent=({lobby:"等待玩家加入",running:"遊戲進行中",finished:"遊戲已結束"})[s.status];
  $("players").innerHTML=s.players.map(p=>`<div class="player-row"><div><b>${esc(p.name)}</b><div class="small muted">密碼：${esc(p.code)}　誤殺：${p.errors}/3　擊殺：${p.kills}</div></div><span class="pill ${p.alive&&!p.locked?"alive":"dead"}">${!p.alive?"陣亡":p.locked?"禁止輸入":"存活"}</span></div>`).join("")||"尚無玩家";
  $("kills").innerHTML=s.kills.map(k=>`<div class="kill-row"><span>${esc(k.killer)} → ${esc(k.victim)}</span><span class="small muted">${new Date(k.at).toLocaleTimeString()}</span></div>`).join("")||"尚無紀錄";
  $("startBtn").disabled=s.status!=="lobby"||s.players.length<2;
  $("endBtn").disabled=false;
  $("settleBtn").disabled=s.status==="lobby"||!!s.settlement;
  clearInterval(tick);
  if(s.status==="running"){const update=()=>{$("timer").textContent=Math.max(0,Math.ceil((s.endsAt-Date.now())/1000));};update();tick=setInterval(update,500)}
  else $("timer").textContent=s.status==="finished"?"00:00":"等待開始";
  if(s.settlement)showSettlement(s.settlement);else hide("settlementPanel");
}
function showSettlement(data){
  $("settledAt").textContent=new Date(data.settledAt).toLocaleString();
  $("settlementPlayers").innerHTML=data.players.map((p,i)=>`<div class="player-row"><span>${i+1}. ${esc(p.name)} <span class="small muted">擊殺 ${p.kills} 次 · 誤殺 ${p.errors}/3</span></span><span class="pill ${p.alive?"alive":"dead"}">${p.alive?"存活":"陣亡"}</span></div>`).join("")||"無玩家資料";
  $("settlementKills").innerHTML=data.kills.map((k,i)=>`<div class="kill-row"><span>${i+1}. ${esc(k.killer)} 擊殺 ${esc(k.victim)}</span><span class="small muted">${new Date(k.at).toLocaleString()}</span></div>`).join("")||"本場沒有擊殺紀錄";
  show("settlementPanel");
}
function enter(s,cap){capacity=cap;hide("setupPanel");show("dashboard");render(s)}
function resetHost(message){
  clearInterval(tick);sessionStorage.removeItem("fmo-host");roomCode="";adminKey="";
  hide("dashboard");show("setupPanel");$("setupMsg").textContent=message||"活動房間已清除，可建立新房間。";
}
if(saved){
  roomCode=saved.roomCode;adminKey=saved.adminKey;
  socket.emit("host:resume",{roomCode,adminKey},r=>{if(r.ok)enter(r.state,r.capacity);else sessionStorage.removeItem("fmo-host")});
}
$("createBtn").onclick=()=>{
  roomCode=$("roomCode").value.trim();capacity=Number($("capacity").value);
  socket.emit("host:create",{roomCode,duration:Number($("duration").value),capacity},r=>{
    if(!r.ok){$("setupMsg").textContent=r.error;return}
    adminKey=r.adminKey;sessionStorage.setItem("fmo-host",JSON.stringify({roomCode,adminKey}));enter(r.state,capacity);
  });
};
$("startBtn").onclick=()=>socket.emit("host:start",{roomCode,adminKey},r=>{if(!r.ok)alert(r.error)});
$("endBtn").onclick=()=>{
  if(confirm("確定提前結束並清空此活動房間？所有玩家將立即返回首頁，且本場資料不會保留。"))
    socket.emit("host:end",{roomCode,adminKey},r=>{if(!r.ok)alert(r.error);else resetHost("活動已提前結束，房間與玩家資料已清空。")});
};
$("settleBtn").onclick=()=>{
  if(!confirm("確定結算本場活動？結算後將停止遊戲，並保留本場擊殺資訊供主持人查看。"))return;
  socket.emit("host:settle",{roomCode,adminKey},r=>{if(!r.ok)alert(r.error);else showSettlement(r.settlement)});
};
socket.on("host-state",render);
socket.on("host:room-ended",()=>resetHost("活動已提前結束，房間與玩家資料已清空。"));
