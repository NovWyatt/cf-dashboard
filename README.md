# cf-dashboard

Cloudflare Worker tự host (không cần cài thư viện ngoài) hiển thị toàn bộ tài nguyên đang chạy trên tài khoản Cloudflare của bạn, mức sử dụng so với hạn mức gói **Free / Paid**, ước tính chi phí, cảnh báo vận hành và liên kết mở nhanh tới đúng trang quản trị trên `dash.cloudflare.com`.

## Tính năng chính

- **Theo dõi hạn mức & dự báo chạm ngưỡng:** Workers + Pages Functions, KV, D1 (kèm cảnh báo trần `500 MB/DB` trên Free và `10 GB/DB` trên Paid), Durable Objects, **Queues** (`queueMessageOperationsAdaptiveGroups`), R2 (tự cập nhật lộ trình giá Standard Storage `$0,015 → $0,0185/GB-tháng` từ 01/01 & 15/03/2027), Workers AI, Pages Builds và **Observability** (ước tính GB nạp & GB-tháng lưu theo mô hình tính phí từ 01/12/2026).
- **Cảnh báo vận hành:** tự nổi bật Worker có lỗi hôm nay (kèm tỷ lệ lỗi), CPU p99 > 7 ms (Free), subrequest cao gần ngưỡng 50/req (Free), Pages deploy gần nhất thất bại, database D1 sắp chạm trần dung lượng mỗi DB, gắn nhãn `Log`/`Trace` và `Ngủ` (0 request 30 ngày & không có Cron).
- **Quản lý nhanh:** thanh tìm kiếm tức thì cho mọi tài nguyên, nút lọc Worker (`Đang chạy`, `Có lỗi`, `Bật Log/Trace`, `Có Cron`, `Ngủ`), liên kết sâu tới từng tài nguyên trên Cloudflare Dashboard, bảng tra cứu chính sách Cloudflare mới nhất và nút tải JSON.
- **API giám sát tự động:** `/api/summary`, `/api/summary?download=1` và `/api/alerts` hỗ trợ cả cookie phiên đăng nhập lẫn `Authorization: Bearer <DASH_PASSWORD>` để nối vào bot/script giám sát (Telegram, Discord, Uptime Kuma…).
- **Chạy an toàn trên Workers Free:** tự kiểm soát số lượng `fetch` dưới trần 50 subrequest/request của gói Free.

## Cài đặt & Deploy

1. **Tạo file cấu hình cục bộ** từ mẫu (file `wrangler.jsonc` đã nằm trong `.gitignore` để không vô tình đẩy `account_id` và tên miền riêng lên Git):
   ```powershell
   Copy-Item wrangler.example.jsonc wrangler.jsonc
   ```
   Mở `wrangler.jsonc` và thay `YOUR_CLOUDFLARE_ACCOUNT_ID` bằng Account ID Cloudflare của bạn, thay `cf.example.com` bằng tên miền riêng muốn dùng.

2. **Tạo API Token chỉ đọc** tại https://dash.cloudflare.com/profile/api-tokens → **Create Token** → **Create Custom Token** với các quyền **Read**:
   - **Account:** Account Analytics, Workers Scripts, D1, Workers KV Storage, Workers R2 Storage, Cloudflare Pages, Queues, Account Settings, Billing
   - **Zone:** Zone (*All zones from an account*)

3. **Đặt secret cho Worker** (dùng `npx wrangler` hoặc [`wm`](https://github.com/NovWyatt/wm)):
   ```powershell
   npx wrangler secret put CF_API_TOKEN
   npx wrangler secret put DASH_PASSWORD
   ```
   *(Nên đặt `DASH_PASSWORD` dài tối thiểu 16 ký tự.)*

4. **Deploy:**
   ```powershell
   npx wrangler deploy
   # hoặc nếu dùng wm:
   wm w deploy
   ```

## Cấu trúc dự án

| File | Vai trò |
|---|---|
| `wrangler.example.jsonc` | Mẫu cấu hình Worker (sao chép sang `wrangler.jsonc` trước khi deploy). |
| `src/limits.js` | Hạn mức, bảng giá và mốc chính sách Cloudflare (đối chiếu 18/12/2026). |
| `src/collect.js` | Thu thập dữ liệu REST + GraphQL Analytics, tự giới hạn dưới trần 50 subrequest (gói Free). |
| `src/analyze.js` | Tính mức dùng, ước tính Observability GB, dự báo chạm ngưỡng, cảnh báo vận hành & chi phí. |
| `src/render.js` | Giao diện HTML/CSS/SVG thuần, thanh tìm kiếm/lọc (CSP nonce), liên kết sâu tới Cloudflare Dashboard. |
| `src/index.js` | Đăng nhập mật khẩu, xác thực Bearer cho API, Cache API 5 phút và router (`/`, `/refresh`, `/api/summary`, `/api/alerts`). |

## Endpoints

| Đường dẫn | Xác thực | Mô tả |
|---|---|---|
| `GET /` | Cookie phiên | Giao diện dashboard HTML. |
| `POST /refresh` | Cookie phiên | Làm mới bộ đệm (chống spam: tối thiểu 60 giây/lần). |
| `GET /api/summary` | Cookie hoặc `Bearer` | Toàn bộ JSON tóm tắt (`?download=1` để tải file). |
| `GET /api/alerts` | Cookie hoặc `Bearer` | JSON rút gọn trạng thái tổng (`ok`/`warn`/`danger`/`over`), hạn mức nóng & cảnh báo vận hành. |

Ví dụ kiểm tra tự động bằng `curl`:
```bash
curl -H "Authorization: Bearer <DASH_PASSWORD>" https://cf.example.com/api/alerts
```

## Ghi chú

- Hạn mức theo ngày đặt lại lúc `00:00 UTC` (`07:00` giờ Việt Nam).
- Gói Free: vượt hạn mức Workers/KV/D1/DO/Queues/AI sẽ báo lỗi tới hôm sau, **không** phát sinh phí. Riêng **R2** vẫn tính tiền phần vượt vào phương thức thanh toán đã lưu.
- GraphQL Analytics giới hạn 300 truy vấn mỗi 5 phút; dashboard lưu bộ đệm mặc định 5 phút (`CACHE_SECONDS`).
- Xem thêm các biện pháp bảo mật tại [SECURITY.md](SECURITY.md).

## Giấy phép

[MIT](LICENSE)
