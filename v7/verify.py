from pathlib import Path
import sys, json, hashlib
from PIL import Image

root = Path("public/media")
source = Path(sys.argv[1])
names = json.loads((root / "names.json").read_text("utf8"))
files = sorted(source.glob("*.jpg"), key=lambda p: p.name.casefold())
if len(names) != 215 or names != [p.name for p in files]:
    raise ValueError("Original filenames or sequence differ")
for i, original in enumerate(files):
    def digest(p):
        return hashlib.sha256(p.read_bytes()).digest()
    if digest(original) != digest(root / f"o{i}.jpg"):
        raise ValueError(f"Original mismatch at {i}")
    for kind in "opt":
        with Image.open(root / f"{kind}{i}.jpg") as im:
            im.load()
            if im.format != "JPEG":
                raise ValueError(f"Not JPEG at {kind}{i}")
print("PASS: 215 names, 215 SHA-256 matches, 645 decoded JPEGs")
