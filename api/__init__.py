"""HTTP product API for WordleAI.

The package is a thin, framework-level adapter over the existing research
core.  Game rules, candidate filtering, dictionaries and solvers are always
imported from :mod:`wordle`, :mod:`solvers` and :mod:`ui.services`; nothing in
this package reimplements Wordle.
"""

from .main import create_app

__all__ = ["create_app"]
