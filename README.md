# Mini Hermes

Mini Hermes là ứng dụng nhắn tin thời gian thực gồm chat cá nhân, chat nhóm, gửi tệp/ảnh/tin nhắn thoại, trả lời và thu hồi tin nhắn, trạng thái trực tuyến, “đang nhập” và gọi thoại/video 1–1 hoặc theo nhóm. Backend viết bằng Go; PostgreSQL lưu dữ liệu nghiệp vụ; Redis Streams vận chuyển sự kiện tới WebSocket Gateway; giao diện dùng HTML, CSS và JavaScript thuần. Chat cá nhân và tệp đính kèm sử dụng mã hóa đầu cuối tại trình duyệt qua Go WebAssembly.

## Kiến trúc hệ thống

```mermaid
flowchart LR
    B["Trình duyệt<br/>JavaScript + E2EE WASM + WebRTC"]
    API["HTTP API :8080<br/>Gin / Go"]
    GW["WebSocket Gateway :8081"]
    DB[("PostgreSQL 16<br/>nghiệp vụ + outbox")]
    R[("Redis 7<br/>Streams + ticket + cache")]
    FS[("attachment_data<br/>ciphertext tệp")]
    B -->|"cookie phiên + REST"| API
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
| Attachment volume | Lưu ciphertext của tệp; metadata và quyền truy cập nằm trong PostgreSQL. |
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
    G->>R: XACK
```

- PostgreSQL được ghi trước khi phát realtime.
- UUID do client tạo giúp retry không sinh tin trùng; `seq` quyết định thứ tự trong từng thread.
- Khi WebSocket gián đoạn, client lấy bù lịch sử qua REST.
- Thu hồi giữ ID/vị trí nhưng xóa payload cũ khỏi dữ liệu phục vụ; thiết bị offline đồng bộ qua cursor thay đổi.

### Xác thực và bảo mật

- Mật khẩu gốc không gửi tới backend. Browser dùng Argon2id và HKDF để tạo credential cùng khóa mở vault.
- Server lưu hash credential; JWT xác định actor bằng claim `sub`, không tin `sender_id` trong body.
- Trình duyệt giữ đăng nhập bằng cookie `mini_hermes_session` (`HttpOnly`, `SameSite=Strict`, thêm `Secure` khi dùng HTTPS), mặc định 7 ngày theo `auth.jwt_ttl`. JavaScript không đọc được token. API từ chối request ghi đến từ origin khác.
- Khóa mở vault E2EE nằm trong `localStorage`, không nằm trong cookie, vì cookie được gửi tới server ở mọi request. Mỗi profile trình duyệt giữ một tài khoản; đăng xuất ở một tab áp dụng cho mọi tab.
- Đăng xuất thu hồi token ở server (`revoked_sessions`) và đóng WebSocket của phiên đó trong vài giây.
- Đăng nhập sai bị giới hạn 10 lần/15 phút cho mỗi cặp IP + tên đăng nhập và 100 lần/15 phút cho mỗi IP; vượt mức trả `429` kèm `Retry-After`.
- WebSocket dùng vé một lần, mặc định hết hạn sau 30 giây và được tiêu thụ nguyên tử trong Redis.
- Chat cá nhân dùng X3DH và AES-256-GCM. Private key nằm trong vault mã hóa; khóa phiên có backup mã hóa.
- Tệp được mã hóa tại browser; volume chỉ chứa ciphertext. Ở chat cá nhân, khóa tệp nằm trong tin nhắn E2EE. Ở nhóm, khóa tệp nằm trong tin nhắn plaintext nên tệp nhóm **không** được mã hóa đầu cuối.
- Download luôn kiểm tra membership, thu hồi, hạn dùng và trạng thái xóa.
- Signaling cuộc gọi đi qua API có JWT; backend kiểm tra người gọi, phòng và session nguồn/đích.
- Production phải thay secret mặc định, dùng HTTPS/WSS và cấu hình TURN.

### Dữ liệu và vị trí lưu

