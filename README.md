# Mini Hermes

Mini Hermes là ứng dụng nhắn tin thời gian thực gồm chat cá nhân, chat nhóm, gửi tệp, thu hồi tin nhắn và gọi thoại/video 1–1 hoặc theo nhóm. Backend viết bằng Go; PostgreSQL lưu dữ liệu nghiệp vụ; Redis Streams vận chuyển sự kiện tới WebSocket Gateway; giao diện dùng HTML, CSS và JavaScript thuần. Chat cá nhân và tệp đính kèm trong chat cá nhân sử dụng mã hóa đầu cuối qua Go WebAssembly. Tệp nhóm được lưu trên máy chủ và truy cập theo quyền xem tin nhắn.

## Kiến trúc hệ thống

```mermaid
flowchart LR
    B["Trình duyệt<br/>JavaScript + E2EE WASM + WebRTC"]
    API["HTTP API :8080<br/>Gin / Go"]
    GW["WebSocket Gateway :8081"]
    DB[("PostgreSQL 16<br/>nghiệp vụ + outbox")]
    R[("Redis 7<br/>Streams + ticket + cache")]
    FS[("attachment_data<br/>tệp cá nhân và nhóm")]
    B -->|"JWT + REST"| API
    B <-->|"vé một lần + WebSocket"| GW
    API --> DB
    API --> FS
    API -->|XADD| R
    R -->|XREADGROUP| GW
    GW -->|realtime| B
    B <-->|"WebRTC P2P / Mesh"| B
```

### Các thành phần

| Thành phần | Trách nhiệm |
| --- | --- |
| Web client | Giao diện, cache hội thoại, E2EE, attachment, WebSocket và WebRTC. Mã hóa/giải mã diễn ra tại trình duyệt. |
| HTTP API | Xác thực JWT, kiểm tra quyền, transaction PostgreSQL, upload/download ciphertext, quản lý cuộc gọi và xác thực signaling. |
| WebSocket Gateway | Xác thực bằng vé dùng một lần, đọc Redis Stream và định tuyến sự kiện tới các kết nối của đúng người nhận. Không xử lý media. |
| PostgreSQL | Nguồn dữ liệu chuẩn cho tài khoản, hội thoại, tin nhắn, khóa E2EE, attachment, thu hồi và cuộc gọi. |
| Redis | Event bus API → Gateway, cache membership và vé WebSocket ngắn hạn; không phải nơi lưu lịch sử chuẩn. |
| Attachment volume | Lưu tệp cá nhân đã mã hóa và tệp nhóm. PostgreSQL lưu thông tin tệp và quyền truy cập. |
| Migration container | Chạy Goose trước API/Gateway để cập nhật schema. |

### Luồng tin nhắn và realtime

```mermaid
sequenceDiagram
    participant C as Browser
    participant A as HTTP API
    participant P as PostgreSQL
    participant R as Redis Stream
    participant G as Gateway
    C->>A: POST tin nhắn + UUID
    A->>P: Kiểm tra quyền, khóa thread, cấp seq, lưu tin
    P-->>A: Commit
    A->>R: message.created + recipient_ids
    R->>G: XREADGROUP
    G-->>C: WebSocket realtime
    G->>R: XACK rồi XDEL
```

- Giao dịch gửi tin ghi cả tin và mã tin cần phát vào `message_delivery_queue`. Khi Redis xác nhận, API xóa mục chờ. Nếu lần đầu thất bại, worker lấy lại mục chờ sau 5 giây. Mỗi lượt lấy tối đa 10 mục, giữ quyền xử lý trong 30 giây. Tin thu hồi được gỡ khỏi hàng đợi.
- Bản sửa mang `revision` tăng dần để tin gửi lại chậm không ghi đè nội dung mới. Các sự kiện `thread.interactions` và `contacts.changed` yêu cầu giao diện đồng bộ lại từ API.
- UUID do client tạo giúp retry không sinh tin trùng; `seq` quyết định thứ tự trong từng thread.
- Khi WebSocket gián đoạn, client lấy bù lịch sử qua REST.
- Thu hồi giữ ID/vị trí nhưng xóa payload cũ khỏi dữ liệu phục vụ; thiết bị offline đồng bộ qua cursor thay đổi.

