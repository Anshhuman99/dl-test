"""Check this worker locally and verify its face-service certificate."""
import socket
import ssl
from http.client import HTTPConnection, HTTPSConnection
from os import getenv


def main():
    if getenv("FACE_SERVICE_TLS_CERT_FILE"):
        context = ssl.create_default_context(cafile=getenv("FACE_SERVICE_CA_FILE", "/run/face-tls/ca.pem"))

        # Keep the TLS name stable while connecting to this replica directly.
        class LocalFaceConnection(HTTPSConnection):
            def connect(self):
                with_socket = socket.create_connection(("127.0.0.1", self.port), timeout=self.timeout)
                try:
                    self.sock = context.wrap_socket(with_socket, server_hostname=self.host)
                except Exception:
                    with_socket.close()
                    raise

        connection = LocalFaceConnection("face-service", 8000, timeout=4, context=context)
    else:
        connection = HTTPConnection("127.0.0.1", 8000, timeout=4)
    try:
        connection.request("GET", "/health")
        return connection.getresponse().status != 200
    finally:
        connection.close()


if __name__ == "__main__":
    raise SystemExit(main())