| Nhóm | Bảng/chỗ lưu | Nội dung |
| --- | --- | --- |
| Tài khoản | `users`, `prekeys` | Username, credential hash, KDF, public bundle, vault mã hóa và prekey. |
| Phiên đã đăng xuất | `revoked_sessions` | ID token bị thu hồi, giữ tới khi token hết hạn. |
| Hội thoại | `threads`, `participants` | Direct/group, role, khoảng membership, read marker và sequence. |
| Tin nhắn | `messages`, `message_change_events` | Text/system, envelope E2EE, metadata, recall và cursor thay đổi. |
| Tệp | `attachments` + volume `attachment_data` | Metadata/quyền trong DB; ciphertext vật lý trong volume. |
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
│   ├── middleware/                # xác thực bằng cookie hoặc Bearer JWT
│   ├── module/
│   │   ├── attachment/            # upload/download/cleanup
│   │   ├── call/                  # gọi 1–1 và nhóm
│   │   ├── e2ee/                  # bundle/epoch/backup
│   │   ├── message/               # gửi/lịch sử/thu hồi/outbox
│   │   ├── thread/                # direct/group/membership/read
│   │   └── user/                  # đăng ký/đăng nhập
│   ├── route/                     # Gin router và integration test
│   ├── session/                   # cookie phiên, thu hồi và giới hạn đăng nhập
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
| WebRTC API | Media P2P 1–1 và Mesh tối đa 4 người. |
| Goose | Migration trong container `migrate`. |
| Docker Compose | Chạy toàn bộ hệ thống. |

## Chạy dự án bằng Docker

Chỉ cần Docker Desktop có Docker Compose v2. Không cần cài riêng Go, PostgreSQL, Redis, Node.js, Goose hoặc Make. Lần build đầu cần Internet để tải image và Go module.

```powershell
Set-Location 'D:\DATA\Visual\Project_IT4409'
docker compose up -d --build
```

### Danh bạ và quyền riêng tư

- Trong **Danh bạ và lời mời**, tìm tài khoản để gửi hoặc chấp nhận lời mời kết bạn, chặn và bỏ chặn.
- Tin nhắn đầu tiên từ người chưa kết bạn xuất hiện trong **Tin nhắn từ người lạ** của người nhận. Người gửi có tối đa 5 tin cho đến khi người nhận chấp nhận tin nhắn hoặc hai bên trở thành bạn bè. Chấp nhận tin nhắn chỉ mở cuộc trò chuyện. Những đoạn chat đã có lịch sử trước khi cập nhật vẫn nhắn được.
- Trong menu tài khoản, chọn **Đổi ảnh đại diện** để tải ảnh JPEG hoặc PNG, tối đa 2 MB và 4096 × 4096 pixel.
- Chọn **Xóa tài khoản** để bắt đầu thời hạn 30 ngày. Đăng nhập đúng trong thời hạn này sẽ kích hoạt lại tài khoản. Khi hết hạn, hệ thống từ chối đăng nhập và dọn thông tin xác thực, ảnh cùng khóa riêng đã sao lưu. Định danh nội bộ được giữ để hiển thị các cuộc trò chuyện cũ.

### Nhắn tin

- Bấm **…** cạnh một tin để **Trả lời** hoặc **Thu hồi**. Bấm vào phần trích dẫn để tới tin gốc. Tin trả lời chỉ lưu ID của tin gốc, nên khi tin gốc bị thu hồi thì phần trích dẫn cũng mất nội dung.
- Ảnh, tệp và tin nhắn thoại gửi được ở cả chat cá nhân và nhóm, tối đa 20 MiB. Ảnh từ 10 MiB trở xuống tự hiện trong khung chat; bấm vào để xem lớn hoặc tải về.
- Dòng “đang nhập…” không được lưu lại và tự mất sau 5 giây.
- Trong menu tài khoản, chọn **Bật thông báo tin nhắn** để trình duyệt báo tin mới khi bạn không xem trang. Thông báo chỉ có tên người gửi hoặc tên nhóm, không có nội dung tin.

### Quản lý nhóm

Trong **Danh bạ → Đã gửi**, chọn **Thu hồi lời mời** để hủy yêu cầu kết bạn còn chờ.
Khi tạo nhóm hoặc thêm thành viên, danh sách tìm kiếm chỉ hiện bạn bè và những người đã chấp nhận cuộc trò chuyện riêng với người mời.

Trong nhóm, mở **… → Thành viên**. Quản trị viên có thể đổi tên nhóm. Quản trị viên có thể mở menu cạnh tên một thành viên để chuyển quyền quản trị. Người chuyển quyền trở thành thành viên thường. **Giải tán nhóm** kết thúc tư cách thành viên của tất cả mọi người và đóng cuộc gọi nhóm đang mở.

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