### Xác thực và bảo mật

- Mật khẩu gốc không gửi tới backend. Browser dùng Argon2id và HKDF để tạo credential cùng khóa mở vault.
- Server lưu hash credential; JWT xác định actor bằng claim `sub`, không tin `sender_id` trong body.
- WebSocket dùng vé một lần, mặc định hết hạn sau 30 giây và được tiêu thụ nguyên tử trong Redis.
- Chat cá nhân dùng X3DH và AES-256-GCM. Private key nằm trong vault mã hóa; khóa phiên có backup mã hóa.
- Tệp direct được mã hóa tại browser; server và volume chỉ nhận ciphertext.
- Download luôn kiểm tra membership, thu hồi, hạn dùng và trạng thái xóa.
- Signaling cuộc gọi đi qua API có JWT; backend kiểm tra người gọi, phòng và session nguồn/đích.
- Production phải thay secret mặc định, dùng HTTPS/WSS và cấu hình TURN.

### Dữ liệu và vị trí lưu

| Nhóm | Bảng/chỗ lưu | Nội dung |
| --- | --- | --- |
| Tài khoản | `users`, `prekeys` | Username, credential hash, KDF, public bundle, vault mã hóa và prekey. |
| Hội thoại | `threads`, `participants` | Direct/group, role, khoảng membership, read marker và sequence. |
| Tin nhắn | `messages`, `message_change_events` | Text/system, envelope E2EE, metadata, recall và cursor thay đổi. |
| Tương tác và gửi lại | `message_reactions`, `messages.revision`, `participants.delivered_seq`, `message_delivery_queue` | Cảm xúc, phiên bản, mốc nhận tin cá nhân và hàng đợi phát sự kiện. |
| Tệp | `attachments` + volume `attachment_data` | Quyền trong DB, dữ liệu tệp trong volume. |
| E2EE | `e2ee_epochs`, `e2ee_epoch_backups` | Bootstrap và backup khóa phiên mã hóa. |
| Gọi 1–1 | `calls`, `active_call_users`, `call_events` | Trạng thái, busy lock và outbox. |
| Gọi nhóm | `group_calls`, `group_call_sessions`, `group_call_events` | Phòng, session thiết bị, version và outbox. |

### Cấu trúc mã nguồn

```text
Project_IT4409/
├── cmd/
│   ├── main.go                    # HTTP API
│   ├── ws-gateway/                # WebSocket Gateway
│   └── e2ee-wasm/                 # entrypoint Go/WASM
├── config/                        # cấu hình mẫu
├── db/
│   ├── migrations/                # migration Goose
│   └── queries/                   # truy vấn sqlc
├── internal/
│   ├── database/sqlc/             # mã truy vấn được sinh
│   ├── e2ee/                      # X3DH, AES-GCM, vault, epoch
│   ├── gateway/                   # Redis consumer và WebSocket hub
│   ├── middleware/                # Bearer JWT
│   ├── module/
│   │   ├── attachment/            # upload/download/cleanup
│   │   ├── call/                  # gọi 1–1 và nhóm
│   │   ├── e2ee/                  # bundle/epoch/backup
│   │   ├── message/               # gửi/lịch sử/thu hồi/outbox
│   │   ├── thread/                # direct/group/membership/read
│   │   └── user/                  # đăng ký/đăng nhập
│   ├── route/                     # Gin router và integration test
│   ├── token/                     # JWT HS256
│   └── wsticket/                  # vé WebSocket một lần
├── web/                           # UI, realtime, E2EE và WebRTC
├── docs/                          # kiến trúc, ERD, ADR
├── Dockerfile
└── docker-compose.yml
```

### Công nghệ và thư viện

| Công nghệ | Vai trò |
| --- | --- |
| Go 1.27 | API, Gateway, worker và E2EE/WASM. |
| Gin | Router, middleware, JSON và multipart API. |
| pgx v5 / PostgreSQL 16 | Query, transaction, constraint và transactional outbox. |
| go-redis v9 / Redis 7 | Streams, cache membership và WS ticket. |
| coder/websocket | WebSocket, heartbeat và dispatch. |
| google/uuid | Public ID, request/session/device ID. |
| libsignal, x/crypto | X3DH, Argon2id, HKDF và primitive mật mã. |
| Go WebAssembly | Chạy E2EE Go trong browser. |
| WebRTC API | Media P2P 1–1 và Mesh tối đa 6 người. |
| Goose | Migration trong container `migrate`. |
| Docker Compose | Chạy toàn bộ hệ thống. |

