FROM alpine:3.22
RUN apk add --no-cache git git-daemon python3
COPY server.py /app/server.py
USER 65534:65534
EXPOSE 8080
CMD ["python3", "/app/server.py"]
