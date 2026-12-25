const express = require("express");
const http = require("http");
const crypto = require("crypto");
const path = require("path");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const rooms = new Map();
const activeClients = new Map();
const PORT = process.env.PORT || 3000;

app.use(express.static("public"));
app.get("/", (_req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));

const id = () => crypto.randomBytes(18).toString("hex");
const validRoom = s => /^[A-Za-z0-9]{4}$/.test(String(s || ""));
const validCode = s => /^\d{4}$/.test(String(s || ""));
const generatePlayerCode = room => {
  let code;
  do { code = String(crypto.randomInt(0, 10000)).padStart(4, "0"); } while (room.codes.has(code));
  return code;
};
const clean = s => String(s || "").trim().slice(0, 24);

function state(room, host = false) {
  return {
    roomCode: room.code,
    status: room.status,
    endsAt: room.endsAt,
    players: [...room.players.values()].map(p => ({
      id:p.id, name:p.name, ...(host ? {code:p.code} : {}),
      alive:p.alive, errors:p.errors, locked:p.locked, kills:p.kills
    })),
    kills: room.kills,
    ...(host ? {settlement:room.settlement || null} : {})
  };
}
function broadcast(room) {
  io.to(room.code).emit("room-state", state(room));
  io.to("host:" + room.code).emit("host-state", state(room, true));
}
function finish(room) {
  if (room.status === "running" && Date.now() >= room.endsAt) {
    room.status = "finished";
    room.endsAt = null;
    broadcast(room);
    io.to(room.code).emit("notice", "時間到！遊戲結束，可等待主持人結算。");
  }
}
function removePlayer(room, player) {
  room.players.delete(player.id);
  room.codes.delete(player.code);
  if (player.clientId) activeClients.delete(player.clientId);
}

setInterval(() => {
  for (const room of rooms.values()) finish(room);
}, 500);