## Chạy dự án bằng Docker

Chỉ cần Docker Desktop có Docker Compose v2. Không cần cài riêng Go, PostgreSQL, Redis, Node.js, Goose hoặc Make. Lần build đầu cần Internet để tải image và Go module.

Tại thư mục gốc của repository, chạy:

```powershell
docker compose up -d --build
```

### Danh bạ và quyền riêng tư

- Trong **Danh bạ và lời mời**, tìm tài khoản để gửi hoặc chấp nhận lời mời kết bạn, chặn và bỏ chặn.
- Tin nhắn đầu tiên từ người chưa kết bạn xuất hiện trong **Tin nhắn từ người lạ** của người nhận. Người gửi có tối đa 5 tin cho đến khi người nhận chấp nhận tin nhắn hoặc hai bên trở thành bạn bè. Chấp nhận tin nhắn chỉ mở cuộc trò chuyện. Những đoạn chat đã có lịch sử trước khi cập nhật vẫn nhắn được.
- Mini Hermes hiển thị chữ cái đầu tên người dùng hoặc tên nhóm trên nền màu. Ảnh trong tin nhắn vẫn được hiển thị bình thường.
- Chọn **Xóa tài khoản** và nhập mật khẩu để xóa vĩnh viễn ngay lập tức; không có thời hạn khôi phục. Mọi phiên đăng nhập bị đóng, thông tin xác thực, Gmail, ảnh, danh bạ và khóa mã hóa bị xóa. Tài khoản tự rời các nhóm; nếu là quản trị viên duy nhất, thành viên lâu nhất trong nhóm được chuyển quyền. Tin nhắn cũ vẫn còn với người khác dưới tên “Tài khoản đã xóa”. Tên tài khoản và Gmail có thể dùng để đăng ký lại.

### Tổ chức đoạn chat và tìm nội dung

- Từ menu **…** bên trái, chọn **Ghim đoạn chat** hoặc **Lưu trữ đoạn chat**. Mục **Lưu trữ** cho phép mở lại hoặc đưa đoạn chat về danh sách chính. Tùy chọn áp dụng theo tài khoản.
- Trong bảng thông tin, mở **Ảnh, tệp và liên kết** để xem nội dung trong lịch sử đã tải, mở ảnh hoặc tải tệp và nhảy tới tin gốc. Những trang cũ có thể tải tiếp. Kho nội dung chat cá nhân chỉ đọc tin đã giải mã tại trình duyệt.
- Trong màn tìm tin nhắn, lọc theo người gửi, loại nội dung và khoảng ngày. Bộ lọc có thể dùng cùng từ khóa hoặc độc lập.
- Khi soạn tin nhóm, gõ **@** để hiện gợi ý thành viên. Tệp chat cá nhân hiển thị tiến độ tải, còn tin gửi lỗi có nút **Thử lại** gần ô soạn.

### Nhắn tin, ghi âm và gọi điện

- Trong nhóm, nhấn biểu tượng biểu đồ khi ô soạn đang trống để tạo bình chọn với 2–4 lựa chọn. Chọn phương án khác để đổi phiếu, nhấn lại để hủy. Bình chọn dùng tin nhắn nhóm và cảm xúc hiện có. Phiên bản cũ hiển thị câu hỏi và các lựa chọn dạng văn bản kèm emoji.

