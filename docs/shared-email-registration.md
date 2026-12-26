# Đăng ký nhiều tài khoản với cùng Gmail

Tên tài khoản vẫn duy nhất. Sau migration `20261227110000_allow_shared_email.sql`, nhiều tài khoản có thể xác minh cùng một Gmail. Migration rollback sẽ từ chối nếu dữ liệu hiện có Gmail trùng.

Sau khi nhận OTP, người đăng ký nhập lại mật khẩu trên trình duyệt. OTP được kiểm tra trước khi trả thông tin KDF của các tài khoản có cùng Gmail. Trình duyệt dẫn xuất credential tương ứng và gửi credential đó tới API để so sánh với hash; không gửi hoặc lưu mật khẩu gốc trên server. Nếu phát hiện trùng, giao diện yêu cầu bắt đầu lại với mật khẩu khác. OTP dùng để xem thông tin chưa bị tiêu thụ và vẫn phải được xác thực ở bước tạo tài khoản.

Đây là **cảnh báo hỗ trợ**, không phải ràng buộc bắt buộc ở server: client có thể bỏ qua hoặc cung cấp kết quả không đầy đủ, và đăng ký đồng thời có thể xảy ra giữa các lần kiểm tra. API giới hạn số lần thử, hỗ trợ tối đa 50 tài khoản hiện có cho mỗi Gmail và chỉ trả thông tin tài khoản sau khi kiểm tra OTP. Các credential dẫn xuất là thông tin nhạy cảm và không được ghi log.

Khi quên mật khẩu, người dùng nhập cả tên tài khoản và Gmail. API cũ chỉ gửi Gmail tiếp tục hoạt động khi địa chỉ đó có đúng một tài khoản đủ điều kiện; nếu có nhiều tài khoản thì không chọn ngẫu nhiên một tài khoản.

Nếu vault E2EE không mở được sau khi đặt lại mật khẩu qua Gmail, giao diện đổi mật khẩu có thể thử khôi phục bằng mật khẩu từng dùng để mở khóa trước đó. Trình duyệt phải xác minh giải mã vault thành công trước khi gửi yêu cầu thay đổi; nếu không có mật khẩu hoặc khóa phù hợp thì không tự tạo lại hay ghi đè vault cũ.
