# 拾頁 7 · 三人版型選圖室

入口 https://fa01-bot.github.io/yearbook-picker/ 已導向 https://yearbook-picker-v7.yearbook-picker.workers.dev/ 。舊版對應提交 c1509de，本機標籤 pre-v7-c1509de。新舊投票資料互不影響。

## 架構與限制

舊版以瀏覽器保存進度，跨裝置靠訪客自己提供 GitHub 寫入權限。nextKey 找不到下一張時會回傳當前圖片，tally 在三人尚未完票時又顯示 viewer。初選統計和決選共用顯示旗標，個人完票因而沒有明確出口。

新版由一個 Worker 提供同源前端、照片和 API，單一 SQLite Durable Object 串行處理操作。比另設資料庫、圖片服務和權限系統少一組設定。選用免費方案，上線前須核對帳號及限額。沒有設定付費自動升級。適用小組，不適合高流量公開投票。

資料表 book(id INTEGER PRIMARY KEY, body TEXT) 固定只用 id=1。body 記錄 epoch、全站 version、最近 30 個操作 ID 和 rounds。每輪獨立保存 pool、mode、votes、trail、resume、rev、picks 和 tie。圖片以 media/names.json 的陣列索引對應 t、p、o 三種檔案，建立後勿重排。GET /api/state 讀取目前及歷輪，POST /api/action 一次只接受一個合法動作，拒絕整份覆蓋。相同席位舊版本寫入回傳 409，載入伺服器狀態後需要核對重投。跨輪檢查全域版本。上限 50 輪，含決選。

任何能開啟網址的人都能讀取全部資料和原圖，操作任一號碼，包含 19 的開輪權。原圖保留原始中繼資料。來源檢查不等於身分驗證。不含私人金鑰。管理還原端點未設定密鑰時關閉。未配置流量防護，對外發布前請檢查圖片公開權限及流量限制。

## 操作與狀態

1. 點 19、18、2。start → voting → later。未選優先，稍後不算完票。左右鍵或滑動淘汰／喜歡，上鍵稍後，下鍵取消上一票。點圖看原圖。展開「找圖與改票」，先選分類再選檔名。切換分類不會改票，重新投票才會更新。個人選完即 waiting，可檢查改票。
2. 三人都完票後自動進 stats。至少兩票是三票加剛好兩票。切換分類保留勾選，可清空後「加選本類」，也能逐張增減。若共同喜歡不足三張，從其他類別補選。勾選兩三張並排比較。19 決定下一輪或決選，封存後可查看，不可再改。
3. final 每人選三張，確認前可替換。若第三名跨入選邊界同票，tie 只讓 19 從同票中補選。done 顯示共同結果和並列排名，可下載三份原圖和 CSV。
4. 每 3 秒輪詢。每票先寫入本機佇列，依序取得伺服器確認。初選與進階篩選可在斷線時繼續投已快取的圖片，預載接下來最多五張。首次開啟、其他未載入圖片和原圖需要網路。離線重開需要瀏覽器支援 Service Worker 且先前已快取網頁。關閉後用同一瀏覽器點原號碼重試。確認同步前勿清除網站資料或換機。最後一票未確認時不會提前解鎖統計。
5. 同一席位衝突以伺服器接受的版本為準，未套用操作留存在該瀏覽器 book7:號碼:conflict 供排查，請核對後重投。同一瀏覽器避免多分頁同時操作同一號碼。決選未確認的勾選是這台裝置的草稿，確認送出後才跨裝置。網頁快取不包含 API 回應或原圖。更新圖片集合時須同步更新 sw.js 快取名稱及後端資料集，避免索引錯置。

## 安裝、測試與部署

使用 Node 24，npm ci，npx playwright install chromium。原圖另存，不在公開原始碼中。若沒有 public/media，以安裝 Pillow 的 Python 執行 python prepare.py "原圖資料夾"。它複製 215 張 JPG 並逐一比對 SHA-256，產生 1440 和 320 像素版本。只在新專案初始化時使用。原圖不可提交到公開 Git。

- npm test 跑狀態機。另開終端執行 npx wrangler dev --local --port 28762 --persist-to ../isolated-A，使用全新路徑。再執行 npm run flow，測試使用實際 215 張圖片和隔離投票資料。不應在正式站執行。CHROME 可指定瀏覽器執行檔。
- 另啟全新路徑的 28770 埠，執行 node reliability.mjs 驗證手機滑動、離線重開、衝突和重送。兩套瀏覽器測試均可用 TEST_PORT 指定本機測試埠。
- API 測試另用全新路徑和 28763 埠，.dev.vars 的 RESTORE_SECRET 和測試端環境變數 TEST_SECRET 設同一筆隨機測試值後執行 node api-test.mjs。勿使用正式密鑰。
- 發布前執行 python verify.py "原圖資料夾" 驗證全部圖片及順序。部署後用 node smoke.mjs https://實際站名 執行唯讀檢查，再用兩台裝置確認同步。
- npm run check 僅試建置。確認允許公開原圖、授權免費帳號並備份後，執行 npx wrangler login 及 npx wrangler deploy。先驗證新 workers.dev 網址，才將原 GitHub Pages 換為導向新站的入口。不可把 public 單獨發布到 Pages，因為 /api 需要同源 Worker。

## 備份與回滾

在個人完票等待、共同統計或最終結果畫面展開「更多選項」，點「備份投票紀錄」下載 JSON，另行保存原圖和 names.json。還原前備份現況，管理者以 npx wrangler secret put RESTORE_SECRET 設定長隨機值。由管理端對同源 /api/restore 發出 POST，Origin 為正式站 origin，Content-Type 為 application/json，Authorization 為 Bearer 加空格及密鑰，本文為備份 JSON。按輪重播有效操作，還原會覆寫現況、增加 epoch，拒絕舊裝置過期操作。非空備份才可還原。完成後以 npx wrangler secret delete RESTORE_SECRET 關閉。勿將密鑰放入前端或公開檔案。
程式回滾使用前一個 Worker 部署版本，資料另行還原。原站可用 Git revert 撤回入口變更，或從 c1509de 建立修復分支。保留舊站資料與原始圖片。

