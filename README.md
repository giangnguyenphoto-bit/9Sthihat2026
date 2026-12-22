# 9 Sạch YEP 2026 — Website bình chọn trực tiếp

**Trạng thái:** Đã hoàn thiện mã nguồn frontend, SQL cho Supabase và chế độ demo cục bộ. Chưa kết nối tài khoản Supabase/Vercel thật, chưa chạy kiểm thử đồng thời 100–300 máy, chưa phải URL bình chọn công khai.

## 1. Các giao diện

| Đường dẫn | Công dụng |
| --- | --- |
| `/` | Khán giả dùng điện thoại; chọn 1 trong 5 tiết mục, bấm xác nhận một phiếu duy nhất / phiên đăng nhập ẩn danh / vòng. |
| `/screen` | Trình chiếu LED/máy chiếu; hiện QR, đồng hồ, kết quả dưới dạng 5 cột và hiệu ứng chúc mừng. |
| `/admin` | Đăng nhập tài khoản Admin; sửa tên 5 thí sinh, tên chương trình, upload hình nền; bắt đầu/tạm dừng/tiếp tục/đóng sớm/tạo vòng mới/vòng phụ và xuất CSV mở bằng Excel. |

### Luồng sân khấu

1. Admin sửa thông tin 5 thí sinh, upload hình nền và lưu.
2. MC thông báo mở bình chọn, Admin bấm **BẮT ĐẦU 3 PHÚT**.
3. Mỗi khán giả quét QR (hoặc vào link), chạm thí sinh, xác nhận. Phiếu được ghi vào máy chủ và có ràng buộc UNIQUE `(round_id, voter_id)`.
4. Sau đúng **180 giây trên đồng hồ DB**, máy chủ từ chối mọi phiếu muộn. Màn hình điện thoại và LED tự đếm ngược **3 – 2 – 1**.
5. Kết quả **chỉ được API trả về sau khi đếm ngược xong**; 5 cột tăng lên theo số phiếu, người đứng đầu được tô vàng và có hiệu ứng chúc mừng.
6. Nếu đồng điểm cao nhất, Admin có thể tạo **vòng phụ** chỉ bao gồm các thí sinh hòa điểm; bấm mở thêm 180 giây.

**Lưu ý:** Trong thời gian bình chọn, kết quả không hiển thị cho khán giả và không thể đọc trực tiếp bảng `votes` bằng public key. Admin có thể xem thống kê để giám sát.

## 2. Thử giao diện không cần tài khoản

- Chưa điền `config.js` => website tự vào **CHẾ ĐỘ DEMO**.
- Có thể chạy máy chủ HTTP tĩnh bất kỳ tại thư mục này. Ví dụ máy tính đã cài Python:

```bash
python -m http.server 8000
```

Mở `http://localhost:8000/` để thử **giao diện khán giả**.

**Chú ý route:** Python SimpleHTTPServer mặc định không định tuyến `/admin` và `/screen` cho SPA; để thử đủ ba trang hãy deploy lên Vercel theo bước 4, hoặc dùng máy chủ có SPA fallback về `index.html` (ví dụ `npx serve -s .`). Dữ liệu demo đồng bộ qua localStorage giữa những tab trong **cùng một trình duyệt**, không thể dùng làm chương trình thực tế.

Admin demo không cần mật khẩu. Admin có nút **Tạo phiếu mẫu** để xem biểu đồ kết quả.

## 3. Tạo Supabase (bắt buộc để chạy real-time trên nhiều thiết bị)

1. Vào https://supabase.com/dashboard , tạo **một project Supabase riêng cho YEP**.
2. Mở `SQL Editor` -> New query -> dán toàn bộ nội dung **`supabase-setup.sql`** -> Run. Tập lệnh tạo bảng, khóa một phiếu, hàm kiểm tra thời hạn, phân quyền, Realtime và bucket hình nền.
3. Vào **Authentication > Providers** -> bật **Anonymous Sign-ins**. Khách không cần nhập email hoặc mật khẩu, đăng nhập ẩn danh diễn ra khi họ thực sự xác nhận phiếu.
4. **RẤT QUAN TRỌNG cho sự kiện 100–300 người:** Vào **Authentication > Rate Limits** và tăng **Anonymous sign-ins per hour per IP address** từ mặc định **30** lên mức phù hợp với số máy chia sẻ cùng IP của Wi‑Fi sự kiện (ví dụ 500–600 cho 300 người nếu gói dịch vụ cho phép); kiểm thử trước để không bị lỗi 429. Nếu không nâng được, không nên mở chính thức khi nhiều người dùng chung một mạng. Hạn mức mặc định và khả năng thay đổi: https://supabase.com/docs/guides/auth/auth-anonymous và https://supabase.com/docs/guides/auth/rate-limits .
5. Trong **Authentication > Users**, tạo tài khoản Admin email/password. Sao chép chính xác `User UID` của tài khoản đó.
6. Mở SQL Editor, chạy **một câu lệnh riêng** sau khi thay UUID thật:

```sql
insert into public.event_admins(user_id)
values ('DAN-UUID-TAI-KHOAN-ADMIN-VAO-DAY')
on conflict (user_id) do nothing;
```

7. Vào **Project Settings > API Keys** hoặc **Connect**. Lấy Project URL và **publishable key** (hoặc legacy anon key nếu project cũ). **KHÔNG** sao chép service_role key hoặc secret key vào website.
8. Điền `config.js`:

```js
window.NS_CONFIG = {
  supabaseUrl: 'https://YOUR_PROJECT_REF.supabase.co',
  supabasePublishableKey: 'sb_publishable_YOUR_PUBLIC_KEY'
};
```