- Mở menu của tin nhắn để **Thả cảm xúc**, **Chỉnh sửa** hoặc **Chuyển tiếp**. Bạn có thể sửa tin văn bản của mình và chuyển tiếp văn bản tới cuộc trò chuyện hiện có. Khi chuyển sang nhóm, ứng dụng yêu cầu xác nhận vì nhóm không dùng mã hóa đầu cuối.
- Trong chat cá nhân, **Đã nhận** cho biết ứng dụng phía bên kia đã nhận tin. **Đã xem** dựa vào mốc đọc. Mỗi trang lịch sử có tối đa 30 tin. Lượt tải đầu hiển thị trang mới nhất.
- Chọn, dán hoặc kéo tệp vào vùng chat. Mỗi tệp tối đa 20 MiB. Một lần gửi tối đa 3 tệp cá nhân hoặc 5 tệp nhóm. Tên tệp, thông tin đính kèm và lời nhắn cùng tính vào giới hạn nội dung. Nhấn vào ảnh để xem và phóng to.
- Ghi âm tối đa 5 phút và 5 MiB. Có thể nghe lại hoặc hủy trước khi gửi. Tin và ghi âm cá nhân được mã hóa đầu cuối. Máy chủ kiểm soát quyền đọc tin, tệp và ghi âm nhóm theo thành viên. Cảm xúc được lưu riêng trên máy chủ.
- Nếu mất kết nối khi gửi, chọn **Thử lại** để giữ nguyên tin và mã gửi. **Bỏ chờ** chỉ bỏ bản chờ trên máy. Nếu máy chủ đã lưu tin, thao tác này không thu hồi tin.
- Trong menu tài khoản, mở **Lịch sử cuộc gọi** để lọc và gọi lại, chọn giao diện sáng hoặc tối, hoặc bật thông báo trên máy. Thông báo hoạt động khi tab đang mở ở nền, trong phiên hiện tại và khi trình duyệt cấp quyền. Nội dung tin được ẩn.
- Trong cuộc gọi video trên trình duyệt hỗ trợ, chọn **Chia sẻ màn hình**, chọn cửa sổ cần chia sẻ rồi **Dừng chia sẻ** để trở lại camera. Trình duyệt chỉ chia sẻ hình ảnh màn hình. Có thể thu nhỏ cuộc gọi để tiếp tục nhắn tin.

### Xóa đoạn chat và tắt thông báo

Nút **…** cạnh mỗi cuộc trò chuyện ở danh sách bên trái mở thao tác **Xóa đoạn chat** và **Tắt thông báo**. Xóa đoạn chat ẩn lịch sử hiện tại khỏi tài khoản đã chọn. Thành viên khác vẫn đọc được bản của họ. Khi có tin mới, cuộc trò chuyện sẽ xuất hiện lại với các tin gửi sau mốc xóa. Bạn có thể tắt thông báo trong 30 phút, 1 giờ, 8 giờ hoặc đến khi bật lại. Bộ đếm tin chưa đọc vẫn được giữ.

### Trả lời, ghim và thông báo

- Mở menu của một tin để trả lời hoặc ghim. Trong nhóm, quyền ghim thuộc quản trị viên. Cả hai bên có thể ghim trong chat cá nhân. Bấm vào đoạn trích hoặc mục tin ghim để về tin gốc. API lưu định danh tin được trả lời. Nội dung và đoạn trích chat cá nhân vẫn được xử lý tại trình duyệt.
- Chọn **@** khi soạn tin nhóm để nhắc một thành viên. **Thông báo** gom lượt nhắc chưa đọc, lời mời kết bạn và tin nhắn từ người lạ. **Tắt thông báo** trong bảng thông tin cuộc trò chuyện chỉ ẩn thông báo thuộc cuộc trò chuyện đó và giữ số tin chưa đọc.
- **Nhật ký nhóm** trong bảng thông tin hiển thị các thay đổi thành viên và quyền quản trị mà tài khoản hiện tại có quyền xem.

### Quản lý nhóm

Trong bảng thông tin, quản trị viên có thể đổi tên nhóm. Mỗi thành viên có thể đặt hoặc xóa **Biệt danh của tôi** cho lần tham gia nhóm hiện tại. Quản trị viên có thể đặt biệt danh cho thành viên trong menu cạnh tên. Biệt danh chỉ thay đổi tên hiển thị trong nhóm, còn tên tài khoản vẫn dùng để đăng nhập và nhắc tên.

Trong **Danh bạ → Đã gửi**, chọn **Thu hồi lời mời** để hủy yêu cầu kết bạn còn chờ.
Khi tạo nhóm hoặc thêm thành viên, danh sách tìm kiếm chỉ hiện bạn bè và những người đã chấp nhận cuộc trò chuyện riêng với người mời.

