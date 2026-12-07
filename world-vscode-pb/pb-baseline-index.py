# -*- coding: utf-8 -*-
"""Fingerprint compiled entry payloads, not container offsets/timestamps. Never run the application."""
import hashlib
import json
import mmap
import os
import sys
from pypower import cli


class LibraryMap(mmap.mmap):
    # bytes uses substring containment; mmap normally iterates single bytes.
    def __contains__(self, needle):
        return self.find(needle) >= 0


def index(path):
    reader = cli._load_decompile_apl(required=True).PBLFastReader
    result = []
    with open(path, 'rb') as stream:
        with LibraryMap(stream.fileno(), 0, access=mmap.ACCESS_READ) as data:
            if not reader.is_library_bytes(data):
                raise ValueError('Invalid PB binary library: ' + path)
            for entry in reader.iter_entries_from_data(data):
                binary = entry['objname']
                stem, ext = os.path.splitext(binary)
                suffix = cli.COMPILED_OBJECT_SOURCE_EXTENSIONS.get(ext.lower())
                if suffix and stem:
                    raw = reader._read_data_chain_from_data(data, entry['first_data_block'], entry['object_size'])
                    result.append([stem + suffix, hashlib.sha256(raw[entry['comment_len']:]).hexdigest(), binary])
    return result


if __name__ == '__main__':
    print(json.dumps(index(sys.argv[1]), ensure_ascii=True))
