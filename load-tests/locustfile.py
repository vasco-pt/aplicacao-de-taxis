import os
from urllib.parse import urlparse

from locust import HttpUser, between, task


def env_bool(name, default=False):
    value = os.getenv(name)
    if value is None:
        return default

    return value.strip().lower() in {"1", "true", "yes", "y", "on"}


def env_float(name, default):
    value = os.getenv(name)
    if value is None or value.strip() == "":
        return default

    try:
        return float(value)
    except ValueError:
        return default


class TaxiSystemUser(HttpUser):
    wait_time = between(
        env_float("LOCUST_MIN_WAIT_SECONDS", 0.2),
        env_float("LOCUST_MAX_WAIT_SECONDS", 1.0),
    )

    verify_tls = env_bool("LOCUST_VERIFY_TLS", False)
    include_nginx_health = env_bool("LOCUST_INCLUDE_NGINX_HEALTH", False)
    request_timeout = env_float("LOCUST_REQUEST_TIMEOUT_SECONDS", 5.0)

    def on_start(self):
        parsed_host = urlparse(self.host or "")
        if parsed_host.scheme == "https" and not self.verify_tls:
            # The local demo uses a self-signed certificate generated in nginx/certs.
            self.client.verify = False

    @task(10)
    def api_health(self):
        with self.client.get(
            "/api/health",
            name="GET /api/health",
            timeout=self.request_timeout,
            verify=self.verify_tls,
            catch_response=True,
        ) as response:
            if response.status_code != 200:
                response.failure(f"unexpected status code {response.status_code}")
                return

            try:
                payload = response.json()
            except ValueError:
                response.failure("response is not JSON")
                return

            status = payload.get("status")
            message = payload.get("message")
            if status != "ok" and message != "OK":
                response.failure("health payload does not report OK")

    @task(2)
    def frontend_home(self):
        self.client.get(
            "/",
            name="GET /",
            timeout=self.request_timeout,
            verify=self.verify_tls,
        )

    @task(1)
    def nginx_health(self):
        if not self.include_nginx_health:
            return

        with self.client.get(
            "/nginx-health",
            name="GET /nginx-health",
            timeout=self.request_timeout,
            verify=self.verify_tls,
            catch_response=True,
        ) as response:
            if response.status_code != 200:
                response.failure(f"unexpected status code {response.status_code}")
