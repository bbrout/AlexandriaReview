import os
import pathlib
import stat
import sys
import pwd

source = pathlib.Path(sys.argv[1])
destination = pathlib.Path(sys.argv[2])

worker_uid = pwd.getpwnam("ar-pdf-security").pw_uid

files = sorted(source.glob("*.pdf"))

assert len(files) == 18, len(files)

for path in files:
    fd = os.open(
        path,
        os.O_RDONLY
        | os.O_NOFOLLOW
        | os.O_NONBLOCK,
    )

    try:
        info = os.fstat(fd)

        assert stat.S_ISREG(info.st_mode)
        assert info.st_nlink == 1
        assert info.st_uid == worker_uid
        assert 0 <= info.st_size <= 1048576

        with os.fdopen(os.dup(fd), "rb") as stream:
            data = stream.read(1048577)

        assert len(data) == info.st_size

        after = os.fstat(fd)

        assert (
            info.st_dev,
            info.st_ino,
            info.st_size,
            info.st_mtime_ns,
            info.st_ctime_ns,
        ) == (
            after.st_dev,
            after.st_ino,
            after.st_size,
            after.st_mtime_ns,
            after.st_ctime_ns,
        )

        target = destination / path.name

        with target.open("xb") as stream:
            stream.write(data)

        target.chmod(0o444)

        print("PASS: Staged synthetic fixture", path.name)

    finally:
        os.close(fd)

print("Total synthetic fixtures staged:", len(files))