io.on("connection", socket => {
  socket.on("host:create", ({roomCode, duration, capacity}, cb = () => {}) => {
    roomCode = String(roomCode || "").trim();
    duration = Number(duration);
    capacity = Number(capacity);
    if (!validRoom(roomCode)) return cb({ok:false,error:"房間密碼必須為四位英數字。"});
    if (rooms.has(roomCode)) return cb({ok:false,error:"此房間密碼已存在。"});
    if (!Number.isInteger(duration) || duration < 1 || duration > 240) return cb({ok:false,error:"遊戲時間需為 1 至 240 分鐘。"});
    if (!Number.isInteger(capacity) || capacity < 2 || capacity > 200) return cb({ok:false,error:"人數上限需為 2 至 200 人。"});
    const adminKey = id();
    const room = {code:roomCode,adminKey,duration,capacity,status:"lobby",endsAt:null,players:new Map(),codes:new Map(),kills:[],settlement:null};
    rooms.set(roomCode, room);
    socket.join("host:" + roomCode);
    socket.data.hostRoom = roomCode;
    cb({ok:true,adminKey,state:state(room,true)});
    broadcast(room);
  });

  socket.on("host:resume", ({roomCode,adminKey}, cb = () => {}) => {
    const room = rooms.get(String(roomCode || ""));
    if (!room || room.adminKey !== adminKey) return cb({ok:false});
    socket.join("host:" + room.code);
    socket.data.hostRoom = room.code;
    cb({ok:true,state:state(room,true),capacity:room.capacity});
  });

  socket.on("host:start", ({roomCode,adminKey}, cb = () => {}) => {
    const room = rooms.get(String(roomCode || ""));
    if (!room || room.adminKey !== adminKey) return cb({ok:false,error:"主持人驗證失敗。"});
    if (room.status !== "lobby" || room.players.size < 2) return cb({ok:false,error:"至少需要兩位玩家且房間尚未開始。"});
    room.status = "running";
    room.endsAt = Date.now() + room.duration * 60000;
    broadcast(room);
    io.to(room.code).emit("notice","遊戲開始！房間已鎖定，不再接受新玩家加入。");
    cb({ok:true});
  });

  // 提前結束是「中止並清空」：不保留結算快照。
  socket.on("host:end", ({roomCode,adminKey}, cb = () => {}) => {
    const room = rooms.get(String(roomCode || ""));
    if (!room || room.adminKey !== adminKey) return cb({ok:false,error:"主持人驗證失敗。"});
    io.to(room.code).emit("room:force-exit", {message:"主持人已提前結束活動，您已返回首頁。"});
    io.to("host:" + room.code).emit("host:room-ended");
    for (const player of room.players.values()) {
      if (player.clientId) activeClients.delete(player.clientId);
      const member = io.sockets.sockets.get(player.socketId);
      if (member) {
        member.data.roomCode = null;
        member.data.playerId = null;
        member.data.clientId = null;
      }
    }
    rooms.delete(room.code);
    io.in(room.code).socketsLeave(room.code);
    io.in("host:" + room.code).socketsLeave("host:" + room.code);
    socket.data.hostRoom = null;
    cb({ok:true});
  });

  // 結算會凍結本場資料並提供完整擊殺清單；與提前結束清空分開。
  socket.on("host:settle", ({roomCode,adminKey}, cb = () => {}) => {
    const room = rooms.get(String(roomCode || ""));
    if (!room || room.adminKey !== adminKey) return cb({ok:false,error:"主持人驗證失敗。"});
    if (room.status === "lobby") return cb({ok:false,error:"活動尚未開始，無法結算。"});
    finish(room);
    room.status = "finished";
    room.endsAt = null;
    room.settlement = {
      settledAt:Date.now(),
      roomCode:room.code,
      playerCount:room.players.size,
      players:[...room.players.values()].map(p => ({
        name:p.name, kills:p.kills, alive:p.alive, errors:p.errors, locked:p.locked
      })).sort((a,b) => b.kills-a.kills),
      kills:room.kills.map(k => ({...k}))
    };
    broadcast(room);
    cb({ok:true,settlement:room.settlement});
  });

  socket.on("room:check", ({roomCode,clientId}, cb = () => {}) => {
    if (clientId && activeClients.has(clientId)) return cb({ok:false,error:"您已在活動房間內，請先離開目前房間。"});
    const room = rooms.get(String(roomCode || ""));
    if (room) finish(room);
    if (!room || room.status !== "lobby") return cb({ok:false,error:"找不到可加入的房間，或活動已開始，暫不開放中途加入。"});
    cb({ok:true});
  });

  socket.on("player:join", ({roomCode,name,clientId}, cb = () => {}) => {
    const room = rooms.get(String(roomCode || ""));
    name = clean(name);
    clientId = String(clientId || "");
    if (!clientId || clientId.length > 100) return cb({ok:false,error:"玩家工作階段無效，請重新整理頁面。"});
    if (activeClients.has(clientId)) return cb({ok:false,error:"您已在活動房間內，請先離開目前房間。"});
    if (room) finish(room);
    if (!room || room.status !== "lobby") return cb({ok:false,error:"房間不存在或遊戲已開始，無法中途加入。"});
    if (!name) return cb({ok:false,error:"請輸入玩家姓名。"});
    if (room.players.size >= room.capacity) return cb({ok:false,error:"房間人數已額滿。"});
    const playerCode = generatePlayerCode(room);
    const player = {id:id(),name,code:playerCode,clientId,alive:true,errors:0,locked:false,kills:0,socketId:socket.id};
    room.players.set(player.id,player);
    room.codes.set(playerCode,player.id);
    activeClients.set(clientId,{roomCode:room.code,playerId:player.id});
    socket.join(room.code);
    socket.data.roomCode=room.code;
    socket.data.playerId=player.id;
    socket.data.clientId=clientId;
    cb({ok:true,playerId:player.id,playerCode:player.code,state:state(room)});
    broadcast(room);
  });

  socket.on("player:resume", ({roomCode,playerId,clientId}, cb = () => {}) => {
    const room = rooms.get(String(roomCode || ""));
    const p = room && room.players.get(playerId);
    if (!p || !clientId) return cb({ok:false});
    const active = activeClients.get(clientId);
    if (active && (active.roomCode !== room.code || active.playerId !== p.id)) return cb({ok:false});
    if (p.clientId && p.clientId !== clientId) activeClients.delete(p.clientId);
    p.clientId = clientId;
    p.socketId = socket.id;
    activeClients.set(clientId,{roomCode:room.code,playerId:p.id});
    socket.join(room.code);
    socket.data.roomCode=room.code;
    socket.data.playerId=p.id;
    socket.data.clientId=clientId;
    cb({ok:true,state:state(room),me:{id:p.id,code:p.code}});
  });

  socket.on("player:leave", (cb = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    const p = room && room.players.get(socket.data.playerId);
    if (!room || !p || p.socketId !== socket.id) return cb({ok:false,error:"目前沒有可離開的活動房間。"});
    removePlayer(room,p);
    socket.leave(room.code);
    socket.data.roomCode=null;
    socket.data.playerId=null;
    socket.data.clientId=null;
    broadcast(room);
    cb({ok:true});
  });

  socket.on("player:attack", ({targetCode}, cb = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    const p = room && room.players.get(socket.data.playerId);
    if (!p || p.socketId !== socket.id) return cb({ok:false,error:"玩家連線失效，請重新加入。"});
    finish(room);
    if (room.status !== "running" || !p.alive || p.locked) return cb({ok:false,error:"目前無法攻擊。"});
    targetCode=String(targetCode || "");
    if (!validCode(targetCode) || targetCode === p.code) return cb({ok:false,error:"請輸入其他玩家的四位數字。"});
    const targetId=room.codes.get(targetCode);
    const target=targetId && room.players.get(targetId);
    if (!target || !target.alive) {
      p.errors++;
      if (p.errors >= 3) p.locked=true;
      broadcast(room);
      return cb({ok:false,error:p.locked?"誤殺已達三次，已失去輸入資格。":`輸入錯誤！目前誤殺 ${p.errors}/3 次。`});
    }
    target.alive=false;
    p.kills++;
    room.kills.unshift({id:id(),killer:p.name,victim:target.name,at:Date.now()});
    broadcast(room);
    io.to(target.socketId).emit("you-died");
    cb({ok:true,message:`成功擊殺 ${target.name}！`});
  });
});

server.listen(PORT, () => console.log("Figure Me Out listening on " + PORT));
