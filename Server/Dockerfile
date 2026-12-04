FROM golang:1.25-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY main.go ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /marysync .

FROM scratch
COPY --from=build /marysync /marysync
USER 65532:65532
EXPOSE 8080
ENTRYPOINT ["/marysync"]