Trong nhóm, mở **… → Thành viên**. Quản trị viên có thể mở menu cạnh tên một thành viên để chuyển quyền quản trị. Người chuyển quyền trở thành thành viên thường. **Giải tán nhóm** kết thúc tư cách thành viên của tất cả mọi người và đóng cuộc gọi nhóm đang mở.

### Tài khoản mẫu cho môi trường local

Docker Compose tự tạo các tài khoản dưới đây sau khi chạy migration. Tên đăng nhập
được chuẩn hóa thành chữ thường; mật khẩu chung là `12345678`.

| Tên đăng nhập | Mật khẩu |
| --- | --- |
| `lê công dũng` | `12345678` |
| `trần viết linh` | `12345678` |
| `đào quốc đại` | `12345678` |
| `trịnh hải bình` | `12345678` |
| `phi hoàng` | `12345678` |

Mỗi tài khoản được tạo với dữ liệu E2EE riêng. Nếu tên đã tồn tại, bước khởi tạo
bỏ qua và không thay đổi mật khẩu hoặc khóa; mật khẩu của tài khoản đã tồn tại
có thể khác bảng trên. Không dùng các tài khoản/mật khẩu mẫu trên môi trường công khai.
Tắt tạo tài khoản mẫu bằng cách đặt `MINI_HERMES_SEED_DEMO=false` trước khi chạy Compose.
Việc tắt chỉ ngăn tạo mới, không xóa tài khoản đã có.

Địa chỉ:

- Landing: `http://localhost:8080`
- Đăng nhập: `http://localhost:8080/login`
- Ứng dụng: `http://localhost:8080/app`
- Gateway: `ws://localhost:8081/ws`

Khởi động lại không build:

```powershell
docker compose up -d
```

Dừng và giữ dữ liệu:

```powershell
docker compose down
```

Xóa cả PostgreSQL và attachment volume:

```powershell
docker compose down -v
```

> `down -v` xóa dữ liệu không thể phục hồi từ Docker volume.

### Biến môi trường & cấu hình xác thực

Cả API và WebSocket gateway đọc cấu hình nền từ `config/config.yml` (mẫu tại [config/config.yml.example](config/config.yml.example)) và cho phép ghi đè trong container bằng các biến môi trường sau:

| Biến môi trường | Tác dụng |
| --- | --- |
| `MINI_HERMES_DATABASE_URL` | Chuỗi kết nối PostgreSQL cho API |
| `MINI_HERMES_REDIS_ADDRESS` | Địa chỉ Redis (`host:port`) cho API và gateway |
| `MINI_HERMES_REDIS_PASSWORD` | Mật khẩu Redis (tùy chọn) |
| `MINI_HERMES_JWT_SECRET` | Khóa ký HS256 dùng chung giữa API và gateway; bắt buộc đặt riêng khi chạy công khai |
| `MINI_HERMES_GMAIL_*`, `MINI_HERMES_EMAIL_FROM`, `MINI_HERMES_OTP_SECRET` | Gửi mã qua Gmail; xem [Cấu hình Gmail](docs/email-verification.md) |
| `ATTACHMENT_DIR` | Thư mục lưu dữ liệu tệp cá nhân và nhóm |

Xác thực tài khoản sử dụng credential dẫn xuất 32 byte (Base64 chuẩn) kết hợp bcrypt phía server và JWT HS256 (`Authorization: Bearer <access_token>`); các trang công khai gồm `/` (landing), `/login` và `/register`.

Đặt JWT secret riêng:

```powershell
$env:MINI_HERMES_JWT_SECRET = 'mot-secret-ngau-nhien-dai-va-khong-cong-khai'
docker compose up -d --build
```

Repository này công khai nên ai cũng **đọc** được secret mẫu trong `config.yml.example` và `docker-compose.yml`. Người biết secret có thể tự ký token cho bất kỳ tài khoản nào mà không cần mật khẩu hay quyền sửa code. Secret mẫu chỉ dùng trên máy cá nhân; API và gateway ghi `SECURITY WARNING` vào log nếu vẫn đang dùng nó.

