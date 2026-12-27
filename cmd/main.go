package main

import (
	"context"
	"fmt"
	"github.com/daoquocdai/chat-api/internal/social"
	"log"

	"github.com/daoquocdai/chat-api/config"
	"github.com/daoquocdai/chat-api/internal/chattools"
	authmiddleware "github.com/daoquocdai/chat-api/internal/middleware"
	attachmenthandler "github.com/daoquocdai/chat-api/internal/module/attachment/handler"
	attachmentrepository "github.com/daoquocdai/chat-api/internal/module/attachment/repository"
	callmodule "github.com/daoquocdai/chat-api/internal/module/call"
	e2eehandler "github.com/daoquocdai/chat-api/internal/module/e2ee/handler"
	e2eerepository "github.com/daoquocdai/chat-api/internal/module/e2ee/repository"
	e2eeservice "github.com/daoquocdai/chat-api/internal/module/e2ee/service"
	messagehandler "github.com/daoquocdai/chat-api/internal/module/message/handler"
	messagepublisher "github.com/daoquocdai/chat-api/internal/module/message/publisher"
	messagerepository "github.com/daoquocdai/chat-api/internal/module/message/repository"
	messageservice "github.com/daoquocdai/chat-api/internal/module/message/service"
	threadhandler "github.com/daoquocdai/chat-api/internal/module/thread/handler"
	"github.com/daoquocdai/chat-api/internal/module/thread/membership"
	threadpublisher "github.com/daoquocdai/chat-api/internal/module/thread/publisher"
	threadrepository "github.com/daoquocdai/chat-api/internal/module/thread/repository"
	threadservice "github.com/daoquocdai/chat-api/internal/module/thread/service"
	userhandler "github.com/daoquocdai/chat-api/internal/module/user/handler"
	userrepository "github.com/daoquocdai/chat-api/internal/module/user/repository"
	userservice "github.com/daoquocdai/chat-api/internal/module/user/service"
	"github.com/daoquocdai/chat-api/internal/passwordreset"
	"github.com/daoquocdai/chat-api/internal/registration"
	"github.com/daoquocdai/chat-api/internal/route"
	"github.com/daoquocdai/chat-api/internal/token"
	"github.com/daoquocdai/chat-api/internal/wsticket"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
)

func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}

