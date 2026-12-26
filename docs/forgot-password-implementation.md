# Đặt lại mật khẩu qua Gmail OTP

## Trạng thái và giới hạn

Luồng được triển khai để xác thực Gmail, không cần thiết bị đang đăng nhập và không thu hồi các phiên hiện tại, theo yêu cầu người dùng. Chưa xác minh gửi email Gmail thật hoặc kiểm thử toàn bộ trình duyệt với dữ liệu E2EE thật.

Mật khẩu mới chỉ đổi thông tin xác thực đăng nhập. Khóa vault và epoch backup cũ được giữ nguyên, nhưng mật khẩu mới tạo ra khóa vault khác: thiết bị đăng nhập mới có thể không mở được vault, đọc hoặc gửi được tin E2EE. Nếu còn mật khẩu từng dùng để mở vault, giao diện đổi mật khẩu có thể thử khôi phục và xác minh vault trước khi bọc lại khóa. Nếu không có mật khẩu hoặc khóa phù hợp, dữ liệu E2EE cũ có thể không khôi phục được; hệ thống không tự ghi đè vault cũ.

## Luồng

1. `POST /auth/forgot-password` nhận `{"username":"...","email":"...@gmail.com"}` và trả `{"verification_id":"...","expires_in":300}` cho cả thông tin đúng và không đúng. Mã 6 chữ số được gửi nếu tên tài khoản khớp Gmail đã xác minh. Request cũ chỉ có email tiếp tục hoạt động khi Gmail thuộc đúng một tài khoản đủ điều kiện.
2. `POST /auth/verify-reset-otp` nhận `{"verification_id":"...","code":"123456"}`. Nếu mã đúng, trả `reset_token`, `expires_in`, `username`, `kdf`; token ngẫu nhiên 32 byte sống 10 phút và không lưu vào localStorage.
3. `POST /auth/resend-reset-otp` nhận `{"verification_id":"..."}`, thay mã nhưng không gia hạn thời hạn 5 phút. Khoảng cách gửi tối thiểu 60 giây.
4. Trình duyệt dùng WASM dẫn xuất credential từ mật khẩu mới và KDF hiện có, sau đó `POST /auth/reset-password` với `{"reset_token":"...","auth_credential":"..."}`. PostgreSQL cập nhật bcrypt hash credential; không gửi mật khẩu gốc lên server.

## Lưu trữ và bảo mật

Redis dùng namespace tách biệt `reset:otp:`, `reset:token:`, `reset:cooldown:` và `reset:rate:`. Khóa Redis dựa trên HMAC; OTP chỉ lưu HMAC, reset token chỉ xuất hiện dưới dạng HMAC trong tên khóa. Tối đa 5 lần kiểm tra mã; Lua tiêu thụ OTP và tạo token trong một thao tác, `GETDEL` tiêu thụ token một lần. Token gắn với bcrypt hash tại thời điểm yêu cầu; cập nhật PostgreSQL chỉ thành công nếu hash chưa đổi, tránh hai yêu cầu đặt lại ghi đè nhau. Token được tiêu thụ trước khi cập nhật PostgreSQL; nếu lỗi cơ sở dữ liệu sau đó, người dùng cần bắt đầu lại. Có giới hạn theo email và địa chỉ mạng; cần kiểm tra cấu hình proxy và bổ sung WAF trước khi mở công khai. SMTP/Gmail lỗi không được tiết lộ bằng phản hồi xác nhận email nhằm hạn chế lộ tài khoản.

Không có migration mới: dùng `users.email`, `email_verified_at`, `auth_credential_hash` và giữ nguyên `kdf`, `account_vault`, các bản sao epoch. Tài khoản cũ chưa có Gmail xác minh không dùng được luồng này. Gmail API sử dụng cấu hình hiện có; xem `docs/email-verification.md`.

## Các file chính

`internal/passwordreset/handler.go`, `internal/passwordreset/handler_test.go`, `internal/registration/service.go`, `internal/registration/templates.go`, `cmd/main.go`, `internal/route/router.go`, `web/forgot-password.html`, `web/forgot-password.js`, `web/auth.js`, `web/app.js`.

## Kiểm thử và deploy

Đã chạy `go test ./...` bằng Docker. Kiểm thử `internal/passwordreset` dùng PostgreSQL tạm, Redis giả lập và mail giả lập để kiểm tra xác minh đúng, đổi hash, từ chối hash cũ, giữ nguyên vault, từ chối token dùng lại và phản hồi tài khoản không tồn tại. Kiểm thử đơn vị cũng kiểm tra OTP sai, hết hạn, giới hạn lần thử và xác minh đồng thời. Bộ JavaScript hiện có đạt 50 bài, bỏ qua 1 bài.

Đã kiểm thử đơn vị gửi lại OTP (cooldown, không gia hạn và không đặt lại số lần thử) và token hết hạn; kiểm thử PostgreSQL tạm cũng xác nhận chỉ một trong hai reset đồng thời thành công. Đã build và khởi động Docker local; kiểm tra trang, script và từ chối request không hợp lệ. Chưa kiểm thử gửi Gmail thật, đăng nhập toàn luồng qua trình duyệt sau reset, cảnh báo E2EE và gọi thoại/video trên hai thiết bị. Các kiểm thử đơn vị không thay thế kiểm thử hai thiết bị. Chưa push hay deploy Render. Trên Render cần đảm bảo Gmail OAuth, Redis và PostgreSQL cấu hình đúng; sau deploy cần kiểm thử trên tài khoản không chứa dữ liệu quan trọng. Phiên cũ không bị thu hồi theo yêu cầu mới.
