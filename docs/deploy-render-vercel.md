# Deploy Mini Hermes: Render + Vercel

Tài liệu này hướng dẫn chuẩn bị; chưa tự tạo service hoặc deploy lên nhà cung cấp.

## Kiến trúc

- Vercel phục vụ file `web/`, route trang và rewrite API sang Render.
- Hai Render Web Service dùng cùng Dockerfile: API và gateway WebSocket.
- Render Postgres và Key Value kết nối riêng tới cả API và gateway. Gateway cũng cần PostgreSQL để kiểm tra trạng thái tài khoản.
- API cần Persistent Disk trả phí tại `/data/attachments`, hoặc một backend object storage được phát triển riêng. Code hiện tại chưa hỗ trợ object storage.
- TURN cần dịch vụ hoặc máy chủ coturn riêng; không có TURN thì cuộc gọi vẫn thử STUN nhưng có thể thất bại trên một số mạng.

## 1. Chuẩn bị

Push mã nguồn lên nhánh được Render và Vercel theo dõi. Tạo Render Postgres, Key Value và hai Web Service cùng region. Lưu PostgreSQL internal URL, Redis internal URL, URL public của API và gateway. Không ghi secret vào Git.

`vercel.json` chuyển tiếp API tới `https://mini-hermes-api.onrender.com`. Nếu đổi máy chủ, cập nhật đồng bộ các URL đích, gồm cả hai tệp WASM. Cấu hình URL Gateway riêng trong API bằng `MINI_HERMES_WS_PUBLIC_URL`.

## 2. Cấu hình Render

Tạo hai Web Service từ repository, runtime Docker. API chạy `mini-hermes-api`; gateway chạy `mini-hermes-gateway` bằng Docker Command. Render cấp `PORT` cho từng service; chương trình sử dụng port đó nếu được đặt, còn Docker Compose local giữ cổng cũ.

Đặt các biến sau cho **cả API và gateway**:

| Biến | Giá trị |
| --- | --- |
| `MINI_HERMES_DATABASE_URL` | PostgreSQL internal URL; gateway cần cùng database |
| `MINI_HERMES_REDIS_URL` | Redis internal URL, hỗ trợ `redis://` hoặc `rediss://` |
| `MINI_HERMES_JWT_SECRET` | Cùng một secret ngẫu nhiên dài cho hai service. **Bắt buộc**: nếu thiếu, service dùng secret mẫu công khai trong Git và ai cũng tự ký được token |
| `MINI_HERMES_WS_PUBLIC_URL` | `wss://<gateway>.onrender.com/ws` |
| `MINI_HERMES_WS_ALLOWED_ORIGINS` | hostname Vercel, ví dụ `mini-hermes.vercel.app`; nhiều origin phân cách bằng dấu phẩy, không thêm `https://` |

Cho API đặt `ATTACHMENT_DIR=/data/attachments` và gắn Persistent Disk vào đường dẫn đó; kiểm tra tài khoản `app` trong container có quyền ghi. API chỉ hỗ trợ một instance với disk này. Không dùng disk như backup duy nhất.

Render không chạy `docker-compose.yml` khi deploy Dockerfile. Chạy migration Goose **trước** API/gateway bằng pre-deploy command hoặc job được kiểm soát:

```sh
goose -dir db/migrations postgres "$MINI_HERMES_DATABASE_URL" up
```

Pre-deploy khả dụng tùy gói dịch vụ. Nếu dùng Docker Command để chạy migration trước API, ví dụ `/bin/sh -ec 'goose -dir db/migrations postgres "$MINI_HERMES_DATABASE_URL" up && exec mini-hermes-api'`, chỉ dùng một API instance và bảo đảm gateway chưa nhận traffic trước khi migration hoàn tất. Kiểm tra log migration và schema trước khi mở cho người dùng.

