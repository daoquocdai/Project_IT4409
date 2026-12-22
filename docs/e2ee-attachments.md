# Tệp mã hóa và tin nhắn thoại

Phần ghi âm dưới đây áp dụng sau khi Thành viên 5 tích hợp web/voice-recorder.js vào giao diện chat và đăng ký đường dẫn phục vụ tệp này.

1. Khi phiên E2EE sẵn sàng, người dùng chọn tệp hoặc nhấn nút micro. Trình duyệt cần hỗ trợ MediaRecorder và cấp quyền micro trên HTTPS hoặc localhost. Bản ghi dừng khi nhấn lần nữa hoặc sau 2 phút.
2. Bản nháp nằm trong trình duyệt. Người dùng nghe thử rồi bấm Gửi hoặc bỏ bản ghi. Khi đổi hội thoại, giao diện hủy yêu cầu micro đang chờ, đóng luồng ghi và thu hồi URL nghe thử.
3. Khi gửi, trình duyệt mã hóa tệp tối đa 20 MiB bằng AES-256-GCM. API nhận dữ liệu đã mã hóa và trả về attachmentId. Client đặt ID, tên, kích thước, MIME, khóa, IV và dấu hiệu voice của bản ghi trong nội dung tin nhắn E2EE. API nhận riêng danh sách ID để liên kết tệp với tin.
4. Khi người nhận nhấn nghe, client tải tệp theo quyền của người dùng, giải mã và kiểm tra kích thước trước khi phát. Trình duyệt cần hỗ trợ định dạng âm thanh do thiết bị gửi tạo ra.

## Kiểm thử

Mở hai tài khoản ở hai trình duyệt. Gửi một bản ghi trong chat cá nhân, nghe ở phía nhận và tải lại trang để kiểm tra lịch sử. Thử hủy bản nháp, từ chối quyền, đổi hội thoại khi đang ghi và kiểm tra không có bản ghi gửi nhầm. Kiểm tra chat nhóm ẩn nút micro. Chạy `node web/voice-recorder.test.cjs` để kiểm tra vòng đời micro giả lập.

Kiểm tra luồng tệp bằng `node web/attachment.test.cjs`.