Đặt JWT secret riêng:

```powershell
$env:MINI_HERMES_JWT_SECRET = 'mot-secret-ngau-nhien-dai-va-khong-cong-khai'
docker compose up -d --build
```

API và Gateway phải dùng cùng secret. Đổi secret sẽ đăng xuất tất cả mọi người.

### Chạy ngoài localhost

Cần HTTPS, WSS, origin phù hợp và TURN server. Đặt các biến sau trước khi chạy Compose; danh sách nhiều giá trị cách nhau bằng dấu phẩy. Biến để trống giữ giá trị trong `config/config.yml.example`.

| Biến | Ý nghĩa | Ví dụ |
| --- | --- | --- |
| `MINI_HERMES_WS_PUBLIC_URL` | Địa chỉ WebSocket mà trình duyệt kết nối | `wss://chat.example.com/ws` |
| `MINI_HERMES_WS_ALLOWED_ORIGINS` | Host của trang web được mở WebSocket | `chat.example.com` |
| `MINI_HERMES_TRUSTED_PROXIES` | IP/CIDR của reverse proxy được phép báo IP và giao thức gốc | `10.0.0.2` |
| `MINI_HERMES_STUN_URLS` | STUN server | `stun:turn.example.com:3478` |
| `MINI_HERMES_TURN_URLS` | TURN server | `turn:turn.example.com:3478,turns:turn.example.com:5349?transport=tcp` |
| `MINI_HERMES_TURN_SECRET` | `static-auth-secret` của coturn; API cấp credential 12 giờ cho từng người | |
| `MINI_HERMES_TURN_USERNAME`, `MINI_HERMES_TURN_CREDENTIAL` | Dùng thay cho secret khi dịch vụ TURN chỉ cấp tài khoản cố định | |

Reverse proxy phải gửi `X-Forwarded-For` và `X-Forwarded-Proto`. Nếu không khai báo `MINI_HERMES_TRUSTED_PROXIES`, mọi người dùng sau proxy bị tính chung một IP khi giới hạn đăng nhập và cookie không có cờ `Secure`.

## HTTP API

Trừ health và auth, endpoint nghiệp vụ yêu cầu cookie phiên hoặc `Authorization: Bearer <access_token>`. Client web còn gửi `X-Session-User` với UUID người dùng của tab; nếu cookie thuộc tài khoản khác, API trả `401`.

### Xác thực và realtime

| Method | Endpoint | Chức năng |
| --- | --- | --- |
| `GET` | `/health` | Health check. |
| `GET` | `/auth/params?username=...` | KDF profile công khai. |
| `POST` | `/auth/register` | Đăng ký cùng credential, bundle và vault. |
| `POST` | `/auth/login` | Đăng nhập, đặt cookie phiên và trả JWT; `429` khi thử quá nhiều. |
| `POST` | `/auth/logout` | Thu hồi token và xóa cookie. |
| `POST` | `/auth/ws-ticket` | Vé WebSocket dùng một lần. |
| `GET` | `/users` | Danh sách người dùng. |

### Hội thoại, tin nhắn và tệp

| Method | Endpoint | Chức năng |
| --- | --- | --- |
| `POST` | `/threads/direct` | Tạo/mở chat cá nhân. |
| `POST` | `/threads/group` | Tạo nhóm. |
| `GET` | `/threads` | Danh sách hội thoại và unread. |
| `PATCH` | `/threads/:id/group` | Quản trị viên đổi tên nhóm. |
| `GET/POST` | `/threads/:id/members` | Xem/thêm thành viên. |
| `DELETE` | `/threads/:id/members/:user_id` | Xóa thành viên. |
| `POST` | `/threads/:id/leave` | Rời nhóm. |
| `GET/POST` | `/threads/:id/messages` | Lịch sử/gửi tin. |
| `PUT` | `/threads/:id/read` | Cập nhật read marker. |
| `POST` | `/threads/:id/typing` | Báo đang nhập. |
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
| `GET` | `/calls/:id` | Trạng thái call. |
| `POST` | `/calls/:id/accept` | Chấp nhận. |
| `POST` | `/calls/:id/reject` | Từ chối. |
| `POST` | `/calls/:id/connected` | Báo media đã kết nối. |
| `POST` | `/calls/:id/end` | Kết thúc/hủy. |
| `GET` | `/calls/:id/ice-config` | ICE servers. |
| `POST` | `/calls/:id/signal` | Offer/answer/ICE. |

