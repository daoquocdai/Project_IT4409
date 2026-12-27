# Đăng ký, đăng nhập và xác thực bằng Gmail

API yêu cầu xác minh Gmail trước khi tạo tài khoản mới. Tài khoản sẵn có vẫn đăng nhập bình thường. Nếu chưa cấu hình Gmail, đăng ký trả về 503 và không tạo tài khoản; các tài khoản demo do lệnh seed tạo riêng không đi qua API đăng ký.

## Cấu hình

Trong Google Cloud, bật Gmail API và cấu hình OAuth consent screen. Cấp quyền `https://www.googleapis.com/auth/gmail.send` cho đúng tài khoản gửi, lấy client ID, client secret và refresh token với quyền này. Trong chế độ thử nghiệm của Google, cần tuân theo giới hạn và danh sách người dùng thử của consent screen. Refresh token phải thuộc tài khoản gửi; dùng tài khoản đã được cấp quyền và cấu hình địa chỉ gửi hợp lệ cho Gmail.

Trên Render, thêm **vào API service** các biến `MINI_HERMES_GMAIL_CLIENT_ID`, `MINI_HERMES_GMAIL_CLIENT_SECRET`, `MINI_HERMES_GMAIL_REFRESH_TOKEN`, `MINI_HERMES_EMAIL_FROM` và `MINI_HERMES_OTP_SECRET`. Biến cũ `MINI_HERMES_GMAIL_SENDER` vẫn được hỗ trợ; nếu đặt cả hai, `MINI_HERMES_EMAIL_FROM` được ưu tiên. Secret OTP phải có ít nhất 32 ký tự ngẫu nhiên, khác JWT secret và giống nhau trên các instance API. Không đưa thông tin thật vào Git hoặc ảnh chụp màn hình. Thu hồi token từng bị lộ và tạo token mới. Redeploy API sau khi cấu hình; migration sẽ thêm email đã xác minh vào PostgreSQL.

Nếu màn hình consent còn ở trạng thái **Testing**, Google cho refresh token hết hạn sau 7 ngày; khi đó log API có `invalid_grant` và mọi email ngừng gửi. Chuyển ứng dụng OAuth sang **In production** rồi lấy refresh token mới để dùng lâu dài.

Khi chưa có thông tin Google, có thể thử toàn bộ luồng với hộp thư giả lập chạy trên máy:

```powershell
docker compose -f docker-compose.yml -f docker-compose.test.yml up -d --build
```

Mở `http://localhost:8025` để xem mã. Cấu hình này đặt `MINI_HERMES_GMAIL_TEST_URL`, không gửi email thật và không được dùng trên máy chủ công khai.

Để gửi email thật với Docker Compose, sao chép `.env.example` thành `.env` trong thư mục dự án, điền các biến trên và chạy `docker compose up -d --build`. `.env` được Git bỏ qua. Cần Gmail API/OAuth hoạt động mới gửi được email thật; ứng dụng không in mã OTP ra log.

## Luồng và giới hạn

1. Trình duyệt tạo thông tin xác thực dẫn xuất và dữ liệu E2EE, gửi cùng địa chỉ Gmail đến `POST /auth/register`.
2. API kiểm tra đầu vào. Tên đã có người dùng trả về 409 ngay; tên có dạng địa chỉ Gmail bị từ chối để không lẫn với đăng nhập bằng Gmail. Sau đó API băm thông tin xác thực, lưu thông tin đăng ký tạm trong Redis trong tối đa 5 phút, lưu mã OTP dưới dạng HMAC và gửi mã qua Gmail API. Mật khẩu gốc không được gửi đến API.
3. Sau khi nhập mã, trình duyệt dùng `POST /auth/registration-profiles` và `POST /auth/registration-password-check` để hỗ trợ cảnh báo mật khẩu trùng với tài khoản dùng chung Gmail. Các API chỉ trả thông tin sau khi xác minh OTP; chỉ credential dẫn xuất, không phải mật khẩu gốc, được gửi lên. Cảnh báo này không phải ràng buộc bảo mật bắt buộc. Xem [đăng ký Gmail dùng chung](shared-email-registration.md).
4. `POST /auth/verify-email` nhận `verification_id` và `code`. Mã sai được phép thử tối đa 5 lần; mã đúng bị tiêu thụ một lần trước khi tạo tài khoản. Nếu tạo tài khoản thất bại, cần bắt đầu đăng ký lại.
5. `POST /auth/resend-otp` nhận `verification_id`; mỗi yêu cầu gửi lại cách nhau ít nhất 60 giây, không gia hạn thời hạn 5 phút ban đầu. Giới hạn gửi theo địa chỉ là 5 lần mỗi giờ. Yêu cầu bị từ chối vì chưa đủ 60 giây không bị tính vào giới hạn và không làm mất hiệu lực mã đã gửi. Mở lại hoặc tải lại trang sẽ mất phiên đăng ký tạm trên trình duyệt; cần đăng ký lại.

## Đăng nhập bằng Gmail

Ô đầu tiên của trang đăng nhập nhận tên tài khoản hoặc địa chỉ Gmail. Mật khẩu vẫn luôn cần thiết vì nó mở khóa dữ liệu mã hóa đầu cuối.

1. Trình duyệt dẫn xuất credential từ mật khẩu **và tên tài khoản**, nên trước hết phải biết Gmail thuộc tài khoản nào. `POST /auth/email-login` nhận `{"email":"...@gmail.com"}`, trả `verification_id` giống nhau cho cả Gmail đã và chưa đăng ký, và chỉ gửi mã khi có tài khoản.
2. `POST /auth/verify-email-login` nhận `verification_id` và `code`, trả tên tài khoản cùng KDF. Mã dùng một lần, tối đa 5 lần thử, hết hạn sau 5 phút. Bước này không cấp phiên đăng nhập.
3. Nếu Gmail có nhiều tài khoản, người dùng chọn một. Trình duyệt dẫn xuất credential và gọi `POST /auth/login` như bình thường. Nếu sai mật khẩu, tên tài khoản được điền sẵn để thử lại mà không cần mã mới.

Mỗi Gmail nhận tối đa 10 mã đăng nhập mỗi giờ; gửi lại cách nhau 60 giây. Tên tài khoản của một Gmail không bao giờ được trả về trước khi mã được xác thực.

`POST /auth/login` cho tối đa 10 lần sai trong 15 phút với mỗi cặp tài khoản và địa chỉ IP, và 100 lần với mỗi tài khoản. Đăng nhập đúng sẽ xóa bộ đếm của cặp đó.

## Lưu ý vận hành

Các giới hạn theo email không thay thế giới hạn theo IP ở lớp reverse proxy/WAF. Trước khi mở công khai, cấu hình giới hạn lưu lượng bổ sung, giám sát hạn mức Gmail, chính sách OAuth và sao lưu cơ sở dữ liệu. Dữ liệu đăng ký tạm và HMAC phụ thuộc khả năng bảo vệ Redis; chỉ cấp quyền truy cập Redis cho các dịch vụ tin cậy.