API và Gateway phải dùng cùng secret. Ngoài localhost cần HTTPS, WSS, origin phù hợp và TURN server.

## HTTP API

Hướng dẫn chuẩn bị deploy: [Render + Vercel](docs/deploy-render-vercel.md). Cấu hình Vercel chứa hostname API mẫu và cần thay trước khi deploy.

Trừ health và auth, endpoint nghiệp vụ yêu cầu `Authorization: Bearer <access_token>`.

### Xác thực và realtime

| Method | Endpoint | Chức năng |
| --- | --- | --- |
| `GET` | `/health` | Health check. |
| `GET` | `/auth/params?username=...` | KDF profile công khai. |
| `POST` | `/auth/register` | Gửi yêu cầu đăng ký và mã xác thực Gmail; chưa tạo tài khoản. |
| `POST` | `/auth/verify-email` | Xác thực OTP và tạo tài khoản. |
| `POST` | `/auth/resend-otp` | Gửi lại OTP trong thời hạn của yêu cầu. |
| `POST` | `/auth/login` | Đăng nhập và trả JWT. Tối đa 10 lần sai trong 15 phút cho mỗi tài khoản và địa chỉ IP. |
| `POST` | `/auth/email-login` | Gửi mã tới Gmail để đăng nhập bằng địa chỉ Gmail. |
| `POST` | `/auth/verify-email-login` | Kiểm tra mã và trả tên tài khoản cùng KDF của Gmail đó; chưa cấp phiên. |
| `POST` | `/auth/resend-email-login` | Gửi lại mã đăng nhập bằng Gmail. |
| `DELETE` | `/account` | Xóa vĩnh viễn tài khoản hiện tại; cần `current_credential`. |
| `POST` | `/auth/ws-ticket` | Vé WebSocket dùng một lần. |
| `GET` | `/users` | Danh sách người dùng. |

### Hội thoại, tin nhắn và tệp

| Method | Endpoint | Chức năng |
| --- | --- | --- |
| `POST` | `/threads/direct` | Tạo/mở chat cá nhân. |
| `POST` | `/threads/group` | Tạo nhóm. |
| `GET` | `/threads` | Danh sách hội thoại và unread. |
| `GET/POST` | `/threads/:id/members` | Xem/thêm thành viên. |
| `DELETE` | `/threads/:id/members/:user_id` | Xóa thành viên. |
| `POST` | `/threads/:id/leave` | Rời nhóm. |
| `GET/POST` | `/threads/:id/messages` | Lịch sử/gửi tin. |
| `PUT` | `/threads/:id/read` | Cập nhật read marker. |
| `PUT` | `/threads/:id/messages/:message/text` | Sửa văn bản với `content` và `revision` hiện tại. Phiên bản cũ trả về 409. |
| `PUT` | `/threads/:id/messages/:message/reaction` | Đặt `emoji` hoặc truyền chuỗi rỗng để bỏ cảm xúc. |
| `GET` | `/threads/:id/interactions?from=1` | Bản sửa, cảm xúc từ số thứ tự yêu cầu và mốc nhận của bên kia. |
| `PUT` | `/threads/:id/received` | Cập nhật mốc nhận `seq` của chat cá nhân. |
| `POST` | `/messages/:id/recall` | Thu hồi tin của actor. |
| `GET` | `/message-changes` | Đồng bộ thay đổi theo cursor. |
| `POST` | `/threads/:id/attachments` | Upload ciphertext tối đa 20 MiB + tag. |
| `GET` | `/attachments/:id/content` | Download có kiểm tra quyền. |

### E2EE

| Method | Endpoint | Chức năng |
| --- | --- | --- |
| `GET` | `/e2ee/account` | Vault và public bundle của actor. |
| `POST` | `/e2ee/bundles/:user_id/claim` | Claim prekey peer. |
| `GET/POST` | `/threads/:id/epochs` | Đọc/tạo epoch. |
| `PUT` | `/threads/:id/epochs/:epoch_id/key` | Lưu backup khóa phiên. |

### Gọi 1–1

