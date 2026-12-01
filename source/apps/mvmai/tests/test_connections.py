import contextvars
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from fastapi import HTTPException

from apps.mvmai import api
from apps.mvmai.premium import backend as premium
from backend.apps.mvmai import backend as desktop


class ConnectionTests(unittest.TestCase):
    def setUp(self):
        self.standard = {
            "provider": "gemini", "model": "desktop", "pub_provider": "openai",
            "pub_model": "public", "api_key_openai": "shared-key",
        }
        self.connection = {"id": "staff", "users": ["ivan", "maria"], "settings": {
            "provider": "claude-cli", "cli_user_claude-cli": "ivan", "pub_provider": "openai",
            "pub_model": "personal", "api_key_openai": "personal-key", "use_credits": False,
        }}

    def test_public_model_is_standard_and_premium_connections_are_assigned(self):
        with patch.object(desktop, "_read_connections", return_value=[self.connection]), \
             patch("backend.premium.load_premium_backend", return_value=premium), \
             patch.object(premium, "is_available", return_value=True):
            self.assertEqual(desktop.resolve_connection("ivan", cfg=self.standard)["provider"], "claude-cli")
            maria = desktop.resolve_connection("maria", cfg=self.standard, public=True)
            self.assertEqual((maria["provider"], maria["model"], maria["api_key_openai"]),
                             ("openai", "personal", "personal-key"))
            other = desktop.resolve_connection("someone-else", cfg=self.standard, public=True)
            self.assertEqual((other["model"], other["api_key_openai"]), ("public", "shared-key"))
        with patch("backend.premium.load_premium_backend", return_value=None):
            self.assertEqual(desktop.resolve_connection("ivan", cfg=self.standard, public=True)["model"], "public")

    def test_duplicate_profile_and_implicit_cli_account_are_rejected(self):
        providers = {"claude-cli", "openai"}
        linux_users = {"ivan"}
        profiles = {"ivan", "maria"}
        self.assertEqual(premium.validate_connections([self.connection], providers, linux_users, profiles),
                         [self.connection])
        with self.assertRaises(ValueError):
            premium.validate_connections([self.connection, {**self.connection, "id": "again"}],
                                         providers, linux_users, profiles)
        with self.assertRaises(ValueError):
            premium.validate_connections([self.connection], providers, set(), profiles)

    def test_zero_price_and_images_are_independent(self):
        spent = []
        balance = {"amount": 6}
        confirmation = contextvars.ContextVar("accepted", default=None)
        hub = SimpleNamespace(credits_available=lambda: True, ai_credit_confirmation=confirmation,
                              get_credit_balance=lambda user: balance["amount"],
                              get_credit_feature_price=lambda app, feature: 5,
                              spend_credits=lambda *args: spent.append(args))
        with patch.object(api, "_hub", return_value=hub), patch.object(api, "_desktop", return_value=None):
            personal = self.connection["settings"]
            payment = api._credit_check("ivan", "app", "ai_message", "text", cfg=personal)
            self.assertEqual(api._credit_spend(payment, "free"), 0)
            self.assertEqual(spent, [])
            with self.assertRaises(HTTPException) as required:
                api._credit_check("ivan", "app", "ai_image", "image", image=True, cfg=personal)
            self.assertEqual(required.exception.detail["error"], "confirm_ai_credits")
            self.assertEqual(required.exception.detail["total"], 5)
            confirmation.set(5)
            payment = api._credit_check("ivan", "app", "ai_image", "image", image=True, cfg=personal)
            self.assertEqual(api._credit_spend(payment, "paid"), 5)
            self.assertEqual(spent, [("ivan", "app", 5, "image", "paid")])
            balance["amount"] = 4
            with self.assertRaises(HTTPException) as insufficient:
                api._credit_check("ivan", "app", "ai_image", "image", image=True, cfg=personal)
            self.assertEqual(insufficient.exception.detail["error"], "insufficient_credits")