**Không bật `MINI_HERMES_SEED_DEMO=true` trên môi trường public**: tài khoản mẫu dùng mật khẩu ai cũng biết. Compose local bật seed; các Render service ở đây không chạy Compose và không tự seed. Nếu trước đó đã tạo tài khoản mẫu trên database public, tắt seed không xóa chúng; cần xử lý tài khoản đã tạo theo chính sách riêng.

## 3. TURN cho gọi 1–1 và nhóm

Cấu hình coturn hỗ trợ TURN REST API ở máy chủ riêng, với shared secret và TLS/firewall phù hợp. Đặt biến **ở API**:

```text
MINI_HERMES_TURN_URLS=turn:turn.example.com:3478?transport=udp,turns:turn.example.com:5349?transport=tcp
MINI_HERMES_TURN_SECRET=<shared-secret-coturn>
```

Cấu hình coturn dùng cùng shared secret; đừng công khai secret trong frontend. API phát credential tạm thời 1 giờ sau khi xác thực người tham gia. Mở cổng TURN và dải UDP relay theo cấu hình coturn, kiểm tra IP public/NAT, TLS và giới hạn băng thông. Nếu không cấu hình cả hai biến, hệ thống chỉ trả STUN như local. Không thay đổi TURN secret giữa chừng khi cần giữ cuộc gọi hiện có.

## 4. Vercel

Import cùng repository, project root là thư mục chứa `vercel.json`; dùng framework Other. File cấu hình đặt output `web/`, định tuyến `/login`, `/register`, `/app` và rewrite các API về Render. Hai file `e2ee.wasm` và `wasm_exec.js` được rewrite về API Render, nơi Dockerfile tạo từ cùng phiên bản Go. Không commit file WASM tạo sẵn.

Sau khi triển khai, kiểm tra các route qua domain Vercel, nhất là `/auth/ws-ticket`, `/threads`, `/contacts`, `/avatars/:version`, `/group-avatars/:version`, `/chat/notifications`, `/e2ee.wasm`, `/wasm_exec.js` và upload/download. Rewrite đi qua hạ tầng Vercel có thể có giới hạn payload hoặc timeout; cần kiểm thử tệp gần giới hạn 20 MiB của ứng dụng trên plan thực tế. Nếu không đáp ứng, chuyển API sang domain riêng và cấu hình CORS nghiêm ngặt hoặc dùng hướng upload phù hợp, không tuyên bố upload lớn đã hoạt động khi chưa kiểm tra.

## 5. Xác minh

1. Xác nhận migration thành công và log của cả hai service không có `SECURITY WARNING`. Kiểm tra riêng `GET /health` trên hai dịch vụ HTTP của Render. API và Gateway đều phải trả HTTP 200 với `{"status":"ok"}`. Khi chạy Compose trên máy, dùng `http://localhost:8080/health` và `http://localhost:8081/health`. Đây là kiểm tra tiến trình HTTP. Kiểm tra đăng nhập và gửi tin qua WebSocket ở các bước tiếp theo để xác nhận kết nối PostgreSQL và Redis.
2. Đăng ký hai tài khoản test riêng, đăng nhập và tải lại trang; kiểm tra WASM và các trang `/login`, `/register`, `/app`.
3. Gửi tin hai chiều qua WSS; ngắt mạng rồi kết nối lại; kiểm tra lịch sử và thu hồi.
4. Upload, tải, phát voice; restart/redeploy API và kiểm tra tệp cùng lịch sử vẫn còn. Thử cả upload sát giới hạn.
5. Gọi thoại/video 1–1 và nhóm 2–6 người, chấp nhận/từ chối/kết thúc. Thử hai mạng độc lập (ví dụ Wi-Fi và 4G) và kiểm tra relay TURN.
6. Sao lưu PostgreSQL cùng tệp; thử khôi phục. Render Free có thể ngủ, mất filesystem tạm và PostgreSQL Free có hạn sử dụng; xem chính sách hiện hành trước khi dùng.

Chưa có chính sách tự hết hạn 1 giờ cho attachment đã gửi. Không dùng `docker compose down -v` để mô phỏng hết hạn vì lệnh xóa volume.