| Method | Endpoint | Chức năng |
| --- | --- | --- |
| `POST` | `/threads/:id/calls` | Tạo audio/video call. |
| `GET` | `/calls/history` | Tối đa 100 cuộc gọi đã kết thúc còn hiển thị, gồm cả gọi nhóm. |
| `GET` | `/calls/:id` | Trạng thái call. |
| `POST` | `/calls/:id/accept` | Chấp nhận. |
| `POST` | `/calls/:id/reject` | Từ chối. |
| `POST` | `/calls/:id/connected` | Báo media đã kết nối và xác nhận lại mỗi 30 giây. |
| `POST` | `/calls/:id/end` | Kết thúc/hủy. |
| `GET` | `/calls/:id/ice-config` | ICE servers. |
| `POST` | `/calls/:id/signal` | Offer/answer/ICE. |

### Gọi nhóm

Dùng các nút **Loa**, **Mic** và **Camera** để điều khiển cuộc gọi. Khi kết nối yếu kéo dài, ứng dụng thử giảm chất lượng hình và hiện trạng thái ở dưới lưới cuộc gọi.

| Method | Endpoint | Chức năng |
| --- | --- | --- |
| `POST` | `/threads/:id/group-calls` | Tạo/lấy phòng mở. |
| `GET` | `/threads/:id/group-calls/active` | Phòng hiện tại. Trả về `204` khi nhóm chưa có cuộc gọi. |
| `GET` | `/group-calls/:id` | Snapshot phòng. |
| `POST` | `/group-calls/:id/join` | Tạo session `joining`. |
| `POST` | `/group-calls/:id/ready` | Chuyển sang `ready`. |
| `POST` | `/group-calls/:id/leave` | Rời phòng. |
| `POST` | `/group-calls/:id/end` | Creator kết thúc cho tất cả. |
| `POST` | `/group-calls/:id/signal` | Signaling tới session đích. |

Chi tiết xem [Kiến trúc gọi thoại và video](docs/calling-architecture.md).

## Kiểm tra

Quy trình [test.yml](.github/workflows/test.yml) kiểm tra Go, biên dịch WASM, tạo môi trường Compose riêng và chạy kiểm thử tích hợp. Khi chạy thủ công ngoài Docker, dùng Go theo `go.mod`, Node.js 22 trở lên và bản sao `config/config.yml.example` tại `config/config.yml`. Kiểm thử tích hợp Go chỉ cho phép cơ sở dữ liệu thử tên `chat_api` trên máy cục bộ. Chạy đủ migration trước khi khởi động phiên bản mới.

```powershell
docker compose ps
docker compose logs --tail 100 api gateway migrate
Invoke-RestMethod http://localhost:8080/health
make wasm
make test
make build
go vet ./...
go test -race ./internal/gateway
node --test web/e2ee-client.test.cjs
```

Kết quả health mong đợi: `{"status":"ok"}`.

`Dockerfile` chạy `go test ./...` trước khi build binary. Chạy lại toàn bộ test bằng:

```powershell
docker compose build --no-cache api gateway
```

Kiểm tra thủ công:

1. Hai tài khoản gửi tin hai chiều, reload và kiểm tra lịch sử.
2. Ngắt mạng một bên rồi kết nối lại; client lấy bù mà không nhân đôi UUID.
3. Thu hồi text/emoji/attachment; payload cũ biến mất và download mới bị chặn.
4. Gọi 1–1 hai chiều rồi kết thúc; lịch sử có system message.
5. Cho 2–6 tài khoản gọi nhóm; người vào muộn kết nối được với peer hiện có.
6. Một người rời không đóng phòng; vào lại có session mới; người thứ 7 nhận `409`.
7. Kiểm tra Wi‑Fi/4G sau khi cấu hình TURN.

Các bài tích hợp phía web cần đăng ký qua Gmail, nên chạy stack cùng hộp thư giả lập trong `docker-compose.test.yml`. Email thử xem tại `http://localhost:8025`, không gửi ra ngoài.

```powershell
docker compose -f docker-compose.yml -f docker-compose.test.yml up -d --build
$env:CHAT_API_INTEGRATION = '1'
go test -count=1 ./internal/route
Remove-Item Env:CHAT_API_INTEGRATION
$env:CHAT_API_TEST_URL = 'http://localhost:8080'
node --test web/e2ee-client.test.cjs web/account.e2e.test.cjs
Remove-Item Env:CHAT_API_TEST_URL
```

