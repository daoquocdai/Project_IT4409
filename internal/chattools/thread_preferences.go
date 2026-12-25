package chattools

import (
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
)

type threadPreference struct {
	ID       string     `json:"thread_id"`
	PinnedAt *time.Time `json:"pinned_at"`
	Archived bool       `json:"archived"`
	Color    string     `json:"color"`
}

func (h Handler) ThreadPreference(c *gin.Context) {
	thread, actor, ok := threadActor(c)
	if !ok {
		return
	}
	var body struct {
		Pinned   *bool `json:"pinned"`
		Archived *bool `json:"archived"`
		Color    string `json:"color"`
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4096)
	if c.ShouldBindJSON(&body) != nil {
		c.JSON(400, gin.H{"error": "Tùy chọn đoạn chat không hợp lệ."})
		return
	}
	if body.Color != "" && body.Pinned == nil && body.Archived == nil {
		h.setThreadColor(c, thread.String(), actor, body.Color)
		return
	}
	if body.Color != "" || (body.Pinned == nil) == (body.Archived == nil) {
		c.JSON(400, gin.H{"error": "Chọn một tùy chọn đoạn chat."})
		return
	}
	// A named column is chosen from these two fixed alternatives.
	column, enabled := "pinned_at", body.Pinned
	if body.Archived != nil {
		column, enabled = "archived_at", body.Archived
	}
	var pref threadPreference
	err := h.Pool.QueryRow(c.Request.Context(), `INSERT INTO thread_preferences(user_id,thread_id,`+column+`)
 SELECT u.id,t.id,CASE WHEN $3::boolean THEN now() END
 FROM users u CROSS JOIN threads t WHERE t.external_id=$1 AND u.external_id=$2 AND u.delete_after IS NULL
 AND EXISTS(SELECT FROM participants p WHERE p.thread_id=t.id AND p.user_id=u.id)
 AND t.last_seq>COALESCE((SELECT through_seq FROM thread_clearances d WHERE d.thread_id=t.id AND d.user_id=u.id),-1)
 ON CONFLICT(user_id,thread_id) DO UPDATE SET `+column+`=CASE WHEN $3::boolean THEN COALESCE(thread_preferences.`+column+`,now()) END
 RETURNING $1::uuid::text,pinned_at,archived_at IS NOT NULL,color`, thread, actor, *enabled).Scan(&pref.ID, &pref.PinnedAt, &pref.Archived, &pref.Color)
	if err != nil {
		respondError(c, err)
		return
	}
	c.JSON(200, pref)
}

func (h Handler) setThreadColor(c *gin.Context, thread, actor, color string) {
	switch color {
	case "blue", "violet", "teal", "rose", "slate":
	default:
		c.JSON(400, gin.H{"error": "Màu đoạn chat không hợp lệ."})
		return
	}
	var pref threadPreference
	err := h.Pool.QueryRow(c.Request.Context(), `INSERT INTO thread_preferences(user_id,thread_id,color)
 SELECT mine.user_id,t.id,$3`+actorMembership+`
 ON CONFLICT(user_id,thread_id) DO UPDATE SET color=EXCLUDED.color
 RETURNING $1::uuid::text,pinned_at,archived_at IS NOT NULL,color`, thread, actor, color).
		Scan(&pref.ID, &pref.PinnedAt, &pref.Archived, &pref.Color)
	if err != nil {
		respondError(c, err)
		return
	}
	c.JSON(200, pref)
}
