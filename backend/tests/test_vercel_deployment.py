"""Vercel routing and ASGI entrypoint regression tests."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import unittest
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[2]


class VercelDeploymentTests(unittest.TestCase):
    def test_vercel_json_routes_api_to_fastapi_and_frontend_to_next(self) -> None:
        config = json.loads((PROJECT_ROOT / "vercel.json").read_text(encoding="utf-8"))

        services = config.get("services") or {}
        self.assertEqual(set(services), {"backend", "frontend"})
        self.assertEqual(services["backend"]["root"], "backend")
        self.assertEqual(services["backend"]["entrypoint"], "main:app")
        self.assertEqual(services["frontend"]["root"], "frontend")
        self.assertNotIn("bindings", services["backend"])
        self.assertNotIn("bindings", services["frontend"])

        rewrites = config.get("rewrites") or []
        self.assertEqual(
            [route.get("source") for route in rewrites],
            ["/api", "/api/(.*)", "/(.*)"],
        )
        api_route = next(
            (route for route in rewrites if route.get("source") == "/api/(.*)"),
            None,
        )
        self.assertIsNotNone(api_route)
        self.assertEqual(api_route["destination"], {"service": "backend"})

        frontend_route = next(
            (route for route in rewrites if route.get("source") == "/(.*)"),
            None,
        )
        self.assertIsNotNone(frontend_route)
        self.assertEqual(frontend_route["destination"], {"service": "frontend"})

    def test_asgi_entrypoint_imports_from_any_working_directory(self) -> None:
        entrypoint = PROJECT_ROOT / "api" / "index.py"
        self.assertTrue(entrypoint.is_file())

        script = (
            "import importlib.util, pathlib;"
            f"path = pathlib.Path({str(entrypoint)!r});"
            "spec = importlib.util.spec_from_file_location('vercel_shift_entry', path);"
            "module = importlib.util.module_from_spec(spec);"
            "spec.loader.exec_module(module);"
            "assert module.app is module.application;"
            "assert getattr(module.app, 'title', '').startswith('SHIFT');"
            "print(module.app.title)"
        )
        environment = os.environ.copy()
        environment.pop("PYTHONPATH", None)
        result = subprocess.run(
            [sys.executable, "-c", script],
            cwd="/tmp",
            env=environment,
            check=False,
            capture_output=True,
            text=True,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("SHIFT", result.stdout)


if __name__ == "__main__":
    unittest.main()
