"""Deliver due medication and purchase cards through the installed app."""
import sys
import time

from backend.apphub import _confine_app


def run(now, db_path, config):
    app = sys.modules.get("app_public_medications")
    if app is not None:
        with _confine_app("medications"):
            app._deliver(int(time.time()))
