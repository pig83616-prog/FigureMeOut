const express = require("express");
const http = require("http");
const crypto = require("crypto");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const rooms = new Map();
const PORT = process.env.PORT || 3000;
app.use(express.static("public"));
app.get("/", (_req, res) => res.sendFile(require("path").join(__dirname, "public", "index.html")));

const id = () => crypto.randomBytes(18).toString("hex");
const validRoom = s => /^[A-Za-z0-9]{4}$/.test(String(s || ""));
const validCode = s => /^\d{4}$/.test(String(s || ""));
const clean = s => String(s || "").trim().slice(0, 24);

function state(room, host = false) {
  return {
    roomCode: room.code, status: room.status, endsAt: room.endsAt,
    players: [...room.players.values()].map(p => ({
      id:p.id, name:p.name, ...(host ? {code:p.code} : {}),
      alive:p.alive, errors:p.errors, locked:p.locked, kills:p.kills
    })),
    kills: room.kills
  };
}
function broadcast(room) {
  io.to(room.code).emit("room-state", state(room));
  io.to("host:" + room.code).emit("host-state", state(room, true));
}
function finish(room) {
  if (room.status === "running" && Date.now() >= room.endsAt) {
    room.status = "finished"; room.endsAt = null; broadcast(room);
    io.to(room.code).emit("notice", "時間到！遊戲結束。");
  }
}
setInterval(() => { for (const room of rooms.values()) finish(room); }, 500);

io.on("connection", socket => {
  socket.on("host:create", ({roomCode, duration, capacity}, cb = () => {}) => {
    roomCode = String(roomCode || "").trim();
    duration = Number(duration); capacity = Number(capacity);
    if (!validRoom(roomCode)) return cb({ok:false,error:"房間密碼必須為四位英數字。"});
    if (rooms.has(roomCode)) return cb({ok:false,error:"此房間密碼已存在。"});
    if (!Number.isInteger(duration) || duration < 1 || duration > 240) return cb({ok:false,error:"遊戲時間需為 1 至 240 分鐘。"});
    if (!Number.isInteger(capacity) || capacity < 2 || capacity > 200) return cb({ok:false,error:"人數上限需為 2 至 200 人。"});
    const adminKey = id();
    const room = {code:roomCode,adminKey,duration,capacity,status:"lobby",endsAt:null,players:new Map(),codes:new Map(),kills:[]};
    rooms.set(roomCode, room); socket.join("host:" + roomCode);
    socket.data.hostRoom = roomCode;
    cb({ok:true,adminKey,state:state(room,true)});
    broadcast(room);
  });
  socket.on("host:resume", ({roomCode,adminKey}, cb = () => {}) => {
    const room = rooms.get(String(roomCode || ""));
    if (!room || room.adminKey !== adminKey) return cb({ok:false});
    socket.join("host:" + room.code); cb({ok:true,state:state(room,true),capacity:room.capacity});
  });
  socket.on("host:start", ({roomCode,adminKey}, cb = () => {}) => {
    const room = rooms.get(String(roomCode || ""));
    if (!room || room.adminKey !== adminKey) return cb({ok:false,error:"主持人驗證失敗。"});
    if (room.status !== "lobby" || room.players.size < 2) return cb({ok:false,error:"至少需要兩位玩家且房間尚未開始。"});
    room.status = "running"; room.endsAt = Date.now() + room.duration * 60000;
    broadcast(room); io.to(room.code).emit("notice","遊戲開始！"); cb({ok:true});
  });
  socket.on("host:end", ({roomCode,adminKey}, cb = () => {}) => {
    const room = rooms.get(String(roomCode || ""));
    if (!room || room.adminKey !== adminKey) return cb({ok:false,error:"主持人驗證失敗。"});
    if (room.status === "running") { room.status="finished"; room.endsAt=null; broadcast(room); }
    cb({ok:true});
  });
  socket.on("room:check", ({roomCode}, cb = () => {}) => {
    const room = rooms.get(String(roomCode || ""));
    if (!room || room.status !== "lobby") return cb({ok:false,error:"找不到可加入的房間。"});
    cb({ok:true});
  });
  socket.on("player:join", ({roomCode,name,playerCode}, cb = () => {}) => {
    const room = rooms.get(String(roomCode || ""));
    name = clean(name); playerCode = String(playerCode || "");
    if (!room || room.status !== "lobby") return cb({ok:false,error:"房間不存在或遊戲已開始。"});
    if (!name || !validCode(playerCode)) return cb({ok:false,error:"請輸入姓名及四位數字。"});
    if (room.players.size >= room.capacity) return cb({ok:false,error:"房間人數已額滿。"});
    if (room.codes.has(playerCode)) return cb({ok:false,error:"此數字已被使用。"});
    const player = {id:id(),name,code:playerCode,alive:true,errors:0,locked:false,kills:0,socketId:socket.id};
    room.players.set(player.id,player); room.codes.set(playerCode,player.id);
    socket.join(room.code); socket.data.roomCode=room.code; socket.data.playerId=player.id;
    cb({ok:true,playerId:player.id,state:state(room)}); broadcast(room);
  });
  socket.on("player:resume", ({roomCode,playerId}, cb = () => {}) => {
    const room = rooms.get(String(roomCode || "")); const p = room && room.players.get(playerId);
    if (!p) return cb({ok:false});
    p.socketId=socket.id; socket.join(room.code); socket.data.roomCode=room.code; socket.data.playerId=p.id;
    cb({ok:true,state:state(room),me:{id:p.id}});
  });
  socket.on("player:attack", ({targetCode}, cb = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    const p = room && room.players.get(socket.data.playerId);
    if (!p) return cb({ok:false,error:"玩家連線失效，請重新加入。"});
    finish(room);
    if (room.status !== "running" || !p.alive || p.locked) return cb({ok:false,error:"目前無法攻擊。"});
    targetCode=String(targetCode || "");
    if (!validCode(targetCode) || targetCode === p.code) return cb({ok:false,error:"請輸入其他玩家的四位數字。"});
    const targetId=room.codes.get(targetCode), target=targetId && room.players.get(targetId);
    if (!target || !target.alive) {
      p.errors++; if (p.errors >= 3) p.locked=true; broadcast(room);
      return cb({ok:false,error:p.locked?"誤殺已達三次，已失去輸入資格。":`輸入錯誤！目前誤殺 ${p.errors}/3 次。`});
    }
    target.alive=false; p.kills++;
    room.kills.unshift({id:id(),killer:p.name,victim:target.name,at:Date.now()});
    broadcast(room); io.to(target.socketId).emit("you-died"); cb({ok:true,message:`成功擊殺 ${target.name}！`});
  });
});
server.listen(PORT, () => console.log("Figure Me Out listening on " + PORT));
