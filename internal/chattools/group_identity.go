package chattools

import (
	"context"
	"errors"
	"log"
	"net/http"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/daoquocdai/chat-api/internal/database/sqlc"
	"github.com/daoquocdai/chat-api/internal/middleware"
	messagemodel "github.com/daoquocdai/chat-api/internal/module/message/model"
	threadrepo "github.com/daoquocdai/chat-api/internal/module/thread/repository"
	"github.com/daoquocdai/chat-api/internal/social"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

var errGroupAdmin = errors.New("Chỉ quản trị viên mới có quyền thực hiện thao tác này.")

type groupEditor struct {
	ThreadID int64
	UserID   int64
	Username string
	Role     string
}

func (h Handler) updateGroup(c *gin.Context, apply func(context.Context, pgx.Tx, groupEditor) (string, error)) {
	thread, actor, ok := threadActor(c)
	if !ok {
		return
	}
	ctx := c.Request.Context()
	var activity messagemodel.Message
	err := pgx.BeginFunc(ctx, h.Pool, func(tx pgx.Tx) error {
		q := sqlc.New(tx)
		group, err := q.LockThreadByExternalID(ctx, pgtype.UUID{Bytes: thread, Valid: true})
		if err != nil {
			return err
		}
		if group.Kind != "group" {
			return pgx.ErrNoRows
		}
		editor := groupEditor{ThreadID: group.ID}
		err = tx.QueryRow(ctx, `SELECT p.user_id,u.username,p.role
   FROM participants p JOIN users u ON u.id=p.user_id
   WHERE p.thread_id=$1 AND u.external_id=$2 AND p.left_seq IS NULL AND u.delete_after IS NULL`, group.ID, actor).Scan(&editor.UserID, &editor.Username, &editor.Role)
		if err != nil {
			return err
		}
		text, err := apply(ctx, tx, editor)
		if err != nil || text == "" {
			return err
		}
		activity, err = threadrepo.RecordGroupActivity(ctx, q, group.ID, editor.UserID, editor.Username+" "+text)
		return err
	})
	if errors.Is(err, errGroupAdmin) {
		c.JSON(http.StatusForbidden, gin.H{"error": err.Error()})
		return
	}
	if errors.Is(err, pgx.ErrNoRows) {
		c.JSON(http.StatusNotFound, gin.H{"error": "Không tìm thấy nhóm hoặc thành viên."})
		return
	}
	if err != nil {
		respondError(c, err)
		return
	}
	if activity.ID != 0 && h.PublishActivity != nil {
		// The update and its activity are already committed. Normal history sync can recover a delayed event.
		if err = h.PublishActivity(ctx, activity); err != nil {
			log.Printf("publish group identity activity: %v", err)
		}
	}
	c.Status(http.StatusNoContent)
}

func groupLabel(c *gin.Context, field string, limit int, allowEmpty bool) (string, bool) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4096)
	var body map[string]string
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(400, gin.H{"error": "Thông tin không hợp lệ."})
		return "", false
	}
	value, found := body[field]
	value = strings.TrimSpace(value)
	if !found || (!allowEmpty && value == "") || utf8.RuneCountInString(value) > limit || strings.ContainsFunc(value, unicode.IsControl) {
		c.JSON(400, gin.H{"error": "Tên không hợp lệ hoặc vượt quá độ dài cho phép."})
		return "", false
	}
	return value, true
}

func (h Handler) RenameGroup(c *gin.Context) {
	name, ok := groupLabel(c, "name", 100, false)
	if !ok {
		return
	}
	h.updateGroup(c, func(ctx context.Context, tx pgx.Tx, editor groupEditor) (string, error) {
		if editor.Role != "admin" {
			return "", errGroupAdmin
		}
		result, err := tx.Exec(ctx, `UPDATE threads SET name=$2 WHERE id=$1 AND name IS DISTINCT FROM $2`, editor.ThreadID, name)
		if err != nil || result.RowsAffected() == 0 {
			return "", err
		}
		return "đã đổi tên nhóm thành “" + name + "”", nil
	})
}

