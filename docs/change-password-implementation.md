# Đổi mật khẩu — triển khai và kiểm thử

## Trạng thái

Đã nối chức năng vào mã nguồn và kiểm thử trên stack Docker tạm; chưa push hoặc deploy Render. Kiểm thử mô phỏng và stack tạm không thay thế xác nhận gửi Gmail thật, giao diện điện thoại hoặc kiểm thử production. Giữ các thay đổi quên mật khẩu hiện có trong cùng workspace; hai chức năng có yêu cầu thu hồi phiên khác nhau.

## Luồng

1. Người dùng đã đăng nhập chọn menu tài khoản → **Bảo mật · Đổi mật khẩu**. Trình duyệt kiểm tra mật khẩu mới ít nhất 8 ký tự, tối đa 1024 byte, không chứa NUL, khác mật khẩu cũ và trùng xác nhận.
2. Client chỉ cho đổi khi E2EE đang mở thành công. Client lấy KDF profile hiện có, dẫn xuất credential từ mật khẩu cũ và mới bằng WASM, tạo bản bọc AES-GCM của **cùng khóa vault cũ**, kiểm tra giải bọc trước khi gửi.
3. `PUT /account/password` yêu cầu JWT. Backend lấy user ID từ JWT, kiểm tra giới hạn tần suất và bcrypt credential cũ. Một UPDATE có điều kiện theo hash cũ lưu hash mới, bản bọc khóa và tăng `auth_version`; hai yêu cầu cạnh tranh không thể cùng thành công.
4. API trả thành công; trình duyệt xóa phiên hiện tại và chuyển về `/login?password_changed=1`. Các API bảo vệ từ chối JWT có phiên bản cũ. Gateway kiểm tra phiên bản khi mở WebSocket và định kỳ 5 giây; ticket cũ không qua kiểm tra. Yêu cầu HTTP đã qua guard trước transaction có thể còn đang chạy; WebSocket cũ có thể tồn tại tối đa khoảng chu kỳ kiểm tra và độ trễ phụ thuộc database.
5. Sau commit, hệ thống thử gửi Gmail thông báo thời gian UTC. Lỗi gửi không rollback mật khẩu; email chạy nền theo cơ chế best-effort, chưa có outbox/retry và có thể mất nếu tiến trình dừng.
6. Khi đăng nhập lại, API trả bản bọc sau khi xác thực; client mở bản bọc bằng khóa dẫn xuất mới và dùng khóa vault gốc để mở vault/epoch backup cũ.

## API

Endpoint được bảo vệ: `PUT /account/password`, `Authorization: Bearer <JWT>`. Cấu trúc gửi từ client:

```json
{
  "current_credential": "<credential-dan-xuat-tu-mat-khau-cu>",
  "new_credential": "<credential-dan-xuat-tu-mat-khau-moi>",
  "wrapped_vault_key": { "version": 1, "nonce": "<base64>", "ciphertext": "<base64>" }
}
```

Không gửi `current_password`, `new_password`, `confirm_password`, user ID tùy ý hoặc khóa riêng dạng plaintext lên backend. Đây là khác biệt có chủ ý so với API plaintext trong yêu cầu, để giữ kiến trúc E2EE hiện có. Xác nhận mật khẩu và chính sách độ dài được thực hiện tại trình duyệt; **backend không thể kiểm chứng độ dài hoặc đối chiếu xác nhận mật khẩu gốc từ credential dẫn xuất**. Client tùy biến có thể bỏ qua các kiểm tra này; không tuyên bố đây là chính sách được cưỡng chế phía server.

Thành công: HTTP 200 `{"ok":true}`. Sai credential hoặc bản bọc không hợp lệ: 400; JWT không hợp lệ hoặc phiên hết hiệu lực: 401; cạnh tranh: 409; vượt giới hạn: 429; lỗi dịch vụ: 503. Nếu kết nối rớt sau khi server commit, client cảnh báo thử đăng nhập bằng mật khẩu mới trước khi yêu cầu lại.

## E2EE, hash và schema

Argon2id + HKDF hiện có dẫn xuất credential và khóa từ mật khẩu; backend lưu bcrypt của credential. KDF profile với salt ngẫu nhiên riêng của tài khoản được giữ nguyên khi đổi mật khẩu để giữ tương thích AAD của account vault hiện có; nonce AES-GCM 12 byte được tạo ngẫu nhiên cho mỗi bản bọc và AAD gắn với user ID. Bản gốc `account_vault`, public bundle và `e2ee_epoch_backups` không bị ghi đè. Không tạo danh tính E2EE mới. Bản bọc chưa thể được server xác nhận là chứa đúng khóa plaintext; client tự mở thử và so sánh trước khi gửi.

