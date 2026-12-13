"""Backport ushan0v/forkop@0d6b410c1bebda566404ea52870459eb990e6200 to 2.0.0."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile

here = Path(__file__).resolve().parent
repo = here.parents[1]
tree = Path(os.getenv("TREE", repo.parent / "openwrt-beta2"))
apk = tree / "staging_dir/host/bin/apk"
src = here / "forkop_2.0.0_all.apk"
out = here / "forkop-2.0.0-r1.apk"
if hashlib.sha256(src.read_bytes()).hexdigest() != "fa34fb675468fec8ec0595e5effa9f8de44aa834c325ece04087486a4faf6472":
    raise ValueError("Unexpected Forkop 2.0.0 package")

def metadata(path):
    return json.loads(subprocess.check_output([apk, "adbdump", "--format", "json", path]))

with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp) / "root"
    root.mkdir()
    original = metadata(src)
    subprocess.run([apk, "--allow-untrusted", "extract", "--destination", root, src], check=True)
    subprocess.run(["patch", "--fuzz=0", "--no-backup-if-mismatch", "-d", root,
                    "-p1", "-i", here / "config-path.patch"], check=True)
    out.parent.mkdir(exist_ok=True)
    args = ["fakeroot", apk, "mkpkg", "--files", root, "--output", out,
            "--sign-key", tree / "private-key.pem"]
    for key, value in original["info"].items():
        if key in ("hashes", "installed-size"):
            continue
        if key == "version":
            value = "2.0.0-r1"
        if key == "depends":
            # Same bridge defaults as full, including when br_netfilter is built in.
            value = [*value, "kmod-br-netfilter"]
        if isinstance(value, list):
            value = " ".join(value)
        args.extend(["--info", f"{key}:{value}"])
    for name, script in original["scripts"].items():
        path = Path(tmp) / name
        path.write_text(script)
        args.extend(["--script", f"{name}:{path}"])
    subprocess.run(args, check=True)
    built = metadata(out)
    assert built["scripts"] == original["scripts"]
    assert sorted(built["info"]["depends"]) == sorted(original["info"]["depends"] + ["kmod-br-netfilter"])
    def files(pkg):
        return {p.get("name", "") + "/" + f["name"]: f["acl"]
                for p in pkg["paths"] for f in p.get("files", [])}
    assert files(built) == files(original)
