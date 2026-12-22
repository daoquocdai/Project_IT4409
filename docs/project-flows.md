# Hội thoại và tin nhắn

## Chat nhóm realtime

A gửi **“Chào nhóm”**. Client đặt mã riêng `m1` cho tin; server cấp số thứ tự `seq=7` trong cuộc trò chuyện. `m1` là ký hiệu rút gọn của UUID, còn `seq` dùng để sắp tin.

```mermaid
sequenceDiagram
    participant A as Trình duyệt A
    participant API as HTTP API
    participant DB as PostgreSQL
    participant RT as Redis và gateway
    participant N as Các tab của A, B, C
    A->>API: Gửi m1, nội dung Chào nhóm, kèm JWT
    API->>API: Kiểm tra đăng nhập, nội dung và quyền trong nhóm
    API->>DB: Khóa cuộc trò chuyện, cấp seq=7, lưu tin
    DB-->>API: Đã lưu thành công
    API->>RT: Thông báo message.created cho danh sách người nhận
    par Xác nhận cho người gửi
        API-->>A: Tin m1, seq=7 đã lưu
    and Phát realtime
        RT-->>N: WebSocket mang tin m1, seq=7
    end
    Note over A,N: HTTP và WebSocket có thể đến theo thứ tự khác nhau
```

Chỉ sau khi lưu thành công, API mới phát sự kiện. Gateway đưa sự kiện vào hàng đợi của từng kết nối rồi gửi qua WebSocket; Redis ACK xác nhận gateway đã xử lý, không xác nhận người dùng đã nhận hoặc đọc.

### Trình duyệt xử lý tin nhận được

A có thể nhận `m1` qua cả HTTP và WebSocket; B/C nhận qua WebSocket. Các nguồn đều được gộp vào cùng cache (bộ nhớ tạm) của cuộc trò chuyện.

```mermaid
flowchart TD
    I["Tin m1 từ HTTP, WebSocket hoặc lịch sử"] --> Q{"Đã có m1 trong cache?"}
    Q -->|Chưa| ADD["Thêm tin, sắp theo seq, hiển thị Chào nhóm"]
    Q -->|Có, cùng dữ liệu| KEEP["Giữ một bản, không hiển thị trùng"]
    Q -->|Có, khác dữ liệu| ERR["Báo xung đột, không ghi đè tin cũ"]
```

Nhóm dùng nội dung rõ. Tạo nhóm hoặc đổi thành viên cũng sinh một tin hệ thống, được lưu và phát theo luồng trên. Tiếp theo, cần giải thích API chọn danh sách người nhận như thế nào.

## Cache thành viên

Để phát `m1`, API cần biết **ai thuộc nhóm lúc tin số 7 được lưu**. Danh sách này được cache theo từng mốc thay đổi thành viên, giúp nhiều tin liên tiếp dùng lại cùng danh sách.

```mermaid
flowchart TD
    M["Tin đã lưu, seq=7"] --> V["PostgreSQL xác định mốc thành viên tại seq=7"]
    V --> Q{"Redis đã có danh sách ở mốc này?"}
    Q -->|Có, hợp lệ| HIT["Dùng danh sách đã cache"]
    Q -->|Chưa có hoặc cache lỗi| DB["Lấy danh sách tại seq=7 từ PostgreSQL"]
    DB --> SAVE["Lưu bản sao vào Redis, hết hạn sau 15 phút"]
    SAVE --> OUT["Phát m1 cho mọi kết nối của những người này"]
    HIT --> OUT
```

Cache chỉ giúp chọn nơi phát sự kiện; quyền gửi/đọc vẫn do PostgreSQL kiểm tra. Nếu C rời nhóm ở tin số 8, C vẫn nhận tin hệ thống số 8, nhưng bị loại khỏi người nhận từ tin số 9. Mỗi mốc có cache riêng nên không dùng danh sách hiện tại để phát lại một tin cũ.

Chọn đúng người nhận chưa đủ: mạng có thể mất response hoặc gửi lại cùng sự kiện. Mã `m1` giải quyết phần đó.

## Retry, pending và dữ liệu client

Nếu A chưa nhận được xác nhận, client giữ tin trong **pending** — bản gửi đang chờ kết quả. Gửi lại phải dùng đúng `m1` và nội dung ban đầu.

