package chattools

import (
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

func (h Handler) SavedMessages(c *gin.Context) {
	thread, actor, ok := threadActor(c)
	if !ok {
		return
	}
	rows, err := h.Pool.Query(c.Request.Context(), `WITH accessible AS (SELECT mine.user_id,t.id AS thread_id`+actorMembership+`)
 SELECT m.external_id::text,u.external_id::text,m.seq
 FROM accessible mine JOIN saved_messages s ON s.user_id=mine.user_id
 JOIN messages m ON m.id=s.message_id AND m.thread_id=mine.thread_id JOIN users u ON u.id=m.sender_id
 WHERE m.recalled_at IS NULL AND `+historyVisible+` ORDER BY s.saved_at DESC,m.id DESC`, thread, actor)
	if err != nil {
		respondError(c, err)
		return
	}
	items, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (pin, error) {
		var item pin
		err := row.Scan(&item.ID, &item.Sender, &item.Seq)
		return item, err
	})
	if err != nil {
		respondError(c, err)
		return
	}
	if items == nil {
		items = []pin{}
	}
	c.JSON(200, items)
}

func (h Handler) setSavedMessage(save bool) gin.HandlerFunc {
	return func(c *gin.Context) {
		thread, actor, ok := threadActor(c)
		if !ok {
			return
		}
		message, err := uuid.Parse(c.Param("message"))
		if err != nil || message == uuid.Nil {
			c.JSON(400, gin.H{"error": "Tin nhắn không hợp lệ."})
			return
		}
		const visible = `WITH accessible AS (SELECT mine.user_id,t.id AS thread_id` + actorMembership + `),
 visible AS (SELECT mine.user_id,m.id AS message_id FROM accessible mine JOIN messages m ON m.thread_id=mine.thread_id
 WHERE m.external_id=$3 AND m.kind='text' AND m.recalled_at IS NULL AND ` + historyVisible + `)`
		sql := visible + ` INSERT INTO saved_messages(user_id,message_id)
 SELECT user_id,message_id FROM visible ON CONFLICT(user_id,message_id) DO NOTHING`
		if !save {
			sql = visible + ` DELETE FROM saved_messages s USING visible v WHERE s.user_id=v.user_id AND s.message_id=v.message_id`
		}
		if _, err := h.Pool.Exec(c.Request.Context(), sql, thread, actor, message); err != nil {
			respondError(c, err)
			return
		}
		c.Status(204)
	}
}
