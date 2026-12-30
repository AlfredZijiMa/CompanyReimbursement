"""Local multilingual MiniLM policy search. No network or account data at query time."""

import hashlib
import json
import sqlite3
from functools import lru_cache
from pathlib import Path

from .service import DOCS

ROOT = Path(__file__).resolve().parents[2] / "instance" / "embeddings"
DATABASE = ROOT / "policies.sqlite"
REVISION = "2c4055b12046f11709e9df2c122e59ffbdc2f900"
FILES = {
    "tokenizer.json": "b60b6b43406a48bf3638526314f3d232d97058bc93472ff2de930d43686fa441",
    "onnx/model_quantized.onnx": "66fc00f5f29afcaff34092e1bdd20008ca3918265a82fb9695a551e510cc4ebc",
}
VERSION = hashlib.sha256(
    (REVISION + json.dumps(DOCS, sort_keys=True)).encode()
).hexdigest()


def verify(path, digest):
    with path.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != digest:
            raise ValueError(f"Invalid model file: {path.name}")


@lru_cache(maxsize=1)
def encoder():
    import onnxruntime as ort
    from tokenizers import Tokenizer

    for name, digest in FILES.items():
        verify(ROOT / Path(name).name, digest)
    tokenizer = Tokenizer.from_file(str(ROOT / "tokenizer.json"))
    tokenizer.enable_truncation(max_length=128)
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    model = ort.InferenceSession(
        str(ROOT / "model_quantized.onnx"), options, providers=["CPUExecutionProvider"]
    )
    return tokenizer, model


def embed(text):
    import numpy as np

    tokenizer, model = encoder()
    tokens = tokenizer.encode(text)
    inputs = {
        "input_ids": tokens.ids,
        "attention_mask": tokens.attention_mask,
        "token_type_ids": tokens.type_ids,
    }
    feed = {
        i.name: np.asarray([inputs[i.name]], dtype=np.int64) for i in model.get_inputs()
    }
    # No padding for a single sequence.
    vector = model.run(None, feed)[0][0].mean(axis=0)
    return vector / np.linalg.norm(vector)


def candidates(question, limit=5):
    if not DATABASE.exists():
        return list(DOCS)  # Lightweight installations use the complete public catalog.
    import numpy as np
    from contextlib import closing

    query = embed(question)
    with closing(sqlite3.connect(DATABASE.as_uri() + "?mode=ro", uri=True)) as conn:
        scores = {}
        for key, blob in conn.execute(
            "SELECT policy,vector FROM embeddings WHERE version=?", (VERSION,)
        ):
            score = float(query @ np.frombuffer(blob, dtype=np.float32))
            scores[key] = max(scores.get(key, -1), score)
    if scores.keys() != DOCS.keys():
        raise RuntimeError("Rebuild the local policy index")
    return sorted(scores, key=scores.get, reverse=True)[:limit]