```mermaid
sequenceDiagram
    participant A as Trình duyệt A
    participant API as API và PostgreSQL
    A->>API: Gửi m1, Chào nhóm
    API->>API: Lưu m1 với seq=7
    Note over A,API: Phản hồi thất lạc, A chưa biết tin đã được lưu
    A->>API: Gửi lại đúng m1 và cùng nội dung
    API->>API: Tìm thấy tin cũ, giữ nguyên seq=7
    API-->>A: Trả lại m1 đã lưu
    A->>A: Bỏ pending và gộp tin vào cache
```

- Lỗi mạng/timeout/5xx có thể xảy ra sau commit: giữ bản gửi lại. UUID cũ với payload khác bị từ chối `409`.
- Tin nhóm bị từ chối `400/413`: bỏ pending, giữ draft để sửa và gửi tin mới. Tin nhóm được kiểm tra trước khi tạo UUID: sau trim có 1–1000 ký tự Unicode, không NUL.

Gửi lại giải quyết phía A. Còn nếu B offline và không nhận WebSocket, B cần lấy tin từ lịch sử.

## Lịch sử, cache và reconnect

PostgreSQL đã giữ `m1`, nên B có thể lấy bù khi kết nối lại. Cache phía trình duyệt giữ những tin đã tải; nó khác cache danh sách thành viên trong Redis ở phần trước.

```mermaid
sequenceDiagram
    participant B as Trình duyệt B
    participant G as Gateway
    participant API as HTTP API
    B->>G: Kết nối WebSocket lại bằng vé mới
    B->>API: GET /threads để đối chiếu trạng thái
    API-->>B: Cuộc trò chuyện đã có tin số 7
    alt Cache cần lấy bù tin
        B->>API: GET lịch sử, lấy thêm trang nếu cần
        API-->>B: Những tin được phép đọc, gồm m1
        B->>B: Gộp theo mã tin, sắp seq, hiển thị Chào nhóm
    else Cache đã đủ
        B->>B: Dùng dữ liệu đang có
    end
```

Tin thiếu cũng được lấy bù khi client phát hiện khoảng trống trong sequence. Lịch sử dùng cursor `before_seq`, trả trang từ mới đến cũ; client hiển thị từ cũ đến mới. B chỉ đọc các khoảng mình từng ở trong nhóm. Việc lấy bù theo sự kiện hoặc thao tác, không polling.

B đã lấy lại tin. Kết nối đó cũng cung cấp trạng thái online/offline hiện tại; trạng thái đọc của tin được xử lý riêng ở phần sau.

## Read marker, unread và nhiều tab

Khi B đọc đến tin số 7, server lưu **read marker** — số thứ tự đã đánh dấu đọc. **Unread** là số tin của người khác còn sau marker trong lần tham gia nhóm hiện tại.

```mermaid
sequenceDiagram
    participant B as Tab B đang đọc
    participant API as API và PostgreSQL
    participant RT as Redis và gateway
    participant B2 as Tab khác của B
    B->>API: Đánh dấu đã đọc đến seq=7
    API->>API: Kiểm tra quyền, tăng marker, commit
    API->>RT: thread.updated gửi cho tài khoản B
    API-->>B: Marker đã lưu
    RT-->>B2: Thông báo cần tải lại trạng thái
    B2->>API: GET /threads sau khi gộp các thông báo gần nhau
    API-->>B2: Marker và unread mới
```

Marker chỉ tăng; client gửi khi tab đang hiển thị, ở cuối chat và tin đã được render sau sync. Publish thông báo đọc lỗi chỉ được log, marker đã commit vẫn thành công. `thread.updated` không phải tin chat và không tăng sequence.

Đến đây, nhóm đã có đủ luồng lưu, phát, gửi lại, lấy bù và đồng bộ đọc. Với chat 1-1, thêm bước bảo vệ nội dung ngay tại trình duyệt.

## Thu hồi tin nhắn

Khi người gửi thu hồi tin, hệ thống giữ ID và số thứ tự, ghi thay đổi và đưa sự kiện vào outbox. Client dùng cursor của danh sách thay đổi để lấy bù khi kết nối lại.