### Gọi nhóm

| Method | Endpoint | Chức năng |
| --- | --- | --- |
| `POST` | `/threads/:id/group-calls` | Tạo/lấy phòng mở. |
| `GET` | `/threads/:id/group-calls/active` | Phòng hiện tại. |
| `GET` | `/group-calls/:id` | Snapshot phòng. |
| `POST` | `/group-calls/:id/join` | Tạo session `joining`. |
| `POST` | `/group-calls/:id/ready` | Chuyển sang `ready`. |
| `POST` | `/group-calls/:id/leave` | Rời phòng. |
| `POST` | `/group-calls/:id/end` | Creator kết thúc cho tất cả. |
| `POST` | `/group-calls/:id/signal` | Signaling tới session đích. |

Chi tiết xem [Kiến trúc gọi thoại và video](docs/calling-architecture.md).

## Kiểm tra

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

GitHub Actions (`.github/workflows/ci.yml`) chạy các kiểm tra này cùng bài tích hợp với PostgreSQL và Redis thật cho mỗi lần push và pull request.

`Dockerfile` chạy `go test ./...` trước khi build binary. Chạy lại toàn bộ test bằng:

```powershell
docker compose build --no-cache api gateway
```

Kiểm tra thủ công:

1. Hai tài khoản gửi tin hai chiều, reload và kiểm tra lịch sử.
2. Ngắt mạng một bên rồi kết nối lại; client lấy bù mà không nhân đôi UUID.
3. Thu hồi text/emoji/attachment; payload cũ biến mất và download mới bị chặn.
4. Gọi 1–1 hai chiều rồi kết thúc; lịch sử có system message.
5. Cho 2–4 tài khoản gọi nhóm; người vào muộn kết nối được với peer hiện có.
6. Một người rời không đóng phòng; vào lại có session mới; người thứ 5 nhận `409`.
7. Kiểm tra Wi‑Fi/4G sau khi cấu hình TURN.

```powershell
$env:CHAT_API_TEST_URL = 'http://localhost:8080'
node --test web/e2ee-client.test.cjs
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
8. Đăng nhập, đóng tab rồi mở lại `/app`: vẫn còn đăng nhập. Đăng xuất ở một tab: tab còn lại cũng về trang đăng nhập.
9. Gọi 1–1 hai chiều rồi kết thúc; kiểm tra system message. Với gọi nhóm, cho 2–4 người tham gia, một người rời rồi vào lại và kiểm tra giới hạn người thứ năm.

## Tài liệu

1. [Kiến trúc và luồng nghiệp vụ](docs/project-flows.md)
2. [Kiến trúc gọi thoại/video](docs/calling-architecture.md)
3. [ERD và ràng buộc dữ liệu](docs/chat-api-erd.md)
4. [ADR 001 — Gateway và Redis Stream](docs/adr/001-gateway-and-stream.md)
5. [ADR 002 — Unread và read marker](docs/adr/002-unread-count.md)
6. [ADR 003 — Thứ tự và retry](docs/adr/003-message-order.md)
7. [ADR 005 — E2EE có khả năng phục hồi](docs/adr/005-recoverable-e2ee-sessions.md)

## Giới hạn và lưu ý

- Gọi nhóm dùng Mesh tối đa 4 người; phòng lớn cần SFU như LiveKit, Janus hoặc mediasoup.
- Mặc định chỉ có STUN công cộng. Gọi giữa một số mạng (nhất là 4G) cần TURN server riêng, cấu hình bằng `MINI_HERMES_TURN_*`.
- Gateway hiện phù hợp một consumer ổn định; scale ngang cần định tuyến connection ownership.
- Chat nhóm và tệp trong nhóm không có E2EE; E2EE áp dụng cho direct chat và attachment direct.
- Bộ đếm giới hạn đăng nhập nằm trong Redis. Khi Redis lỗi, đăng nhập vẫn hoạt động nhưng không bị giới hạn.
- Redis không phải nơi lưu lịch sử; PostgreSQL luôn là nguồn dữ liệu chuẩn.
- Secret mặc định trong Compose chỉ dành cho local.
- WebRTC cần secure context: localhost được phép, production phải dùng HTTPS/WSS.
