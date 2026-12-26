package social

import (
	"bytes"
	"context"
	"errors"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"log"
	"net/http"
	"time"

	"github.com/daoquocdai/chat-api/internal/middleware"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Handler struct {
	Pool           *pgxpool.Pool
	NotifyContacts func(context.Context, string, string)
	NotifyProfile  func(context.Context, string)
}

func WriteError(c *gin.Context, err error) bool {
	status := 0
	switch {
	case errors.Is(err, ErrMissing), errors.Is(err, pgx.ErrNoRows):
		status = 404
	case errors.Is(err, ErrGroupInvite), errors.Is(err, ErrBlocked), errors.Is(err, ErrDeleted):
		status = 403
	case errors.Is(err, ErrLimit), errors.Is(err, ErrAccept), errors.Is(err, ErrRequest):
		status = 409
	default:
		return false
	}
	msg := err.Error()
	if status == 404 {
		msg = ErrMissing.Error()
	}
	c.JSON(status, gin.H{"error": msg})
	return true
}

func fail(c *gin.Context, err error) {
	if WriteError(c, err) {
		return
	}
	log.Printf("social: %v", err)
	c.JSON(500, gin.H{"error": "internal server error"})
}

func (h Handler) Active(c *gin.Context) {
	actor, _ := middleware.AuthenticatedUserID(c)
	var active bool
	err := h.Pool.QueryRow(c.Request.Context(), `SELECT EXISTS(SELECT FROM users WHERE external_id=$1 AND delete_after IS NULL AND auth_version=$2)`, actor, middleware.AuthenticatedVersion(c)).Scan(&active)
	if err != nil {
		fail(c, err)
		c.Abort()
		return
	}
	if !active {
		c.AbortWithStatusJSON(401, gin.H{"error": "unauthorized"})
		return
	}
	return
}

type person struct {
	ID       string `json:"id"`
	Username string `json:"username"`
	Avatar   string `json:"avatar"`
	Contact  string `json:"contact"`
	Inbox    string `json:"inbox"`
	Sent     int    `json:"sent"`
}

func (h Handler) Directory(c *gin.Context) {
	actor, _ := middleware.AuthenticatedUserID(c)
	rows, err := h.Pool.Query(c.Request.Context(), `SELECT u.external_id::text,
 CASE WHEN u.delete_after IS NOT NULL THEN 'Tài khoản đã xóa' WHEN flags.other_block THEN 'Người dùng không tồn tại' ELSE u.username END,
 CASE WHEN u.delete_after IS NULL AND NOT flags.other_block THEN COALESCE(u.avatar_version::text,'') ELSE '' END,
 CASE WHEN u.delete_after IS NOT NULL THEN 'deleted' WHEN flags.own_block THEN 'blocked' WHEN flags.other_block THEN 'missing'
 WHEN r.friends THEN 'friends' WHEN r.friend_sender=me.id THEN 'outgoing' WHEN r.friend_sender=u.id THEN 'incoming' ELSE 'none' END,
 CASE WHEN r.accepted OR r.friends THEN 'accepted' WHEN r.message_sender=me.id THEN 'outgoing' WHEN r.message_sender=u.id THEN 'incoming' ELSE 'none' END,
 COALESCE(r.sent,0)
 FROM users me CROSS JOIN users u LEFT JOIN contacts r ON r.low_id=LEAST(me.id,u.id) AND r.high_id=GREATEST(me.id,u.id)
 CROSS JOIN LATERAL (SELECT COALESCE(CASE WHEN r.low_id=me.id THEN r.low_blocked ELSE r.high_blocked END,false) own_block,
 COALESCE(CASE WHEN r.low_id=me.id THEN r.high_blocked ELSE r.low_blocked END,false) other_block) flags
 WHERE me.external_id=$1 AND ((u.delete_after IS NULL AND NOT flags.other_block) OR EXISTS
 (SELECT FROM participants a JOIN participants b USING(thread_id) JOIN threads t ON t.id=a.thread_id WHERE a.user_id=me.id AND b.user_id=u.id AND t.kind='direct'))
 ORDER BY u.username,u.id`, actor)
	if err != nil {
		fail(c, err)
		return
	}
	defer rows.Close()
	people := []person{}
	for rows.Next() {
		var p person
		if err = rows.Scan(&p.ID, &p.Username, &p.Avatar, &p.Contact, &p.Inbox, &p.Sent); err != nil {
			fail(c, err)
			return
		}
		people = append(people, p)
	}
	if err = rows.Err(); err != nil {
		fail(c, err)
		return
	}
	c.Header("Cache-Control", "no-store")
	c.JSON(200, people)
}

func (h Handler) Change(c *gin.Context) {
	actor, _ := middleware.AuthenticatedUserID(c)
	id, err := uuid.Parse(c.Param("peer"))
	if err != nil {
		fail(c, ErrMissing)
		return
	}
	ctx := c.Request.Context()
	err = pgx.BeginFunc(ctx, h.Pool, func(tx pgx.Tx) error {
		var a, b int64
		err := tx.QueryRow(ctx, `SELECT me.id,u.id FROM users me CROSS JOIN users u WHERE me.external_id=$1 AND u.external_id=$2`, actor, id.String()).Scan(&a, &b)
		if err != nil {
			return err
		}
		return change(ctx, tx, a, b, c.Param("action"))
	})
	if err != nil {
		fail(c, err)
		return
	}
	if h.NotifyContacts != nil {
		h.NotifyContacts(ctx, actor, id.String())
	}
	c.Status(204)
}

// ReadAvatar validates a bounded JPEG or PNG upload.
func ReadAvatar(c *gin.Context) ([]byte, bool) {
	const maxBytes = 2 << 20
	data, err := io.ReadAll(http.MaxBytesReader(c.Writer, c.Request.Body, maxBytes))
	if err != nil {
		c.JSON(413, gin.H{"error": "Ảnh tối đa 2 MB."})
		return nil, false
	}
	cfg, format, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || (format != "jpeg" && format != "png") || cfg.Width > 4096 || cfg.Height > 4096 {
		c.JSON(400, gin.H{"error": "Chọn ảnh PNG hoặc JPEG tối đa 4096 × 4096."})
		return nil, false
	}
	if _, _, err = image.Decode(bytes.NewReader(data)); err != nil {
		c.JSON(400, gin.H{"error": "Ảnh không hợp lệ."})
		return nil, false
	}
	return data, true
}

func (h Handler) Upload(c *gin.Context) {
	data, ok := ReadAvatar(c)
	if !ok {
		return
	}
	actor, _ := middleware.AuthenticatedUserID(c)
	result, err := h.Pool.Exec(c.Request.Context(), `UPDATE users SET avatar=$2,avatar_version=gen_random_uuid() WHERE external_id=$1 AND delete_after IS NULL`, actor, data)
	if err != nil {
		fail(c, err)
		return
	}
	if result.RowsAffected() == 0 {
		c.JSON(http.StatusNotFound, gin.H{"error": "account unavailable"})
		return
	}
	if h.NotifyProfile != nil {
		h.NotifyProfile(c.Request.Context(), actor)
	}
	c.Status(204)
}

func (h Handler) Avatar(c *gin.Context) {
	id, err := uuid.Parse(c.Param("version"))
	if err != nil {
		c.Status(404)
		return
	}
	var data []byte
	actor, _ := middleware.AuthenticatedUserID(c)
	err = h.Pool.QueryRow(c.Request.Context(), `SELECT u.avatar FROM users u CROSS JOIN users me WHERE u.avatar_version=$1 AND me.external_id=$2 AND u.delete_after IS NULL AND NOT EXISTS(
 SELECT FROM contacts WHERE low_id=LEAST(u.id,me.id) AND high_id=GREATEST(u.id,me.id) AND CASE WHEN low_id=u.id THEN low_blocked ELSE high_blocked END)`, id.String(), actor).Scan(&data)
	if err != nil {
		fail(c, err)
		return
	}
	c.Header("X-Content-Type-Options", "nosniff")
	c.Header("Cache-Control", "private, no-cache")
	c.Data(200, http.DetectContentType(data), data)
}

func (h Handler) Delete(c *gin.Context) {
	actor, _ := middleware.AuthenticatedUserID(c)
	var deadline time.Time
	err := h.Pool.QueryRow(c.Request.Context(), `UPDATE users SET delete_after=COALESCE(delete_after,now()+interval '30 days') WHERE external_id=$1 RETURNING delete_after`, actor).Scan(&deadline)
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(200, gin.H{"delete_after": deadline})
}

func (h Handler) Cleanup(ctx context.Context) {
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	for {
		_, err := h.Pool.Exec(ctx, `WITH expired AS (
 UPDATE users SET erased=true,username=' deleted '||external_id::text,auth_credential_hash='!',account_vault='{}',kdf='{}',public_bundle='{}',wrapped_vault_key=NULL,avatar=NULL,avatar_version=NULL,email=NULL,email_verified_at=NULL
 WHERE NOT erased AND delete_after<=now() RETURNING id),
 keys AS (DELETE FROM prekeys WHERE user_id IN (SELECT id FROM expired)),
 backups AS (DELETE FROM e2ee_epoch_backups WHERE user_id IN (SELECT id FROM expired)),
 nicknames AS (UPDATE participants SET nickname='' WHERE nickname<>'' AND user_id IN (SELECT id FROM expired))
 DELETE FROM contacts WHERE low_id IN (SELECT id FROM expired) OR high_id IN (SELECT id FROM expired)`)
		if err != nil && ctx.Err() == nil {
			log.Printf("erase expired accounts: %v", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}
