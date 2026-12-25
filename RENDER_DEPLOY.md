# Render 部署

1. 在 Render 選擇 New → Blueprint。
2. 選取此 GitHub Repository，Render 會讀取根目錄的 `render.yaml`。
3. 等待 Web Service 部署完成。
4. 玩家入口為 `/`；主持人後台為 `/host.html`。

使用 Node.js 22、`npm install`、`npm start`。房間資料存於記憶體，重啟或重新部署會清除；請維持單一 instance，活動進行中不要部署。
