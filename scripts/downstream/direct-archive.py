"""Bounded ZIP extraction for immutable direct-candidate artifacts, never extract tar layers."""
import json
import pathlib
import stat
import sys
import tarfile
import zipfile


def require(ok, message):
    if not ok:
        raise ValueError(message)


def extract(archive, target, name, maximum):
    require(name in ("candidate.tar", "direct-descriptor.json", "direct-review.json", "direct-consumer.json", "candidate.json", "direct-fresh-scan.json"), "unknown member")
    with zipfile.ZipFile(archive) as z:
        members = z.infolist()
        require(len(members) == 1, "unexpected ZIP members")
        m = members[0]
        require(m.filename == name and not m.is_dir() and not m.flag_bits & 1 and
                stat.S_IFMT(m.external_attr >> 16) in (0, stat.S_IFREG) and
                0 < m.file_size <= maximum, "unsafe or oversized ZIP member")
        with z.open(m) as src, open(target, "xb") as dst:
            remaining = m.file_size
            while remaining:
                chunk = src.read(min(1024 * 1024, remaining))
                require(bool(chunk), "truncated ZIP member")
                dst.write(chunk)
                remaining -= len(chunk)
            require(not src.read(1), "ZIP member exceeds declared size")
    require(pathlib.Path(target).stat().st_size == m.file_size, "extracted size mismatch")


def validate_tar(path, maximum):
    require(0 < pathlib.Path(path).stat().st_size <= maximum, "image tar exceeds bound")
    seen = set()
    total = 0
    with tarfile.open(path, "r:") as tar:
        for member in tar:
            name = member.name.rstrip("/")
            parts = name.split("/")
            require(name and not name.startswith("/") and all(p not in ("", ".", "..") for p in parts) and
                    "\\" not in name and not any(ord(c) < 32 for c in name) and
                    (member.isfile() or member.isdir()) and not member.issparse(), "unsafe outer image tar member")
            require(name not in seen and len(seen) < 10000, "duplicate or excessive tar members")
            seen.add(name)
            total += member.size
            require(total <= maximum, "expanded image tar exceeds bound")
        require("manifest.json" in seen, "missing Docker save manifest")
        m = tar.getmember("manifest.json")
        require(m.isfile() and 0 < m.size <= 1024 * 1024, "invalid Docker save manifest")
        with tar.extractfile(m) as f:
            manifest = json.load(f)
        require(isinstance(manifest, list) and len(manifest) == 1, "unexpected image count")
        record = manifest[0]
        require(record.get("RepoTags") == ["nootion-candidate:tested"] and
                isinstance(record.get("Config"), str) and record["Config"] in seen and
                isinstance(record.get("Layers"), list) and bool(record["Layers"]) and
                all(isinstance(p, str) and p in seen for p in record["Layers"]), "unexpected saved image identity")


if __name__ == "__main__":
    if len(sys.argv) == 6 and sys.argv[1] == "zip":
        extract(sys.argv[2], sys.argv[3], sys.argv[4], int(sys.argv[5]))
    elif len(sys.argv) == 4 and sys.argv[1] == "tar":
        validate_tar(sys.argv[2], int(sys.argv[3]))
    else:
        raise ValueError("invalid archive command")
