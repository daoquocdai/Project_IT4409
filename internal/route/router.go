package route

import (
	"net/http"

	"github.com/gin-gonic/gin"
)

type UserHandler interface {
	Register(c *gin.Context)
	Login(c *gin.Context)
	AuthParams(c *gin.Context)
	List(c *gin.Context)
}

type ThreadHandler interface {
	ManageGroup(c *gin.Context)
	CreateOrGetDirect(c *gin.Context)
	List(c *gin.Context)
	MarkRead(c *gin.Context)
	CreateGroup(c *gin.Context)
	Members(c *gin.Context)
	AddMember(c *gin.Context)
	RemoveMember(c *gin.Context)
	Leave(c *gin.Context)
}

type MessageHandler interface {
	Send(c *gin.Context)
	List(c *gin.Context)
	Recall(c *gin.Context)
	Changes(c *gin.Context)
}

type WSTicketHandler interface {
	Issue(c *gin.Context)
}

type E2EEHandler interface {
	Account(c *gin.Context)
	Claim(c *gin.Context)
	Epochs(c *gin.Context)
	CreateEpoch(c *gin.Context)
	Backup(c *gin.Context)
}

type AttachmentHandler interface {
	Upload(c *gin.Context)
	Content(c *gin.Context)
}

type CallHandler interface {
	Create(c *gin.Context)
	Get(c *gin.Context)
	Accept(c *gin.Context)
	Reject(c *gin.Context)
	End(c *gin.Context)
	Connected(c *gin.Context)
	ICE(c *gin.Context)
	Signal(c *gin.Context)
	CreateGroupCall(c *gin.Context)
	ActiveGroupCall(c *gin.Context)
	GetGroupCall(c *gin.Context)
	JoinGroupCall(c *gin.Context)
	ReadyGroupCall(c *gin.Context)
	LeaveGroupCall(c *gin.Context)
	EndGroupCall(c *gin.Context)
	SignalGroupCall(c *gin.Context)
}

func New(
	userHandler UserHandler,
	threadHandler ThreadHandler,
	messageHandler MessageHandler,
	wsTicketHandler WSTicketHandler,
	e2eeHandler E2EEHandler,
	authenticate gin.HandlerFunc,
	attachmentHandlers ...AttachmentHandler,
) *gin.Engine {
	return NewWithCalls(userHandler, threadHandler, messageHandler, wsTicketHandler, e2eeHandler, authenticate, nil, attachmentHandlers...)
}

