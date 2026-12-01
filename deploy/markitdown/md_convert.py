#!/usr/bin/env python3
"""markitdown 单文件转换子进程：argv[1]=文件路径，Markdown 写 stdout。
由 md_service.py 以独立子进程拉起，转完即退出（内存不常驻）。
"""
import sys

from markitdown import MarkItDown


def main() -> int:
    if len(sys.argv) < 2:
        print("usage: md_convert.py <path>", file=sys.stderr)
        return 2
    md = MarkItDown()
    result = md.convert(sys.argv[1])
    text = result.text_content or ""
    sys.stdout.write(text)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
