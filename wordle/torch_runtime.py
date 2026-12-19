"""Single entry point for importing PyTorch with a small CPU footprint."""

from __future__ import annotations

import threading

_LOCK = threading.Lock()
_CONFIGURED = False


def import_torch():
    """Import torch and pin it to one intra-op thread, once per process.

    The product runs on a 0.15 CPU instance: extra intra-op threads add stack and
    allocator overhead without making inference faster.
    """
    global _CONFIGURED
    import torch

    if not _CONFIGURED:
        with _LOCK:
            if not _CONFIGURED:
                torch.set_num_threads(1)
                _CONFIGURED = True
    return torch
