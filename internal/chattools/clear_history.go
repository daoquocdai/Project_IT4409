package chattools

import (
	"errors"
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5"
)

func (h Handler) ClearHistory(c *gin.Context) {
	thread, actor, ok := threadActor(c)
	if !ok {
		return
	}
	ctx := c.Request.Context()
	var through int64
	err := pgx.BeginFunc(ctx, h.Pool, func(tx pgx.Tx) error {
		var threadID, lastSeq int64
		// The thread lock establishes a boundary relative to concurrent sends and group changes.
		if err := tx.QueryRow(ctx, `SELECT id,last_seq FROM threads WHERE external_id=$1 FOR UPDATE`, thread).Scan(&threadID, &lastSeq); err != nil {
			return err
		}
		err := tx.QueryRow(ctx, `INSERT INTO thread_clearances(user_id,thread_id,through_seq)
   SELECT u.id,$1,MAX(COALESCE(p.left_seq,$2))
   FROM users u JOIN participants p ON p.user_id=u.id AND p.thread_id=$1
   WHERE u.external_id=$3 AND u.delete_after IS NULL GROUP BY u.id
   ON CONFLICT(user_id,thread_id) DO UPDATE
   SET through_seq=GREATEST(thread_clearances.through_seq,EXCLUDED.through_seq)
   RETURNING through_seq`, threadID, lastSeq, actor).Scan(&through)
		if err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `DELETE FROM thread_preferences WHERE thread_id=$1 AND user_id=(SELECT id FROM users WHERE external_id=$2)`, threadID, actor)
		return err
	})
	if errors.Is(err, pgx.ErrNoRows) {
		c.JSON(http.StatusNotFound, gin.H{"error": "Không tìm thấy cuộc trò chuyện."})
		return
	}
	if err != nil {
		respondError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"cleared_through": through})
}
