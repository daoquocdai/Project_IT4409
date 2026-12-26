package chattools

import (
	"context"
	"errors"
	"log"
	"strconv"
	"time"

	"github.com/daoquocdai/chat-api/internal/middleware"
	messagemodel "github.com/daoquocdai/chat-api/internal/module/message/model"
	"github.com/daoquocdai/chat-api/internal/social"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
)

type Handler struct {
	Pool            *pgxpool.Pool
	PublishActivity func(context.Context, messagemodel.Message) error
	TypingRedis     redis.Cmdable
	TypingStream    string
}

var errPinLimit = errors.New("Mỗi cuộc trò chuyện có thể ghim tối đa 10 tin.")

func respondError(c *gin.Context, err error) {
	if social.WriteError(c, err) {
		return
	}
	if errors.Is(err, errPinLimit) {
		c.JSON(409, gin.H{"error": err.Error()})
		return
	}
	log.Printf("chat tools: %v", err)
	c.JSON(500, gin.H{"error": "Không thể xử lý thao tác."})
}

func (h Handler) Register(r *gin.RouterGroup) {
	r.PUT("/threads/:id/group/name", h.RenameGroup)
	r.PUT("/threads/:id/group/avatar", h.UpdateGroupAvatar)
	r.DELETE("/threads/:id/group/avatar", h.RemoveGroupAvatar)
	r.GET("/group-avatars/:version", h.GroupAvatar)
	r.PUT("/threads/:id/members/:user_id/nickname", h.UpdateNickname)
	r.GET("/calls/history", h.CallHistory)
	r.GET("/threads/:id/interactions", h.Interactions)
	r.PUT("/threads/:id/received", h.Received)
	r.PUT("/threads/:id/messages/:message/reaction", h.React)
	r.PUT("/threads/:id/messages/:message/text", h.Edit)
	r.GET("/threads/:id/pins", h.Pins)
	r.PUT("/threads/:id/pins/:message", h.setPin(true))
	r.DELETE("/threads/:id/pins/:message", h.setPin(false))
	r.GET("/threads/:id/saved", h.SavedMessages)
	r.PUT("/threads/:id/saved/:message", h.setSavedMessage(true))
	r.DELETE("/threads/:id/saved/:message", h.setSavedMessage(false))
	r.GET("/threads/:id/activity", h.Activity)
	r.PUT("/threads/:id/mute", h.Mute)
	r.PUT("/threads/:id/preferences", h.ThreadPreference)
	r.DELETE("/threads/:id/history", h.ClearHistory)
	r.GET("/chat/notifications", h.Notifications)
	if h.TypingRedis != nil {
		r.POST("/threads/:id/typing", h.Typing)
	}
}

func threadActor(c *gin.Context) (uuid.UUID, string, bool) {
	id, err := uuid.Parse(c.Param("id"))
	if err != nil || id == uuid.Nil {
		c.JSON(400, gin.H{"error": "Cuộc trò chuyện không hợp lệ."})
		return uuid.Nil, "", false
	}
	actor, _ := middleware.AuthenticatedUserID(c)
	return id, actor, true
}

const actorMembership = ` FROM participants mine JOIN users me ON me.id=mine.user_id
 JOIN threads t ON t.id=mine.thread_id
 WHERE t.external_id=$1 AND me.external_id=$2 AND mine.left_seq IS NULL`

const historyVisible = `EXISTS(SELECT 1 FROM participants p
 WHERE p.thread_id=m.thread_id AND p.user_id=mine.user_id AND p.joined_seq<=m.seq
 AND (p.left_seq IS NULL OR p.left_seq>=m.seq))
 AND NOT EXISTS (SELECT 1 FROM thread_clearances c WHERE c.thread_id=m.thread_id AND c.user_id=mine.user_id AND c.through_seq>=m.seq)`

type pin struct {
	ID     string `json:"id"`
	Sender string `json:"sender_id"`
	Seq    int64  `json:"seq"`
}