func run() error {
	cfg, err := config.Load("config/config.yml")
	if err != nil {
		return fmt.Errorf("load config: %w", err)
	}
	cfg.Auth.WarnPublicSecret()
	if cfg.Email.TestURL != "" {
		log.Printf("Gmail test mode: every email goes to %s and none is delivered", cfg.Email.TestURL)
	}

	ctx := context.Background()

	pool, err := pgxpool.New(ctx, cfg.DatabaseURL)
	if err != nil {
		return fmt.Errorf("create database pool: %w", err)
	}
	defer pool.Close()

	if err := pool.Ping(ctx); err != nil {
		return fmt.Errorf("connect to database: %w", err)
	}

	redisOptions, err := cfg.Redis.RedisOptions()
	if err != nil {
		return fmt.Errorf("invalid redis configuration: %w", err)
	}
	redisClient := redis.NewClient(redisOptions)
	defer redisClient.Close()

	redisContext, cancelRedis := context.WithTimeout(ctx, cfg.Redis.PublishTimeout)
	redisPingError := redisClient.Ping(redisContext).Err()
	cancelRedis()
	if redisPingError != nil {
		return fmt.Errorf("connect to redis: %w", redisPingError)
	}

	jwtManager, err := token.NewJWT(cfg.Auth.JWTSecret, cfg.Auth.JWTTTL)
	if err != nil {
		return fmt.Errorf("create JWT manager: %w", err)
	}

	userRepository := userrepository.New(pool)
	userService := userservice.New(userRepository, jwtManager)
	tools := chattools.Handler{Pool: pool, TypingRedis: redisClient, TypingStream: cfg.Redis.Stream}
	profiles := social.Handler{Pool: pool, Redis: redisClient, NotifyContacts: tools.NotifyContacts, NotifyProfile: tools.NotifyProfile}
	userHandler := userhandler.New(userService)
	userHandler.Limiter = &userhandler.LoginLimiter{Redis: redisClient}
	registrationHandler := registration.New(redisClient, userRepository, cfg.Email)
	userHandler.RegisterEmail = registrationHandler.Start
	userHandler.Directory = profiles.Directory
	go profiles.Cleanup(ctx)
	go profiles.RetryDeletedAccountCleanup(ctx)

	e2eeRepository := e2eerepository.New(pool)
	e2eeService := e2eeservice.New(e2eeRepository, userService)
	e2eeHandler := e2eehandler.New(e2eeService)

	messageRepository := messagerepository.New(pool)
	messagePublisher := messagepublisher.NewRedis(redisClient, cfg.Redis.Stream)
	messageService := messageservice.New(
		messageRepository,
		userService,
		messagePublisher,
		membership.NewRedis(redisClient, cfg.Redis.Stream),
		cfg.Redis.PublishTimeout,
	)
	messageHandler := messagehandler.New(messageService)
	go messageService.RetryDeliveries(ctx, messageRepository)
	messageservice.StartRecallOutbox(ctx, messageRepository, messagePublisher, cfg.Redis.PublishTimeout)
	attachmentHandler, err := attachmenthandler.New(attachmentrepository.New(pool), cfg.AttachmentDir)
	if err != nil {
		return fmt.Errorf("initialize attachment storage: %w", err)
	}
	attachmentHandler.StartCleanup(ctx)

	threadRepository := threadrepository.New(pool)
	threadService := threadservice.New(threadRepository, userService, messageService, threadpublisher.NewRedis(redisClient, cfg.Redis.Stream), cfg.Redis.PublishTimeout)
	threadHandler := threadhandler.New(threadService)

	wsTicketService := wsticket.NewService(wsticket.NewRedisRepository(redisClient), cfg.WSTicketTTL)
	wsTicketHandler := wsticket.NewHandler(wsTicketService, cfg.WSPublicURL, cfg.Redis.PublishTimeout)
	callRepository := callmodule.NewRepository(pool)
	callPublisher := callmodule.NewPublisher(redisClient, cfg.Redis.Stream)
	callHandler := callmodule.NewHandler(callRepository, callPublisher)
	callHandler.TURNURLs = cfg.TURNURLs
	callHandler.TURNSecret = cfg.TURNSecret
	callmodule.StartWorkers(ctx, callRepository, callPublisher)

	router := route.NewWithCalls(
		userHandler,
		threadHandler,
		messageHandler,
		wsTicketHandler,
		e2eeHandler,
		authmiddleware.RequireAuthentication(jwtManager, profiles.Active),
		callHandler,
		attachmentHandler,
	)
	router.POST("/auth/verify-email", registrationHandler.Verify)
	router.POST("/auth/registration-profiles", registrationHandler.Profiles)
	router.POST("/auth/registration-password-check", registrationHandler.CheckPassword)
	router.POST("/auth/resend-otp", registrationHandler.Resend)
	router.POST("/auth/email-login", registrationHandler.StartLogin)
	router.POST("/auth/resend-email-login", registrationHandler.ResendLogin)
	router.POST("/auth/verify-email-login", registrationHandler.VerifyLogin)
	resetHandler := &passwordreset.Handler{DB: pool, Redis: redisClient, Sender: registrationHandler, Secret: []byte(cfg.Email.OTPSecret)}
	router.POST("/auth/forgot-password", resetHandler.Start)
	router.POST("/auth/verify-reset-otp", resetHandler.Verify)
	router.POST("/auth/resend-reset-otp", resetHandler.Resend)
	router.POST("/auth/reset-password", resetHandler.Reset)

	accounts := router.Group("", authmiddleware.RequireAuthentication(jwtManager, profiles.Active))
	passwordChangeHandler := &userhandler.PasswordChangeHandler{Changer: userservice.PasswordChanger{Repository: userRepository}, EmailRepository: userRepository, Notifier: registrationHandler, Redis: redisClient}
	accounts.PUT("/account/password", passwordChangeHandler.Change)
	tools.PublishActivity = messageService.PublishMessage
	tools.Register(accounts)
	accounts.POST("/contacts/:peer/:action", profiles.Change)
	accounts.PUT("/account/avatar", profiles.Upload)
	profiles.Deletion = social.DeletionHooks{
		LeaveGroups: threadRepository.LeaveAllGroups,
		Publish:     messageService.PublishMessage,
		HangUp:      callRepository.HangUp,
		Audience:    tools.ProfileAudience,
		Notify:      tools.NotifyUsers,
	}
	accounts.DELETE("/account", profiles.Delete)
	accounts.GET("/avatars/:version", profiles.Avatar)
	log.Printf("starting HTTP server on %s", cfg.HTTPAddress)
	return router.Run(cfg.HTTPAddress)
}
