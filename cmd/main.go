package main

import (
	"context"
	"fmt"
	"github.com/daoquocdai/chat-api/internal/social"
	"log"

	"github.com/daoquocdai/chat-api/config"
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
	"github.com/daoquocdai/chat-api/internal/route"
	"github.com/daoquocdai/chat-api/internal/session"
	"github.com/daoquocdai/chat-api/internal/token"
	"github.com/daoquocdai/chat-api/internal/typing"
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

	ctx := context.Background()

	pool, err := pgxpool.New(ctx, cfg.DatabaseURL)
	if err != nil {
		return fmt.Errorf("create database pool: %w", err)
	}
	defer pool.Close()

	if err := pool.Ping(ctx); err != nil {
		return fmt.Errorf("connect to database: %w", err)
	}

	redisClient := redis.NewClient(&redis.Options{
		Addr:                  cfg.Redis.Address,
		Password:              cfg.Redis.Password,
		DB:                    cfg.Redis.Database,
		DialTimeout:           cfg.Redis.PublishTimeout,
		ReadTimeout:           cfg.Redis.PublishTimeout,
		WriteTimeout:          cfg.Redis.PublishTimeout,
		ContextTimeoutEnabled: true,
	})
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
	profiles := social.Handler{Pool: pool}
	userHandler := userhandler.New(userService)
	userHandler.Directory = profiles.Directory
	sessions := session.NewHandler(session.Store{Pool: pool}, jwtManager, cfg.SecureCookies(), cfg.Auth.JWTTTL)
	userHandler.StartSession = sessions.Start
	userHandler.Limiter = session.NewLoginLimiter(redisClient, cfg.Redis.Stream+":login")
	authenticate := authmiddleware.RequireAuthentication(jwtManager, sessions.Guard)
	go profiles.Cleanup(ctx)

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
	callHandler := callmodule.NewHandler(callRepository, callPublisher, callmodule.ICE(cfg.ICE))
	callmodule.StartWorkers(ctx, callRepository, callPublisher)

	router := route.NewWithCalls(
		userHandler,
		threadHandler,
		messageHandler,
		wsTicketHandler,
		e2eeHandler,
		authenticate,
		callHandler,
		attachmentHandler,
	)

	if len(cfg.TrustedProxies) > 0 {
		if err := router.SetTrustedProxies(cfg.TrustedProxies); err != nil {
			return fmt.Errorf("trusted proxies: %w", err)
		}
	}

	router.POST("/auth/logout", sessions.Logout)
	accounts := router.Group("", authenticate)
	accounts.POST("/threads/:id/typing", typing.Handler{Pool: pool, Redis: redisClient, Channel: typing.Channel(cfg.Redis.Stream)}.Notify)
	accounts.POST("/contacts/:peer/:action", profiles.Change)
	accounts.PUT("/account/avatar", profiles.Upload)
	accounts.DELETE("/account", profiles.Delete)
	accounts.GET("/avatars/:version", profiles.Avatar)
	log.Printf("starting HTTP server on %s", cfg.HTTPAddress)
	return router.Run(cfg.HTTPAddress)
}