func (h Handler) UpdateGroupAvatar(c *gin.Context) {
	data, ok := social.ReadAvatar(c)
	if !ok {
		return
	}
	h.setGroupAvatar(c, data)
}

func (h Handler) RemoveGroupAvatar(c *gin.Context) { h.setGroupAvatar(c, nil) }

func (h Handler) setGroupAvatar(c *gin.Context, data []byte) {
	h.updateGroup(c, func(ctx context.Context, tx pgx.Tx, editor groupEditor) (string, error) {
		if editor.Role != "admin" {
			return "", errGroupAdmin
		}
		result, err := tx.Exec(ctx, `UPDATE threads SET avatar=$2::bytea,
   avatar_version=CASE WHEN $2::bytea IS NULL THEN NULL ELSE gen_random_uuid() END
   WHERE id=$1 AND avatar IS DISTINCT FROM $2::bytea`, editor.ThreadID, data)
		if err != nil || result.RowsAffected() == 0 {
			return "", err
		}
		if data == nil {
			return "đã xóa ảnh đại diện nhóm", nil
		}
		return "đã đổi ảnh đại diện nhóm", nil
	})
}

func (h Handler) GroupAvatar(c *gin.Context) {
	version, err := uuid.Parse(c.Param("version"))
	if err != nil || version == uuid.Nil {
		c.Status(404)
		return
	}
	actor, _ := middleware.AuthenticatedUserID(c)
	var data []byte
	err = h.Pool.QueryRow(c.Request.Context(), `SELECT t.avatar FROM threads t
  JOIN participants p ON p.thread_id=t.id AND p.left_seq IS NULL
  JOIN users u ON u.id=p.user_id
  WHERE t.avatar_version=$1 AND t.kind='group' AND u.external_id=$2 AND u.delete_after IS NULL`, version, actor).Scan(&data)
	if errors.Is(err, pgx.ErrNoRows) {
		c.Status(404)
		return
	}
	if err != nil {
		respondError(c, err)
		return
	}
	c.Header("X-Content-Type-Options", "nosniff")
	c.Header("Cache-Control", "private, no-store")
	c.Data(http.StatusOK, http.DetectContentType(data), data)
}

func (h Handler) UpdateNickname(c *gin.Context) {
	target, err := uuid.Parse(c.Param("user_id"))
	if err != nil || target == uuid.Nil {
		c.JSON(400, gin.H{"error": "Thành viên không hợp lệ."})
		return
	}
	nickname, ok := groupLabel(c, "nickname", 50, true)
	if !ok {
		return
	}
	h.updateGroup(c, func(ctx context.Context, tx pgx.Tx, editor groupEditor) (string, error) {
		var participantID, userID int64
		var username string
		err := tx.QueryRow(ctx, `SELECT p.id,p.user_id,u.username FROM participants p JOIN users u ON u.id=p.user_id
   WHERE p.thread_id=$1 AND u.external_id=$2 AND p.left_seq IS NULL AND u.delete_after IS NULL`, editor.ThreadID, target).Scan(&participantID, &userID, &username)
		if err != nil {
			return "", err
		}
		if userID != editor.UserID && editor.Role != "admin" {
			return "", errGroupAdmin
		}
		result, err := tx.Exec(ctx, `UPDATE participants SET nickname=$2 WHERE id=$1 AND nickname IS DISTINCT FROM $2`, participantID, nickname)
		if err != nil || result.RowsAffected() == 0 {
			return "", err
		}
		if userID == editor.UserID {
			if nickname == "" {
				return "đã xóa biệt danh của mình", nil
			}
			return "đã cập nhật biệt danh của mình", nil
		}
		if nickname == "" {
			return "đã xóa biệt danh của " + username, nil
		}
		return "đã cập nhật biệt danh cho " + username, nil
	})
}
