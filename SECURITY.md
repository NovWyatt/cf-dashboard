# Chính sách Bảo mật & Quyền riêng tư (`cf-dashboard`)

## 1. Bảo vệ cấu hình và bí mật

- File `wrangler.jsonc` chứa `account_id` và tên miền riêng đã được thêm vào `.gitignore`; chỉ file mẫu `wrangler.example.jsonc` được đưa lên Git.
- `CF_API_TOKEN` và `DASH_PASSWORD` lưu dưới dạng **Cloudflare Worker Secrets** (không bao giờ ghi vào mã nguồn hay `wrangler.jsonc`).
- Nguyên tắc quyền tối thiểu: `CF_API_TOKEN` chỉ cần các quyền **Read**, không cấp bất kỳ quyền ghi/xoá nào.

## 2. Cơ chế xác thực & Headers bảo mật

- Mật khẩu đăng nhập và `Authorization: Bearer` được so sánh ở thời gian cố định (`crypto.subtle.timingSafeEqual` trên băm SHA-256).
- Cookie phiên `cfd_session` được ký bằng **HMAC-SHA256**, đặt cờ `HttpOnly; Secure; SameSite=Lax`, thời hạn 30 ngày.
- Làm chậm 1 giây khi nhập sai mật khẩu để hạn chế dò mật khẩu.
- Áp dụng **Content-Security-Policy** nghiêm ngặt (`default-src 'none'`, `frame-ancestors 'none'`, `base-uri 'none'`, script nội tuyến bảo vệ bằng cryptographic nonce riêng cho từng request), kèm `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Cache-Control: private, no-store` và `robots.txt` chặn lập chỉ mục.
