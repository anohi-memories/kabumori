"""Minimal environment for cached, socket-only PostgreSQL probes."""
import os
from pathlib import Path


def deno_env():
    return {
        'PATH': '/usr/bin:/bin',
        'HOME': str(Path.home()),
        'DENO_DIR': os.environ['DENO_DIR'],
    }
