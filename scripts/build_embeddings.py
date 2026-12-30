"""Install the pinned MiniLM files and rebuild the public policy SQLite index."""

import shutil
import sqlite3
from contextlib import closing
from pathlib import Path
from urllib.request import urlopen

from backend.ba_assistant.vectors import (
    DATABASE,
    DOCS,
    FILES,
    REVISION,
    ROOT,
    VERSION,
    embed,
    verify,
)


def main():
    ROOT.mkdir(parents=True, exist_ok=True)
    for name, digest in FILES.items():
        target = ROOT / Path(name).name
        if not target.exists():
            url = f"https://huggingface.co/Xenova/paraphrase-multilingual-MiniLM-L12-v2/resolve/{REVISION}/{name}"
            part = target.with_suffix(target.suffix + ".part")
            with urlopen(url, timeout=120) as source, part.open("wb") as stream:
                shutil.copyfileobj(source, stream)
            verify(part, digest)
            part.replace(target)
    rows = []
    for key, doc in DOCS.items():
        for lang, title in (("en", "title"), ("zh", "zhTitle")):
            text = doc[title] + "\n" + doc[lang]
            rows.append((key, lang, VERSION, embed(text).tobytes()))
    with closing(sqlite3.connect(DATABASE)) as conn, conn:
        conn.execute(
            "CREATE TABLE IF NOT EXISTS embeddings(policy TEXT, language TEXT, version TEXT, vector BLOB, PRIMARY KEY(policy,language))"
        )
        conn.execute("DELETE FROM embeddings")
        conn.executemany("INSERT INTO embeddings VALUES(?,?,?,?)", rows)
    print(f"Indexed {len(rows)} policy vectors in {DATABASE}")


if __name__ == "__main__":
    main()
