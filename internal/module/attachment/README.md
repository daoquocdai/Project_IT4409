# Tệp đính kèm trong chat cá nhân

Client mã hóa nội dung bằng AES-256-GCM trước khi gửi trường multipart file tới POST /threads/:id/attachments. Giới hạn bản rõ là 20 MiB, phần dữ liệu đã mã hóa có thêm 16 byte xác thực.

Client nhận attachmentId, đặt tên tệp, MIME, kích thước gốc, khóa, IV và ID bên trong tin nhắn E2EE. Gửi kèm danh sách ID cho dịch vụ tin nhắn để liên kết tệp pending. Khi tải lại qua GET /attachments/:id/content, kiểm tra kích thước và giải mã ở trình duyệt. Không gửi khóa trong request tải tệp.

Member 5 giữ các hàm encryptAttachment, parseAttachmentMessage, sendE2EEFromForm, downloadAndDecryptAttachment và attachmentCard trong web/app.js. Bản nền đã có các hàm này.
