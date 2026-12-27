package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os/signal"
	"syscall"
	"time"

	"github.com/daoquocdai/chat-api/config"
	"github.com/daoquocdai/chat-api/internal/gateway"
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
	cfg, err := config.LoadGateway("config/config.yml")
	if err != nil {
		return fmt.Errorf("load gateway config: %w", err)
	}
	cfg.Auth.WarnPublicSecret()
	jwt, err := token.NewJWT(cfg.Auth.JWTSecret, cfg.Auth.JWTTTL)
	if err != nil {
		return fmt.Errorf("create JWT manager: %w", err)
	}
	redisOptions, err := cfg.Redis.RedisOptions()
	if err != nil {
		return fmt.Errorf("invalid redis configuration: %w", err)
	}
	redisClient := redis.NewClient(redisOptions)
	defer redisClient.Close()

	hub := gateway.NewHub()
	tickets := wsticket.NewService(wsticket.NewRedisRepository(redisClient), cfg.WSTicketTTL)
	consumer := gateway.NewConsumer(redisClient, hub, cfg.Redis.Stream,
		gateway.DefaultGroup, gateway.DefaultConsumer, log.Default())
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	pool, err := pgxpool.New(ctx, cfg.DatabaseURL)
	if err != nil {
		return err
	}
	defer pool.Close()
	go gateway.ListenRevocations(ctx, cfg.DatabaseURL, hub)
	handler := gateway.NewHandler(hub, jwt, tickets, cfg.WSOrigins)
	handler.AccountSession = func(ctx context.Context, id string, version int64) (bool, error) {
		var active bool
		err := pool.QueryRow(ctx, `SELECT EXISTS(SELECT FROM users WHERE external_id=$1 AND delete_after IS NULL AND auth_version=$2)`, id, version).Scan(&active)
		return active, err
	}
	server := &http.Server{Addr: cfg.WSAddress, Handler: gatewayRoutes(handler), ReadHeaderTimeout: 5 * time.Second}
	log.Printf("starting WebSocket gateway on %s", cfg.WSAddress)
	return serve(ctx, server, hub, consumer, redisClient)
}

func gatewayRoutes(ws http.Handler) http.Handler {
	mux := http.NewServeMux()
	mux.Handle("GET /ws", ws)
	// Liveness only. A WebSocket round trip checks the downstream services.
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"status":"ok"}`))
	})
	return mux
}

// serve uses one shutdown deadline for HTTP, all sockets and the stream consumer.
// Listen/Serve errors take the same cleanup path as a termination signal.
func serve(ctx context.Context, server *http.Server, hub *gateway.Hub, consumer *gateway.Consumer, redisClient *redis.Client) error {
	consumerCtx, cancelConsumer := context.WithCancel(ctx)
	defer cancelConsumer()
	consumerDone := make(chan struct{})
	go func() {
		defer close(consumerDone)
		consumer.Run(consumerCtx)
	}()
	serveDone := make(chan error, 1)
	go func() {
		err := server.ListenAndServe()
		if errors.Is(err, http.ErrServerClosed) {
			err = nil
		}
		serveDone <- err
	}()
	var serveErr error
	serveReturned := false
	select {
	case <-ctx.Done():
	case serveErr = <-serveDone:
		serveReturned = true
	}

	shutdownCtx, cancelShutdown := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancelShutdown()
	hubDone := hub.Stop() // Reject upgrades/registrations before waiting on HTTP.
	cancelConsumer()
	shutdownDone := make(chan error, 1)
	go func() {
		err := server.Shutdown(shutdownCtx)
		<-consumerDone
		<-hubDone
		if !serveReturned {
			serveErr = <-serveDone
		}
		shutdownDone <- errors.Join(serveErr, err)
	}()
	select {
	case err := <-shutdownDone:
		log.Print("gateway shutdown complete: HTTP, consumer and WebSockets stopped")
		return err
	case <-shutdownCtx.Done():
		// Shutdown does not force active HTTP requests; closing Redis also releases
		// a consumer/authentication command still blocked on network I/O.
		log.Print("gateway shutdown deadline reached; forcing remaining I/O closed")
		_ = server.Close()
		_ = redisClient.Close()
		return errors.Join(shutdownCtx.Err(), <-shutdownDone)
	}
}
