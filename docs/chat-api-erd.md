# Dữ liệu hội thoại và tin nhắn

- `threads.kind` là direct/group; direct có `name=NULL`, group có tên không rỗng sau trim. `last_seq>=0`. Schema hiện tại không có `encryption_mode`, cột cặp direct hoặc unique index cho cặp user.

- Participant có unique `(thread_id,user_id,joined_seq)` và partial unique `(thread_id,user_id) WHERE left_seq IS NULL`; tối đa một membership đang hoạt động. Role là admin/member; `joined_seq>=1`, `last_read_seq>=joined_seq-1`, `left_seq>=joined_seq-1` nếu có. `left_seq` và `left_at` cùng NULL hoặc cùng có giá trị; marker của membership đã kết thúc không vượt `left_seq`.

- Message có `seq>=1`, unique `(thread_id,seq)`, kind text/system và format plaintext/e2ee_v2. Plaintext bắt buộc `epoch_id=NULL`; E2EE bắt buộc có epoch. Index `(thread_id,seq DESC)` phục vụ cursor lịch sử.

`CreateOrGetDirect` khóa hai user theo ID tăng dần rồi tra participants, chống trùng cặp trong đường ghi này. Gửi tin và thay đổi membership khóa thread, tăng sequence và commit cùng transaction. `MarkRead` dùng `GREATEST` và kiểm tra `joined_seq-1 <= N <= threads.last_seq`; tính monotonic và trần `threads.last_seq` không phải CHECK độc lập trong database.
