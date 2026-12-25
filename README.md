# Figure Me Out－真人獵殺版

Node.js + Express + Socket.IO 即時多人遊戲原型。

## 網址
- 玩家入口：`/` 或 `/index.html`
- 主持人後台：`/host.html`

## 本機啟動
```bash
npm install
npm start
```

## Render 部署
此 Repository 根目錄包含 `render.yaml`，可在 Render 選擇 New → Blueprint 匯入。

## 注意
房間及玩家資料目前存在伺服器記憶體中；重新啟動或重新部署會清除資料。請維持單一 instance，正式活動期間不要部署。正式公開活動前建議補上主持人登入、持久化資料、速率限制及斷線重連測試。