Sau khi cấu hình, thanh vàng DEMO sẽ biến mất; `/admin` bắt buộc đăng nhập tài khoản được phân quyền.

### Bảo mật và giới hạn cần biết

- Chặn một tài khoản bình chọn hai lần ở **cơ sở dữ liệu**, không chỉ ở giao diện.
- Tài khoản khách ẩn danh có định danh lưu trong trình duyệt; **không đảm bảo một người thật chỉ có một phiếu**. Khách xóa cookie, đổi trình duyệt/thiết bị hoặc dùng chế độ riêng tư có thể tạo phiên mới. Nếu cần chống gian lận mạnh, phải thay bằng mã bình chọn duy nhất theo người tham dự, cấp tại cửa vào.
- Chỉ Admin được sửa tiêu đề, tên thí sinh, ảnh nền, điều khiển vòng và xem điểm trước khi công bố. Tên bị khóa sau khi bắt đầu vòng.
- Không tạo user mới hàng loạt trước giờ mở vì giới hạn Auth và rủi ro bot; cân nhắc bật anti-bot/CAPTCHA khi vận hành diện rộng.
- Kết quả chính thức phụ thuộc đồng hồ database, không phụ thuộc việc khán giả chỉnh giờ điện thoại.
- Khách cần có Internet để bình chọn. Cần thử đường truyền Wi‑Fi và 4G/5G tại địa điểm tổ chức.

## 4. Đưa lên Vercel

1. Giải nén ZIP và cập nhật `config.js` theo bước 3.
2. Tạo repository **riêng tư** trên GitHub, upload những file website ở **thư mục gốc** (`index.html`, `app.js`, `styles.css`, `config.js`, `vercel.json`, ...). Không đưa mật khẩu, service_role key hay SQL có thông tin bí mật lên GitHub.
3. Mở https://vercel.com/new , Import repository vừa tạo. Framework Preset chọn **Other**, Build Command để trống, Output Directory để trống hoặc dùng mặc định cho static site.
4. Deploy -> nhận URL dạng `https://ten-du-an.vercel.app`.
5. Mở lần lượt `https://ten-du-an.vercel.app/`, `/admin` và `/screen`. Kiểm tra `config.js` đã nhận URL/Publishable Key.
6. QR trên `/screen` và `/admin` sẽ dùng **URL Vercel thật**. Có thể gắn tên miền riêng nếu muốn.

`vercel.json` đã có rewrite cho `/admin` và `/screen`.

## 5. Checklist duyệt và chạy thử

- [ ] Admin đăng nhập bằng tài khoản đúng quyền, tài khoản thường không thể đăng nhập trang quản trị.
- [ ] Admin sửa đủ 5 tên, tên trên điện thoại và LED cập nhật.
- [ ] Admin upload hình nền JPG/PNG/WebP <=5 MB; máy khách khác nhìn thấy hình nền.
- [ ] Hai máy khác nhau bỏ phiếu, số phiếu Admin tăng; cùng một thiết bị/phiên không thể bỏ phiếu lần thứ hai.
- [ ] Vừa mở vòng, máy A vào muộn vẫn thấy thời gian đúng với máy B.
- [ ] Tạm dừng giữ thời gian, tiếp tục không mất số giây còn lại.
- [ ] Đúng 180 giây dừng nhận phiếu dù khách chỉnh giờ máy hoặc giữ tab cũ.
- [ ] Khi chưa đến mốc công bố, request `get_public_state` không có trường `results` chứa số phiếu (giá trị `null`).
- [ ] LED đếm 3–2–1, sau đó hiện 5 cột, tổng phiếu, người thắng.
- [ ] Kiểm thử hòa điểm cao nhất => Admin có nút tạo vòng phụ.
- [ ] Xuất được file CSV UTF-8 mở trong Excel, tiếng Việt hiển thị đúng.
- [ ] **Thử với 100–300 điện thoại** trên mạng đúng sự kiện; ưu tiên diễn tập đồng thời 1 lần, kiểm tra rate limit và log lỗi 429.
- [ ] Chuẩn bị đường truyền dự phòng cho Admin, màn hình LED và người dự.

## 6. Thành phần kỹ thuật

- Frontend: HTML5, CSS responsive, JavaScript không cần npm/build.
- Production realtime: Supabase Postgres + Realtime Postgres Changes, RPC security definer có kiểm tra admin, Auth anonymous, Storage.
- Web hosting: Vercel static site. Đồng hồ hệ thống dùng server timestamps.
- QR hiện dùng ảnh từ `api.qrserver.com` theo đường dẫn website công khai (yêu cầu truy cập Internet). Nếu dịch vụ QR bị chặn, khách vẫn có thể nhập link bình chọn.
- Báo cáo: CSV UTF-8 tương thích Excel; không phải file `.xlsx` nguyên gốc.
- Chế độ demo chỉ mô phỏng localStorage, **không có bảo mật hay đồng bộ nhiều thiết bị**.

## 7. Tài liệu tham khảo chính thức

- Anonymous users: https://supabase.com/docs/guides/auth/auth-anonymous
- Auth Rate Limits: https://supabase.com/docs/guides/auth/rate-limits
- Realtime Postgres Changes: https://supabase.com/docs/guides/realtime/postgres-changes
- Secure DB functions: https://supabase.com/docs/guides/database/functions

**Bản bàn giao:** Mã nguồn kèm SQL + hướng dẫn cấu hình. Chỉ được coi là sẵn sàng cho sự kiện chính thức sau khi kết nối hạ tầng, tạo Admin, kiểm thử multi-device và kiểm thử tải.
