# syntax=docker/dockerfile:1

FROM golang:1.22-alpine AS builder
WORKDIR /src

COPY web/go.mod ./
COPY web/main.go ./
COPY web/static ./static

RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/ciptafit-web .

FROM alpine:3.21
RUN apk add --no-cache ca-certificates tzdata \
 && adduser -D -H -u 10001 appuser

WORKDIR /app
COPY --from=builder /out/ciptafit-web /app/ciptafit-web

ENV ADDR=:8080 \
    API_BASE=https://monitoring.ciptafit.com/api \
    TZ=Asia/Jakarta

EXPOSE 8080
USER 10001:10001

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -q -O - http://127.0.0.1:8080/healthz >/dev/null || exit 1

ENTRYPOINT ["/app/ciptafit-web"]
