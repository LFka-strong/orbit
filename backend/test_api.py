import unittest
from unittest.mock import patch

import psycopg
from fastapi.testclient import TestClient

from .app import app


class ApiTest(unittest.TestCase):
    def test_health_is_independent_of_database(self):
        with TestClient(app) as client, patch("backend.app.connect", side_effect=psycopg.OperationalError("private")):
            self.assertEqual(client.get("/api/health").json(), {"status": "ok"})
            response = client.get("/api/ready")
            self.assertEqual(response.status_code, 503)
            self.assertEqual(response.json(), {"detail": "not ready"})
            self.assertEqual(client.get("/api/users").status_code, 404)
