# The beta source service must bind these exact bytes, app bytes and source context to a private commit.
# Build the Linux/AMD64 executable from main.go separately before the trusted source snapshot is retained.
FROM scratch
COPY --chown=10001:10001 app /app
USER 10001:10001
EXPOSE 8080
ENTRYPOINT ["/app"]
