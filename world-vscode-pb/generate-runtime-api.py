"""Build the offline editor catalogs from PBSDK libraries, using the docs exporter's metadata reader."""
import argparse
import gzip
import hashlib
import importlib.util
import json
import os
import struct
from pathlib import Path

PLUGIN = Path(__file__).resolve().parent
REPO = PLUGIN.parents[3]


def module(name, path):
    spec = importlib.util.spec_from_file_location(name, str(path))
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result


def slot_literal(reader, parser, var, raw, enum_codes):
    """Return a displayable PB literal, or None if the slot has no static literal."""
    pool = parser.variable_buffer
    word = raw & 0xffff
    offset = (raw & 0x7fffffff) if raw & 0x80000000 else None
    t = var.type_name.lower()
    if var.array_string:
        if offset is not None and offset + 40 <= len(pool):
            if struct.unpack_from('<I', pool, offset + 36)[0] == 0:
                return '{}'
            return parser._array_initial_value(var, pool, offset) or None
        return None
    if var.type_index in enum_codes:
        # Enum IDs are not ordinal positions (e.g. GB2312Charset! is 134).
        name = enum_codes[var.type_index].get(word)
        return name + '!' if name else str(word)
    if t == 'boolean':
        return {0: 'false', 1: 'true'}.get(word)
    if t == 'integer':
        return str(word - 0x10000 if word >= 0x8000 else word)
    if t == 'uint':
        return str(word)
    if t in ('ulong', 'long'):
        return str(raw - 0x100000000 if t == 'long' and raw >= 0x80000000 else raw)
    if t == 'byte':
        return str(raw & 255)
    if t == 'string':
        if raw == 0:
            return '""'
        if offset is not None and offset < len(pool):
            return parser._quote_pb_string(reader.get_string(pool, offset))
    if t in ('real', 'double', 'longlong', 'ulonglong', 'decimal'):
        if raw == 0:
            return '0'
        fmt = {'real': '<f', 'double': '<d', 'longlong': '<q', 'ulonglong': '<Q'}.get(t)
        if fmt and offset is not None and offset + struct.calcsize(fmt) <= len(pool):
            return str(struct.unpack_from(fmt, pool, offset)[0])
    if raw == 0:
        return {'date': '1900-01-01', 'time': '00:00:00', 'datetime': 'datetime(1900-01-01,00:00:00)'}.get(t)
    return None


def system_defaults(reader, parser):
    by_name = {o.type.name: o for o in parser.objects if o.type and o.type.name}
    enum_codes = {}
    for v in parser.enum_variables:
        if v.name:
            enum_codes.setdefault(v.type_index, {}).setdefault(reader.get_uint16(v.buffer, 12), v.name)
    fields = {}

    def layout(name):
        if name not in fields:
            obj = by_name[name]
            base = obj.inherit_type.name if obj.inherit_type else ''
            fields[name] = (layout(base) if base in by_name else []) + [v for v in obj.variables if v.is_instance]
        return fields[name]

    result = {}
    for name, obj in by_name.items():
        members = layout(name)
        slots = obj.system_property_slots
        # Instance slots include inherited/private fields; indirect (getter-backed) properties
        # do not have a slot. Never interpret a getter offset as a property default.
        if [v.type_index for v in members] != [slot['type_index'] for slot in slots]:
            raise ValueError('Unrecognized PBVM property layout: ' + name)
        parent = by_name.get(obj.inherit_type.name) if obj.inherit_type else None
        inherited = parent.system_property_slots if parent else []
        result[name] = defaults = {}
        for i, (v, slot) in enumerate(zip(members, slots)):
            if not v.name or v.is_private or (i < len(inherited) and inherited[i]['raw'] == slot['raw']):
                continue
            value = slot_literal(reader, parser, v, slot['raw'], enum_codes)
            if value is not None or i < len(inherited):
                defaults[v.name] = value
    return result


def extract(reader, path):
    data = reader._extract_typedef_group_from_library(path)
    if not data:
        raise ValueError("Missing _typedef.grp in " + str(path))
    parser = reader.AplDecompiler(data, source_extension=reader.PB_GROUP_SOURCE_EXTENSION, source_name="_typedef.grp")
    parser._parse_binary()
    defaults = system_defaults(reader, parser)
    objects = {}
    for obj in parser.objects:
        if not obj.type or not obj.type.name:
            continue
        props = {v.name: v.type_name + v.precision_or_size + v.array_string for v in obj.variables if v.name and not v.is_private}
        methods = {}
        for f in obj.function_definitions:
            if f.name and not f.is_private:
                sig = ' '.join(f.to_declaration().split(' library "', 1)[0].split())
                signatures = methods.setdefault(f.name, [])
                if sig not in signatures:
                    signatures.append(sig)
        objects[obj.type.name] = [obj.inherit_type.name if obj.inherit_type else '', props, methods, defaults[obj.type.name]]
    enums = {}
    for v in parser.enum_variables:
        if v.name:
            enums.setdefault(v.type_name, []).append(v.name)
    return dict(types=sorted({t.name for t in parser.types.values() if t.name}), objects=objects, enums=enums,
                longptr=parser.version in reader.SUPPORTED_PCODE_LONGPTR_VERSIONS)


def main():
    # Build-time only. Installed plugins read their own compressed assets on Windows and Linux.
    docs = module('pbvm_docs', REPO / 'tools/export_pbvm_docs.py')
    options = argparse.ArgumentParser(description=__doc__)
    options.add_argument('sdk', nargs='?', default=docs.DEFAULT_SDK_ROOT)
    options.add_argument('--output', type=Path, default=PLUGIN / 'runtime-api')
    args = options.parse_args()
    reader = module('pbvm_reader', REPO / 'pypower/pypower/pbcore/decompile_apl.py')
    args.output.mkdir(parents=True, exist_ok=True)
    manifest = {}
    native_names = set()
    for folder, path in docs.discover_runtime_libraries(args.sdk):
        if not folder.startswith('PB') or not folder[2:].isdigit():
            continue
        version = str(int(folder[2:]))
        catalog = extract(reader, path)
        native_names.update(catalog["objects"])
        raw = json.dumps(catalog, ensure_ascii=False, separators=(',', ':'), sort_keys=True).encode('utf8')
        digest = hashlib.sha256(raw).hexdigest()
        if version in manifest and manifest[version] != digest:
            raise ValueError('Conflicting SDK libraries for PB' + version)
        manifest[version] = digest
        dest = args.output / (version + '.json.gz')
        tmp = dest.with_suffix('.tmp')
        with tmp.open('wb') as out, gzip.GzipFile(filename='', mode='wb', fileobj=out, mtime=0) as gz:
            gz.write(raw)
        os.replace(str(tmp), str(dest))
        print(folder, len(raw), dest.stat().st_size)
    if not manifest:
        raise ValueError('No runtime catalogs found under ' + args.sdk)
    (args.output / 'native-objects.json').write_bytes(json.dumps(sorted(native_names), separators=(',', ':')).encode())
    (args.output / 'versions.json').write_bytes((json.dumps(manifest, indent=2) + '\n').encode('ascii'))


if __name__ == '__main__':
    main()