Các bài tích hợp tạo tài khoản/nhóm thử trong database phát triển. Chúng kiểm tra khởi tạo đồng thời, phiên cố định, nhiều thiết bị, recipient offline, khôi phục từ client trống, retry cùng UUID/seq và HTTP/Redis/WebSocket. Có thể dùng [reset tùy chọn](#reset-dữ-liệu-local-tùy-chọn) sau kiểm thử.

Kiểm tra nhanh trên giao diện:

1. A/B đăng ký ở hai profile, mở direct và gửi hai chiều; reload và đăng nhập B bằng mật khẩu trên profile mới để đọc lại cả tin gửi/nhận.
2. A tạo nhóm với B; thêm, xóa rồi thêm lại B. B chỉ đọc lịch sử thuộc các lần tham gia; khi admin rời, thành viên còn lại sớm nhất được chuyển quyền nếu cần.
3. Ngắt mạng B, gửi từ A rồi nối lại; tin thiếu được lấy bù, không lặp UUID. Khởi động lại gateway để kiểm tra reconnect.
4. Mở hai tab B; đọc thread ở tab đang hiển thị và ở cuối chat, theo dõi unread ở tab còn lại. Direct A nhận summary về marker của B mà không có tin mới.
5. Đăng ký C sau khi A đã mở web, dùng nút “Làm mới danh sách” để thấy C. Với nhóm, thử tin bị từ chối rồi sửa và gửi; lỗi mạng giữ bản gửi lại cho đến khi được xác nhận.
6. Kiểm tra nhãn presence của A/B trong sidebar, danh sách mở chat, header direct và panel thành viên nhóm. Mở hai tab B, đóng/đăng xuất một tab: B vẫn trực tuyến; đóng tab cuối: A thấy B ngoại tuyến. Chuyển tab hoặc thu nhỏ cửa sổ không làm B ngoại tuyến.
7. Ngắt mạng ở phía người xem: các nhãn chuyển thành “Chưa xác định”. Khi nối lại, snapshot phải sửa các thay đổi đã bỏ lỡ. Với mất mạng im lặng của B, theo dõi A phát hiện offline sau chu kỳ Ping/Pong (thường khoảng 15 giây); restart gateway rồi xác nhận snapshot mới vẫn được nhận dù revision thấp hơn trước. Trong lúc thử, giữ draft và lựa chọn thành viên để kiểm tra chúng không bị mất.
8. Gọi 1–1 hai chiều rồi kết thúc; kiểm tra system message. Với gọi nhóm, cho 2–6 người tham gia, một người rời rồi vào lại và kiểm tra giới hạn người thứ bảy.

## Tài liệu

1. [Kiến trúc và luồng nghiệp vụ](docs/project-flows.md)
2. [Kiến trúc gọi thoại/video](docs/calling-architecture.md)
3. [ERD và ràng buộc dữ liệu](docs/chat-api-erd.md)
4. [ADR 001 — Gateway và Redis Stream](docs/adr/001-gateway-and-stream.md)
5. [ADR 002 — Unread và read marker](docs/adr/002-unread-count.md)
6. [ADR 003 — Thứ tự và retry](docs/adr/003-message-order.md)
7. [ADR 005 — E2EE có khả năng phục hồi](docs/adr/005-recoverable-e2ee-sessions.md)
8. [Cấu hình Gmail và xác thực email](docs/email-verification.md)

## Giới hạn và lưu ý

- Gọi nhóm dùng Mesh tối đa 6 người; phòng lớn cần SFU như LiveKit, Janus hoặc mediasoup.
- Cấu hình hiện tại chỉ có STUN công cộng; production cần TURN với credential ngắn hạn.
- Gateway hiện phù hợp một consumer ổn định; scale ngang cần định tuyến connection ownership.
- Chat nhóm hiện là plaintext; E2EE áp dụng cho direct chat và attachment direct.
- Redis không phải nơi lưu lịch sử; PostgreSQL luôn là nguồn dữ liệu chuẩn.
- Secret mặc định trong Compose chỉ dành cho local.
- WebRTC cần secure context: localhost được phép, production phải dùng HTTPS/WSS.
