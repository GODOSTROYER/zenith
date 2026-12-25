FROM golang:1.25-alpine@sha256:1ae0735f00daffa3aaf1363a5184c0d2dc55c78e3db4ec70241cdac97bf84b59 AS build
WORKDIR /src
COPY go.mod main.go ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /zenith-builder .

# The maintained Kaniko fork. Review its release notes before changing this digest.
FROM ghcr.io/osscontainertools/kaniko@sha256:2084151adcfcc56b8809a229d21511e799c90b13f10bc8ecc8c4e2a010367bc5
COPY --from=build /zenith-builder /kaniko/zenith-builder
ENTRYPOINT ["/kaniko/zenith-builder"]
