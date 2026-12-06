import os
import subprocess
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit


class RepositoryHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        path = urlsplit(self.path)
        if path.path == "/health":
            self.send_response(200)
            self.end_headers()
        elif path.path == "/socialbook.git/info/refs" and path.query == "service=git-upload-pack":
            self.serve_git(path, b"")
        else:
            self.send_error(404)

    def do_POST(self):
        path = urlsplit(self.path)
        length = self.headers.get("Content-Length", "")
        if path.path != "/socialbook.git/git-upload-pack":
            self.send_error(404)
            return
        if not length.isdecimal() or int(length) > 1024 * 1024:
            self.send_error(413)
            return
        self.serve_git(path, self.rfile.read(int(length)))

    def serve_git(self, path, body):
        environment = os.environ | {
            "GIT_PROJECT_ROOT": "/git",
            "GIT_HTTP_EXPORT_ALL": "1",
            "REQUEST_METHOD": self.command,
            "PATH_INFO": path.path,
            "QUERY_STRING": path.query,
            "CONTENT_TYPE": self.headers.get("Content-Type", ""),
            "CONTENT_LENGTH": str(len(body)),
            "HTTP_GIT_PROTOCOL": self.headers.get("Git-Protocol", ""),
        }
        try:
            response = subprocess.run(
                ["git", "-c", "safe.directory=/git/socialbook.git", "http-backend"],
                env=environment,
                input=body,
                stdout=subprocess.PIPE,
                timeout=30,
                check=True,
            ).stdout
        except (subprocess.TimeoutExpired, subprocess.CalledProcessError):
            self.send_error(502)
            return
        raw_headers, separator, payload = response.partition(b"\r\n\r\n")
        if not separator:
            self.send_error(502)
            return
        headers = dict(line.decode("latin1").split(": ", 1) for line in raw_headers.split(b"\r\n"))
        self.send_response(int(headers.pop("Status", "200").split()[0]))
        for name, value in headers.items():
            self.send_header(name, value)
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)


ThreadingHTTPServer(("0.0.0.0", 8080), RepositoryHandler).serve_forever()