Migration `20261226110000_password_change_state.sql` bổ sung `users.auth_version` mặc định 0 và `users.wrapped_vault_key` nullable. Migration từ chối rollback nếu đã có phiên bản khác 0 hoặc có bản bọc, nhằm tránh xóa dữ liệu khóa đang được sử dụng. JWT/ticket cũ không có phiên bản được hiểu là 0 để các tài khoản chưa đổi mật khẩu không bị đăng xuất khi triển khai. Khi xóa tài khoản hoàn toàn, bản bọc cũng được xóa. Không có refresh token trong kiến trúc hiện tại.

Nếu trước đó dùng quên mật khẩu qua Gmail và không mở được vault cũ, giao diện không cho đổi mật khẩu theo luồng này vì không thể bảo toàn E2EE. Quên mật khẩu hiện tại giữ phiên cũ theo yêu cầu riêng và không tự khôi phục vault.

## Rate limit và Gmail

Redis giới hạn 10 lần/giờ theo tài khoản, 60 lần/giờ theo IP quan sát được; lỗi Redis làm yêu cầu thất bại đóng. Dự án hiện không tin proxy theo mặc định nên IP trên Render có thể là địa chỉ proxy dùng chung; cần cấu hình reverse proxy đáng tin và rate limit ở edge phù hợp trước khi mở rộng người dùng. Không in mật khẩu, OTP, credential hay token vào log. Gmail sử dụng cấu hình OAuth sẵn có; không tạo cloud project mới. Tài khoản không có Gmail đã xác minh không có địa chỉ để gửi thông báo.

## File chính

- `db/migrations/20261226110000_password_change_state.sql`, `db/queries/users.sql`, `internal/database/sqlc/users.sql.go`.
- `internal/module/user/{handler,service,repository,model,dto}` và các kiểm thử cùng thư mục.
- `internal/token`, `internal/middleware`, `internal/wsticket`, `internal/gateway/handler.go`, `internal/social/http.go`, `cmd/main.go`, `cmd/ws-gateway/main.go`.
- `internal/registration/service.go`, `internal/registration/templates.go` cho email thông báo.
- `web/change-password.js`, `web/vault-key-wrap.js`, `web/app.html`, `web/app.js`, `web/auth.js`, `web/style.css`, cùng các kiểm thử JavaScript.

## Kiểm thử đã thực hiện

- `go test ./...` qua Docker: đạt. Với PostgreSQL tạm, kiểm thử transaction, hai yêu cầu cạnh tranh, sai credential, JWT không hợp lệ/cũ, đăng nhập credential cũ/mới, lưu bản bọc và trường hợp email giả lập thất bại: đạt. Goose `up` trên database tạm thành công; `down` bị chặn sau khi phiên bản tài khoản thay đổi.
- Gateway WebSocket thật với callback kiểm tra version: socket cũ đóng, JWT và ticket cũ không nối lại, phiên mới nối được; kiểm thử ticket đơn dụng và JWT version: đạt.
- Stack tạm PostgreSQL + Redis + API + gateway, tài khoản demo riêng: đổi mật khẩu qua HTTP, JWT cũ bị từ chối, socket cũ đóng, ticket cũ không dùng được, mật khẩu cũ bị từ chối, mật khẩu mới đăng nhập, giải bọc được khóa gốc và mở lại account vault: đạt. Kiểm thử mô phỏng E2EE riêng đọc lại tin nhắn cũ với vault gốc: đạt.
- JavaScript regression: 53 bài đạt, 2 bài bỏ qua trong lượt chạy không có stack; kiểm thử HTTP/WebSocket/E2EE riêng đã chạy với stack tạm và đạt 1 bài.
- Thông báo Gmail thành công/thất bại đã kiểm thử bằng notifier giả lập. Chưa gửi email thật; chưa kiểm thử trên điện thoại, chưa kiểm thử gọi thoại/video thực tế hoặc chat end-to-end trên hai thiết bị sau đổi mật khẩu.

## Triển khai Render sau khi được phê duyệt

Sao lưu database và thử khôi phục; xác nhận tài khoản đã bật Gmail OAuth hiện có. Chạy migration trên PostgreSQL bằng Goose có kiểm soát. Triển khai gateway đã hỗ trợ phiên bản trước, rồi API/frontend mới sau khi gateway healthy; JWT cũ có version 0 sẽ tiếp tục được chấp nhận cho tài khoản version 0. Không để endpoint đổi mật khẩu hoạt động trong khi vẫn còn gateway cũ. Kiểm thử hai thiết bị bằng tài khoản thử không chứa dữ liệu quan trọng, bao gồm đăng nhập lại, vault, WebSocket và email. Không rollback về API/gateway không kiểm tra version sau khi đã đổi mật khẩu nếu chưa có kế hoạch bảo vệ phiên và dữ liệu tương thích. Chưa có thay đổi nào được push hoặc deploy production.