func (h Handler) Pins(c *gin.Context) {
	thread, actor, ok := threadActor(c)
	if !ok {
		return
	}
	ctx := c.Request.Context()
	rows, err := h.Pool.Query(ctx, `WITH accessible AS (SELECT mine.user_id,t.id AS thread_id`+actorMembership+`)
 SELECT m.external_id::text,u.external_id::text,m.seq
 FROM accessible mine JOIN messages m ON m.thread_id=mine.thread_id
 JOIN pinned_messages pin ON pin.message_id=m.id JOIN users u ON u.id=m.sender_id
 WHERE m.recalled_at IS NULL AND `+historyVisible+` ORDER BY pin.pinned_at DESC, pin.message_id DESC LIMIT 10`, thread, actor)
	if err != nil {
		respondError(c, err)
		return
	}
	defer rows.Close()
	items := []pin{}
	for rows.Next() {
		var p pin
		if err = rows.Scan(&p.ID, &p.Sender, &p.Seq); err != nil {
			respondError(c, err)
			return
		}
		items = append(items, p)
	}
	if err = rows.Err(); err != nil {
		respondError(c, err)
		return
	}
	c.JSON(200, items)
}

func (h Handler) setPin(add bool) gin.HandlerFunc {
	return func(c *gin.Context) {
		thread, actor, ok := threadActor(c)
		if !ok {
			return
		}
		msg, err := uuid.Parse(c.Param("message"))
		if err != nil || msg == uuid.Nil {
			c.JSON(400, gin.H{"error": "Tin nhắn không hợp lệ."})
			return
		}
		ctx := c.Request.Context()
		forbidden := errors.New("Chỉ quản trị viên mới có thể ghim tin trong nhóm.")
		err = pgx.BeginFunc(ctx, h.Pool, func(tx pgx.Tx) error {
			var actorID, threadID int64
			var role, kind string
			err := tx.QueryRow(ctx, `SELECT mine.user_id,t.id,mine.role,t.kind`+actorMembership+` FOR UPDATE OF t`, thread, actor).Scan(&actorID, &threadID, &role, &kind)
			if err != nil {
				return err
			}
			// Membership may have changed while waiting for the thread lock.
			if err = tx.QueryRow(ctx, `SELECT role FROM participants WHERE thread_id=$1 AND user_id=$2 AND left_seq IS NULL`, threadID, actorID).Scan(&role); err != nil {
				return err
			}
			if kind == "group" && role != "admin" {
				return forbidden
			}
			if kind == "direct" {
				var peer int64
				if err = tx.QueryRow(ctx, `SELECT user_id FROM participants WHERE thread_id=$1 AND user_id<>$2 AND left_seq IS NULL`, threadID, actorID).Scan(&peer); err != nil {
					return err
				}
				if err = social.CheckContact(ctx, tx, actorID, peer); err != nil {
					return err
				}
			}
			var id int64
			err = tx.QueryRow(ctx, `SELECT m.id FROM messages m JOIN participants mine ON mine.thread_id=m.thread_id AND mine.user_id=$3 AND mine.left_seq IS NULL
     WHERE m.thread_id=$1 AND m.external_id=$2 AND m.kind='text' AND `+historyVisible, threadID, msg, actorID).Scan(&id)
			if err != nil {
				return err
			}
			if !add {
				_, err = tx.Exec(ctx, `DELETE FROM pinned_messages WHERE message_id=$1`, id)
				return err
			}
			var allowed bool
			err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT FROM messages WHERE id=$1 AND recalled_at IS NULL)`, id).Scan(&allowed)
			if err != nil {
				return err
			}
			if !allowed {
				return pgx.ErrNoRows
			}
			var full bool
			err = tx.QueryRow(ctx, `SELECT COUNT(*)>=10 AND NOT COALESCE(BOOL_OR(p.message_id=$2),false)
    FROM pinned_messages p JOIN messages m ON m.id=p.message_id WHERE m.thread_id=$1 AND m.recalled_at IS NULL`, threadID, id).Scan(&full)
			if err != nil {
				return err
			}
			if full {
				return errPinLimit
			}
			_, err = tx.Exec(ctx, `INSERT INTO pinned_messages(message_id) VALUES($1) ON CONFLICT DO NOTHING`, id)
			return err
		})
		if errors.Is(err, forbidden) {
			c.JSON(403, gin.H{"error": err.Error()})
			return
		}
		if err != nil {
			respondError(c, err)
			return
		}
		c.Status(204)
	}
}

func (h Handler) Mute(c *gin.Context) {
	thread, actor, ok := threadActor(c)
	if !ok {
		return
	}
	var body struct {
		Muted   *bool `json:"muted"`
		Minutes *int  `json:"minutes"`
	}
	if c.ShouldBindJSON(&body) != nil || body.Muted == nil {
		c.JSON(400, gin.H{"error": "Trạng thái tắt tiếng không hợp lệ."})
		return
	}
	var minutes *int
	if body.Minutes != nil {
		if !*body.Muted || (*body.Minutes != 30 && *body.Minutes != 60 && *body.Minutes != 480) {
			c.JSON(400, gin.H{"error": "Thời gian tắt thông báo không hợp lệ."})
			return
		}
		minutes = body.Minutes
	}
	ctx := c.Request.Context()
	var userID, threadID int64
	if err := h.Pool.QueryRow(ctx, `SELECT mine.user_id,t.id`+actorMembership, thread, actor).Scan(&userID, &threadID); err != nil {
		respondError(c, err)
		return
	}
	var err error
	if *body.Muted {
		_, err = h.Pool.Exec(ctx, `INSERT INTO muted_threads(user_id,thread_id,muted_until)
		VALUES($1,$2, now()+make_interval(mins=>$3::integer))
		ON CONFLICT(user_id,thread_id) DO UPDATE SET muted_until=EXCLUDED.muted_until`, userID, threadID, minutes)
	} else {
		_, err = h.Pool.Exec(ctx, `DELETE FROM muted_threads WHERE user_id=$1 AND thread_id=$2`, userID, threadID)
	}
	if err != nil {
		respondError(c, err)
		return
	}
	c.Status(204)
}

type activity struct {
	Text string    `json:"text"`
	Seq  int64     `json:"seq"`
	At   time.Time `json:"at"`
}

func (h Handler) Activity(c *gin.Context) {
	thread, actor, ok := threadActor(c)
	if !ok {
		return
	}
	before := int64(0)
	if cursor := c.Query("before"); cursor != "" {
		var err error
		before, err = strconv.ParseInt(cursor, 10, 64)
		if err != nil || before < 1 {
			c.JSON(400, gin.H{"error": "Mốc nhật ký không hợp lệ."})
			return
		}
	}
	rows, err := h.Pool.Query(c.Request.Context(), `WITH accessible AS (SELECT mine.user_id,t.id AS thread_id`+actorMembership+` AND t.kind='group')
 SELECT m.content,m.seq,m.created_at FROM accessible mine JOIN messages m ON m.thread_id=mine.thread_id
 WHERE m.kind='system' AND NOT (m.metadata ? 'group_call_id') AND m.recalled_at IS NULL
 AND ($3::bigint=0 OR m.seq<$3) AND `+historyVisible+` ORDER BY m.seq DESC LIMIT 31`, thread, actor, before)
	if err != nil {
		respondError(c, err)
		return
	}
	defer rows.Close()
	items := []activity{}
	for rows.Next() {
		var a activity
		if err = rows.Scan(&a.Text, &a.Seq, &a.At); err != nil {
			respondError(c, err)
			return
		}
		items = append(items, a)
	}
	if err = rows.Err(); err != nil {
		respondError(c, err)
		return
	}
	var next int64
	if len(items) > 30 {
		items = items[:30]
		next = items[29].Seq
	}
	c.JSON(200, gin.H{"items": items, "next": next})
}

type mention struct {
	Thread     string    `json:"thread_id"`
	ThreadName string    `json:"thread_name"`
	Sender     string    `json:"sender_id"`
	Seq        int64     `json:"seq"`
	At         time.Time `json:"at"`
}
type notifications struct {
	Preferences []threadPreference   `json:"preferences"`
	Cleared     map[string]int64     `json:"cleared"`
	MuteUntil   map[string]time.Time `json:"mute_until"`
	Muted       []string             `json:"muted"`
	Mentions    []mention            `json:"mentions"`
}

func (h Handler) Notifications(c *gin.Context) {
	actor, _ := middleware.AuthenticatedUserID(c)
	out, err := h.notifications(c.Request.Context(), actor)
	if err != nil {
		respondError(c, err)
		return
	}
	c.Header("Cache-Control", "no-store")
	c.JSON(200, out)
}

func (h Handler) notifications(ctx context.Context, actor string) (notifications, error) {
	out := notifications{Preferences: []threadPreference{}, Muted: []string{}, Mentions: []mention{}, Cleared: map[string]int64{}, MuteUntil: map[string]time.Time{}}
	rows, err := h.Pool.Query(ctx, `SELECT t.external_id::text,q.muted_until FROM muted_threads q JOIN users u ON u.id=q.user_id JOIN threads t ON t.id=q.thread_id WHERE u.external_id=$1 AND (q.muted_until IS NULL OR q.muted_until>now())`, actor)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var id string
		var until *time.Time
		if err = rows.Scan(&id, &until); err != nil {
			rows.Close()
			return out, err
		}
		out.Muted = append(out.Muted, id)
		if until != nil {
			out.MuteUntil[id] = *until
		}
	}
	rows.Close()
	if err = rows.Err(); err != nil {
		return out, err
	}
	rows, err = h.Pool.Query(ctx, `SELECT t.external_id::text,c.through_seq FROM thread_clearances c JOIN threads t ON t.id=c.thread_id JOIN users u ON u.id=c.user_id WHERE u.external_id=$1`, actor)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var id string
		var seq int64
		if err = rows.Scan(&id, &seq); err != nil {
			rows.Close()
			return out, err
		}
		out.Cleared[id] = seq
	}
	rows.Close()
	if err = rows.Err(); err != nil {
		return out, err
	}
	rows, err = h.Pool.Query(ctx, `SELECT t.external_id::text,p.pinned_at,p.archived_at IS NOT NULL,p.color
 FROM thread_preferences p JOIN threads t ON t.id=p.thread_id JOIN users u ON u.id=p.user_id
 WHERE u.external_id=$1 AND (p.pinned_at IS NOT NULL OR p.archived_at IS NOT NULL OR p.color<>'blue') ORDER BY t.external_id`, actor)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var pref threadPreference
		if err = rows.Scan(&pref.ID, &pref.PinnedAt, &pref.Archived, &pref.Color); err != nil {
			rows.Close()
			return out, err
		}
		out.Preferences = append(out.Preferences, pref)
	}
	rows.Close()
	if err = rows.Err(); err != nil {
		return out, err
	}
	rows, err = h.Pool.Query(ctx, `SELECT t.external_id::text,t.name,sender.external_id::text,m.seq,m.created_at
 FROM users me JOIN participants p ON p.user_id=me.id AND p.left_seq IS NULL
 JOIN threads t ON t.id=p.thread_id AND t.kind='group'
 JOIN messages m ON m.thread_id=t.id AND m.seq>p.last_read_seq AND m.seq>=p.joined_seq AND m.sender_id<>me.id
 JOIN users sender ON sender.id=m.sender_id
 WHERE me.external_id=$1 AND m.kind='text' AND m.content_format='plaintext' AND m.recalled_at IS NULL
 AND strpos(lower(m.content),'@{' || lower(me.username) || '}')>0
 AND NOT EXISTS(SELECT 1 FROM muted_threads q WHERE q.user_id=me.id AND q.thread_id=t.id AND (q.muted_until IS NULL OR q.muted_until>now()))
 AND NOT EXISTS(SELECT 1 FROM thread_clearances c WHERE c.user_id=me.id AND c.thread_id=t.id AND c.through_seq>=m.seq)
 ORDER BY m.created_at DESC,m.id DESC LIMIT 50`, actor)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var m mention
		if err = rows.Scan(&m.Thread, &m.ThreadName, &m.Sender, &m.Seq, &m.At); err != nil {
			return out, err
		}
		out.Mentions = append(out.Mentions, m)
	}
	return out, rows.Err()
}