func NewWithCalls(userHandler UserHandler, threadHandler ThreadHandler, messageHandler MessageHandler,
	wsTicketHandler WSTicketHandler, e2eeHandler E2EEHandler, authenticate gin.HandlerFunc,
	callHandler CallHandler, attachmentHandlers ...AttachmentHandler) *gin.Engine {
	router := gin.Default()
	// Authenticated responses and credentials must not be cached by a proxy.
	router.Use(func(c *gin.Context) {
		c.Header("Cache-Control", "no-store")
		c.Next()
	})

	if err := router.SetTrustedProxies(nil); err != nil {
		panic(err)
	}

	router.HandleMethodNotAllowed = true
	router.NoMethod(noMethodHandler)

	router.GET("/health", healthHandler)
	router.GET("/", pageHandler("web/index.html"))
	router.GET("/login", pageHandler("web/login.html"))
	router.GET("/forgot-password", pageHandler("web/forgot-password.html"))
	router.GET("/register", pageHandler("web/register.html"))
	router.GET("/privacy", pageHandler("web/privacy.html"))
	router.GET("/terms", pageHandler("web/terms.html"))
	router.GET("/app", pageHandler("web/app.html"))
	router.StaticFile("/social.js", "web/social.js")
	router.StaticFile("/conversation-tools.js", "web/conversation-tools.js")
	router.StaticFile("/message-tools.js", "web/message-tools.js")
	router.StaticFile("/app.js", "web/app.js")
	router.StaticFile("/auth.js", "web/auth.js")
	router.StaticFile("/forgot-password.js", "web/forgot-password.js")
	router.StaticFile("/change-password.js", "web/change-password.js")
	router.StaticFile("/avatar-settings.js", "web/avatar-settings.js")
	router.StaticFile("/landing.js", "web/landing.js")
	router.StaticFile("/realtime-core.js", "web/realtime-core.js")
	router.StaticFile("/call-api.js", "web/call-api.js")
	router.StaticFile("/call-manager.js", "web/call-manager.js")
	router.StaticFile("/call-ring.mp3", "web/call-ring.mp3")
	router.StaticFile("/group-call-manager.js", "web/group-call-manager.js")
	router.StaticFile("/voice-recorder.js", "web/voice-recorder.js")
	router.StaticFile("/e2ee-wasm.js", "web/e2ee-wasm.js")
	router.StaticFile("/e2ee-state.js", "web/e2ee-state.js")
	router.StaticFile("/e2ee.js", "web/e2ee.js")
	router.StaticFile("/vault-key-wrap.js", "web/vault-key-wrap.js")
	router.StaticFile("/style.css", "web/style.css")
	router.StaticFile("/hermes-mark.svg", "web/hermes-mark.svg")
	router.StaticFile("/hermes-hills.svg", "web/hermes-hills.svg")
	router.StaticFile("/social-chat.css", "web/social-chat.css")
	router.Static("/fonts", "web/fonts")
	router.StaticFile("/design.css", "web/design.css")
	router.StaticFile("/theme.js", "web/theme.js")
	router.StaticFile("/site.css", "web/site.css")
	router.GET("/e2ee.wasm", wasmHandler)
	router.StaticFile("/wasm_exec.js", "web/wasm_exec.js")
	router.POST("/auth/register", userHandler.Register)
	router.POST("/auth/login", userHandler.Login)
	router.GET("/auth/params", userHandler.AuthParams)

	authenticated := router.Group("")
	authenticated.Use(authenticate)
	authenticated.GET("/users", userHandler.List)
	authenticated.POST("/auth/ws-ticket", wsTicketHandler.Issue)
	authenticated.GET("/e2ee/account", e2eeHandler.Account)
	authenticated.POST("/e2ee/bundles/:user_id/claim", e2eeHandler.Claim)
	authenticated.GET("/threads/:id/epochs", e2eeHandler.Epochs)
	authenticated.POST("/threads/:id/epochs", e2eeHandler.CreateEpoch)
	authenticated.PUT("/threads/:id/epochs/:epoch_id/key", e2eeHandler.Backup)
	authenticated.POST("/threads/direct", threadHandler.CreateOrGetDirect)
	authenticated.POST("/threads/group", threadHandler.CreateGroup)
	authenticated.GET("/threads/:id/members", threadHandler.Members)
	authenticated.POST("/threads/:id/members", threadHandler.AddMember)
	authenticated.DELETE("/threads/:id/members/:user_id", threadHandler.RemoveMember)
	authenticated.POST("/threads/:id/admin/:user_id", threadHandler.ManageGroup)
	authenticated.DELETE("/threads/:id/group", threadHandler.ManageGroup)
	authenticated.POST("/threads/:id/leave", threadHandler.Leave)
	authenticated.GET("/threads", threadHandler.List)
	authenticated.PUT("/threads/:id/read", threadHandler.MarkRead)
	authenticated.POST("/threads/:id/messages", messageHandler.Send)
	authenticated.GET("/threads/:id/messages", messageHandler.List)
	authenticated.POST("/messages/:id/recall", messageHandler.Recall)
	authenticated.GET("/message-changes", messageHandler.Changes)
	if callHandler != nil {
		authenticated.POST("/threads/:id/calls", callHandler.Create)
		authenticated.GET("/calls/:id", callHandler.Get)
		authenticated.POST("/calls/:id/accept", callHandler.Accept)
		authenticated.POST("/calls/:id/reject", callHandler.Reject)
		authenticated.POST("/calls/:id/end", callHandler.End)
		authenticated.POST("/calls/:id/connected", callHandler.Connected)
		authenticated.GET("/calls/:id/ice-config", callHandler.ICE)
		authenticated.POST("/calls/:id/signal", callHandler.Signal)
		authenticated.POST("/threads/:id/group-calls", callHandler.CreateGroupCall)
		authenticated.GET("/threads/:id/group-calls/active", callHandler.ActiveGroupCall)
		authenticated.GET("/group-calls/:id", callHandler.GetGroupCall)
		authenticated.POST("/group-calls/:id/join", callHandler.JoinGroupCall)
		authenticated.POST("/group-calls/:id/ready", callHandler.ReadyGroupCall)
		authenticated.POST("/group-calls/:id/leave", callHandler.LeaveGroupCall)
		authenticated.POST("/group-calls/:id/end", callHandler.EndGroupCall)
		authenticated.POST("/group-calls/:id/signal", callHandler.SignalGroupCall)
	}
	if len(attachmentHandlers) > 0 && attachmentHandlers[0] != nil {
		authenticated.POST("/threads/:id/attachments", attachmentHandlers[0].Upload)
		authenticated.GET("/attachments/:id/content", attachmentHandlers[0].Content)
	}

	return router
}

func pageHandler(path string) gin.HandlerFunc {
	return func(c *gin.Context) {
		c.File(path)
	}
}

func wasmHandler(c *gin.Context) {
	c.Header("Content-Type", "application/wasm")
	c.File("web/e2ee.wasm")
}

func healthHandler(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{"status": "ok"})
}

func noMethodHandler(c *gin.Context) {
	c.JSON(http.StatusMethodNotAllowed, gin.H{"error": "method not allowed"})
}
