package social

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
)

var (
	ErrGroupInvite = errors.New("Chỉ có thể thêm bạn bè hoặc người đã chấp nhận tin nhắn.")
	ErrMissing     = errors.New("Người dùng không tồn tại.")
	ErrBlocked     = errors.New("Bạn đã chặn người dùng này.")
	ErrDeleted     = errors.New("Tài khoản này đã xóa. Bạn không thể nhắn tin.")
	ErrLimit       = errors.New("Bạn đã gửi đủ 5 tin nhắn. Hãy chờ người nhận chấp nhận.")
	ErrAccept      = errors.New("Hãy chấp nhận tin nhắn trước khi trả lời.")
	ErrRequest     = errors.New("Không có lời mời đang chờ.")
)

type pair struct {
	ownBlock, otherBlock, accepted, friends bool
	requester, sender                       int64
	sent                                    int
}

// Every contact transition locks both accounts in the same order, then the pair.
func lockPair(ctx context.Context, tx pgx.Tx, actor, peer int64) (pair, error) {
	var p pair
	if actor == peer {
		return p, ErrMissing
	}
	rows, err := tx.Query(ctx, `SELECT id,delete_after IS NOT NULL FROM users WHERE id IN ($1,$2) ORDER BY id FOR NO KEY UPDATE`, actor, peer)
	if err != nil {
		return p, err
	}
	defer rows.Close()
	count := 0
	for rows.Next() {
		var id int64
		var deleted bool
		if err = rows.Scan(&id, &deleted); err != nil {
			return p, err
		}
		if deleted {
			return p, ErrDeleted
		}
		count++
	}
	if err = rows.Err(); err != nil {
		return p, err
	}
	if count != 2 {
		return p, ErrMissing
	}
	_, err = tx.Exec(ctx, `INSERT INTO contacts(low_id,high_id) VALUES(LEAST($1::bigint,$2::bigint),GREATEST($1,$2)) ON CONFLICT DO NOTHING`, actor, peer)
	if err != nil {
		return p, err
	}
	err = tx.QueryRow(ctx, `SELECT CASE WHEN low_id=$1 THEN low_blocked ELSE high_blocked END,
 CASE WHEN low_id=$1 THEN high_blocked ELSE low_blocked END,accepted,friends,
 COALESCE(friend_sender,0),COALESCE(message_sender,0),sent FROM contacts
 WHERE low_id=LEAST($1::bigint,$2::bigint) AND high_id=GREATEST($1,$2) FOR UPDATE`, actor, peer).Scan(&p.ownBlock, &p.otherBlock, &p.accepted, &p.friends, &p.requester, &p.sender, &p.sent)
	return p, err
}

func (p pair) available() error {
	if p.ownBlock {
		return ErrBlocked
	}
	if p.otherBlock {
		return ErrMissing
	}
	return nil
}

func CheckContact(ctx context.Context, tx pgx.Tx, actor, peer int64) error {
	p, err := lockPair(ctx, tx, actor, peer)
	if err != nil {
		return err
	}
	return p.available()
}

func CheckGroupInvite(ctx context.Context, tx pgx.Tx, actor, peer int64) error {
	p, err := lockPair(ctx, tx, actor, peer)
	if err != nil {
		return err
	}
	if err = p.available(); err != nil {
		return err
	}
	if !p.friends && !p.accepted {
		return ErrGroupInvite
	}
	return nil
}

func ReserveMessage(ctx context.Context, tx pgx.Tx, thread, actor int64) error {
	var peer int64
	err := tx.QueryRow(ctx, `SELECT user_id FROM participants WHERE thread_id=$1 AND user_id<>$2 AND left_seq IS NULL`, thread, actor).Scan(&peer)
	if err != nil {
		return err
	}
	p, err := lockPair(ctx, tx, actor, peer)
	if err != nil {
		return err
	}
	if err = p.available(); err != nil {
		return err
	}
	if p.accepted || p.friends {
		return nil
	}
	if p.sender != 0 && p.sender != actor {
		return ErrAccept
	}
	if p.sent >= 5 {
		return ErrLimit
	}
	_, err = tx.Exec(ctx, `UPDATE contacts SET message_sender=$1,sent=sent+1 WHERE low_id=LEAST($1::bigint,$2::bigint) AND high_id=GREATEST($1,$2)`, actor, peer)
	return err
}

func change(ctx context.Context, tx pgx.Tx, actor, peer int64, action string) error {
	p, err := lockPair(ctx, tx, actor, peer)
	if err != nil {
		return err
	}
	if action != "unblock" && action != "block" {
		if err = p.available(); err != nil {
			return err
		}
	}
	var update string
	switch action {
	case "block", "unblock":
		if action == "block" && p.otherBlock && !p.ownBlock {
			return ErrMissing
		}
		column := "low_blocked"
		if actor > peer {
			column = "high_blocked"
		}
		if action == "block" {
			update = column + "=true,friends=false,friend_sender=NULL"
		} else {
			update = column + "=false"
		}
	case "friend":
		if p.friends || p.requester == actor {
			return nil
		}
		if p.requester != 0 {
			return ErrRequest
		}
		update = "friend_sender=$1"
	case "cancel-friend":
		if p.friends || p.requester != actor {
			return ErrRequest
		}
		update = "friend_sender=NULL"
	case "remove-friend":
		if !p.friends {
			return nil
		}
		update = "friends=false,friend_sender=NULL"
	case "accept-friend":
		if p.friends {
			return nil
		}
		if p.requester != peer {
			return ErrRequest
		}
		update = "friends=true,accepted=true,friend_sender=NULL"
	case "accept-message":
		if p.accepted {
			return nil
		}
		if p.sender != peer {
			return ErrRequest
		}
		update = "accepted=true"
	default:
		return ErrRequest
	}
	_, err = tx.Exec(ctx, "UPDATE contacts SET "+update+" WHERE low_id=LEAST($1::bigint,$2::bigint) AND high_id=GREATEST($1,$2)", actor, peer)
	return err
}
