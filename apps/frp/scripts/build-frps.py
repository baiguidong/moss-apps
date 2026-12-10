"""Build the offline Linux server kit from the binaries shipped in frps-server/bin."""
import gzip
import hashlib
import io
import json
from pathlib import Path
import tarfile
import tempfile


app = Path(__file__).resolve().parents[1]
source = app / "frps-server"
release = json.loads((source / "release.json").read_text())
output = app / ".cache/frps-public/frps-server/frps-linux.tar.gz"


def add(archive, name, data, mode=0o644):
    info = tarfile.TarInfo("frps/" + name)
    info.mode = mode
    info.size = len(data)
    archive.addfile(info, io.BytesIO(data))


output.parent.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory(dir=output.parent.parent) as scratch:
    tmp = Path(scratch) / output.name
    with tmp.open("wb") as raw, gzip.GzipFile(filename="", mode="wb", fileobj=raw, mtime=0) as gz:
        with tarfile.open(fileobj=gz, mode="w|", format=tarfile.USTAR_FORMAT) as archive:
            for pins in release["linux"].values():
                name = f"bin/{pins['machine']}/frps"
                binary = (source / name).read_bytes()
                if hashlib.sha256(binary).hexdigest() != pins["frps"]:
                    raise ValueError(f"SHA-256 mismatch: {name}")
                add(archive, name, binary, 0o755)
            for name in (
                "LICENSE", "frps.toml", "frps.service", "install.sh", "README.md",
                "frpc.example.toml", "frpc-visitor.example.toml",
            ):
                add(archive, name, (source / name).read_bytes(), 0o755 if name == "install.sh" else 0o644)
    tmp.replace(output)
print(f"Bundled frps {release['version']} for Linux amd64 and arm64")
